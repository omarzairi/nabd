// Package portal is the outbound adapter to the patient portal emergency REST API. The HTTP
// client is generated from contracts/openapi/patient-portal.v1.yaml (gen/portal).
//
// Every POST that creates a resource carries an `Idempotency-Key` derived by the workflow from
// workflowId + step, so a retried activity never creates a second dispatch or appointment.
package portal

import (
	"context"
	"fmt"
	"net/http"

	"github.com/google/uuid"

	gen "github.com/nabd/platform/services/care-orchestrator/gen/portal"
	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
)

// Client implements activities.PortalGateway over REST.
type Client struct {
	api gen.ClientWithResponsesInterface
}

var _ activities.PortalGateway = (*Client)(nil)

// New builds the client. baseURL is PORTAL_BASE_URL (it includes the `/api/v1` prefix);
// httpClient must add the service token and bound the call duration.
func New(baseURL string, httpClient *http.Client) (*Client, error) {
	api, err := gen.NewClientWithResponses(baseURL, gen.WithHTTPClient(httpClient))
	if err != nil {
		return nil, fmt.Errorf("portal client: %w", err)
	}
	return &Client{api: api}, nil
}

// DispatchAmbulance calls POST /emergency/ambulance-dispatches.
func (c *Client) DispatchAmbulance(ctx context.Context, in activities.DispatchInput) (activities.DispatchResult, error) {
	ids, err := parseIDs(in.PatientID, in.AlertID, in.InterventionID)
	if err != nil {
		return activities.DispatchResult{}, err
	}
	resp, err := c.api.DispatchAmbulanceWithResponse(ctx,
		&gen.DispatchAmbulanceParams{IdempotencyKey: in.IdempotencyKey},
		gen.DispatchAmbulanceJSONRequestBody{
			PatientId: ids[0], AlertId: ids[1], InterventionId: ids[2],
			Priority: gen.DispatchPriority(in.Priority), Reason: truncate(in.Reason, 500),
		})
	if err != nil {
		return activities.DispatchResult{}, fmt.Errorf("portal dispatchAmbulance: %w", err)
	}
	if resp.JSON201 == nil {
		return activities.DispatchResult{}, statusError("dispatchAmbulance", resp.StatusCode(), false)
	}
	return activities.DispatchResult{
		DispatchID:  resp.JSON201.Id.String(),
		AmbulanceID: resp.JSON201.AmbulanceId,
		ETAMinutes:  resp.JSON201.EtaMinutes,
	}, nil
}

// BookEmergencyAppointment calls POST /emergency/appointments (emergency teleconsultation).
func (c *Client) BookEmergencyAppointment(ctx context.Context, in activities.AppointmentInput) (activities.AppointmentResult, error) {
	ids, err := parseIDs(in.PatientID, in.AlertID, in.InterventionID)
	if err != nil {
		return activities.AppointmentResult{}, err
	}
	specialty := gen.Specialty(in.Specialty)
	mode := gen.TELECONSULTATION
	resp, err := c.api.BookEmergencyAppointmentWithResponse(ctx,
		&gen.BookEmergencyAppointmentParams{IdempotencyKey: in.IdempotencyKey},
		gen.BookEmergencyAppointmentJSONRequestBody{
			PatientId: ids[0], AlertId: ids[1], InterventionId: ids[2],
			Specialty: &specialty, Mode: &mode, Reason: truncate(in.Reason, 500),
		})
	if err != nil {
		return activities.AppointmentResult{}, fmt.Errorf("portal bookEmergencyAppointment: %w", err)
	}
	if resp.JSON201 == nil {
		return activities.AppointmentResult{}, statusError("bookEmergencyAppointment", resp.StatusCode(), false)
	}
	return activities.AppointmentResult{
		AppointmentID:  resp.JSON201.Id.String(),
		PractitionerID: resp.JSON201.PractitionerId.String(),
		Start:          resp.JSON201.Start,
	}, nil
}

// CancelAmbulanceDispatch calls POST /emergency/ambulance-dispatches/{id}/cancel — the saga
// compensation of a dispatch, idempotent by nature (cancelling twice returns 200).
func (c *Client) CancelAmbulanceDispatch(ctx context.Context, in activities.CancelDispatchInput) error {
	id, err := uuid.Parse(in.DispatchID)
	if err != nil {
		return activities.Permanent(fmt.Errorf("dispatchId: %w", err))
	}
	resp, err := c.api.CancelAmbulanceDispatchWithResponse(ctx, id,
		gen.CancelAmbulanceDispatchJSONRequestBody{Reason: truncate(in.Reason, 500)})
	if err != nil {
		return fmt.Errorf("portal cancelAmbulanceDispatch: %w", err)
	}
	if resp.StatusCode() != http.StatusOK {
		// 409 here means the dispatch is already COMPLETED: retrying cannot cancel it.
		return statusError("cancelAmbulanceDispatch", resp.StatusCode(), true)
	}
	return nil
}

// CancelAppointment calls DELETE /appointments/{id} — the saga compensation of an emergency
// appointment, idempotent (cancelling twice returns 204).
func (c *Client) CancelAppointment(ctx context.Context, in activities.CancelAppointmentInput) error {
	id, err := uuid.Parse(in.AppointmentID)
	if err != nil {
		return activities.Permanent(fmt.Errorf("appointmentId: %w", err))
	}
	params := &gen.CancelAppointmentParams{}
	if in.Reason != "" {
		reason := truncate(in.Reason, 500)
		params.Reason = &reason
	}
	resp, err := c.api.CancelAppointmentWithResponse(ctx, id, params)
	if err != nil {
		return fmt.Errorf("portal cancelAppointment: %w", err)
	}
	if resp.StatusCode() != http.StatusNoContent {
		return statusError("cancelAppointment", resp.StatusCode(), true)
	}
	return nil
}

// statusError classifies an unexpected HTTP status. Client errors are permanent, except:
//   - 401 (the cached service token expired or was revoked: the next attempt fetches a new one),
//   - 408 and 429 (request timeout, rate limit),
//   - 409 on a creation: no ambulance available yet, or the original idempotent request is still
//     in progress — both resolve by retrying. On a cancellation 409 means "already completed".
func statusError(operation string, status int, conflictIsPermanent bool) error {
	err := fmt.Errorf("portal %s: HTTP %d", operation, status)
	switch {
	case status == http.StatusUnauthorized, status == http.StatusRequestTimeout, status == http.StatusTooManyRequests:
		return err
	case status == http.StatusConflict:
		if conflictIsPermanent {
			return activities.Permanent(err)
		}
		return err
	case status >= 400 && status < 500:
		return activities.Permanent(err)
	default:
		return err
	}
}

func parseIDs(values ...string) ([]uuid.UUID, error) {
	ids := make([]uuid.UUID, 0, len(values))
	for _, value := range values {
		id, err := uuid.Parse(value)
		if err != nil {
			return nil, activities.Permanent(fmt.Errorf("identifier %q: %w", value, err))
		}
		ids = append(ids, id)
	}
	return ids, nil
}

// truncate bounds a free-text reason to the contract maximum (in runes).
func truncate(s string, limit int) string {
	runes := []rune(s)
	if len(runes) <= limit {
		return s
	}
	return string(runes[:limit])
}
