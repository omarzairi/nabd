// Package ai is the outbound adapter to the AI copilot (POST /v1/briefings). The HTTP client is
// generated from contracts/openapi/ai-copilot.v1.yaml (gen/aicopilot).
//
// The context sent to the copilot is structured and PSEUDONYMISED (design spec §8.1): no name, no
// CNAM identifier, no platform patient id — only an opaque salted reference. The AI is never in
// the decision path: when this call fails the workflow publishes the deterministic fallback sheet.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	gen "github.com/nabd/platform/services/care-orchestrator/gen/aicopilot"
	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// minimumAge is the lower bound of the contract: NEWS2 does not apply before 16.
const minimumAge = 16

// briefingRequest mirrors the BriefingRequest schema (additionalProperties: false). It is
// marshalled by hand-written types because the generated request uses anonymous structs; the
// generated client still sends it and decodes the typed response.
type briefingRequest struct {
	InterventionID  string             `json:"interventionId"`
	PatientRef      string             `json:"patientRef"`
	Patient         patient            `json:"patient"`
	Alert           alert              `json:"alert"`
	News2           domain.News2Score  `json:"news2"`
	Conditions      []domain.Condition `json:"conditions"`
	Allergies       []domain.Allergy   `json:"allergies"`
	Treatments      []domain.Treatment `json:"treatments"`
	CoverageStatus  string             `json:"coverageStatus"`
	RoutingDecision string             `json:"routingDecision"`
	Locale          string             `json:"locale"`
}

type patient struct {
	Age int    `json:"age"`
	Sex string `json:"sex"`
}

type alert struct {
	Type     string    `json:"type"`
	Risk     string    `json:"risk"`
	Message  string    `json:"message,omitempty"`
	RaisedAt time.Time `json:"raisedAt"`
}

// Client implements activities.BriefingGateway over REST.
type Client struct {
	api  gen.ClientWithResponsesInterface
	salt string
}

var _ activities.BriefingGateway = (*Client)(nil)

// New builds the client. baseURL is AI_COPILOT_URL; pseudonymSalt salts the patient reference.
func New(baseURL string, httpClient *http.Client, pseudonymSalt string) (*Client, error) {
	api, err := gen.NewClientWithResponses(baseURL, gen.WithHTTPClient(httpClient))
	if err != nil {
		return nil, fmt.Errorf("ai-copilot client: %w", err)
	}
	return &Client{api: api, salt: pseudonymSalt}, nil
}

// GenerateBriefing asks the copilot for the intervention sheet. The call is bounded by the
// caller's deadline (activity timeout). A context the contract cannot express (no patient
// record, no NEWS2 score, patient under 16) is not sent at all.
func (c *Client) GenerateBriefing(ctx context.Context, in activities.BriefingInput) (domain.Sheet, error) {
	request, err := c.buildRequest(in)
	if err != nil {
		return domain.Sheet{}, activities.Permanent(err)
	}
	body, err := json.Marshal(request)
	if err != nil {
		return domain.Sheet{}, activities.Permanent(fmt.Errorf("encode briefing request: %w", err))
	}

	resp, err := c.api.CreateBriefingWithBodyWithResponse(ctx, "application/json", bytes.NewReader(body))
	if err != nil {
		return domain.Sheet{}, fmt.Errorf("ai-copilot createBriefing: %w", err)
	}
	if resp.JSON200 == nil {
		return domain.Sheet{}, fmt.Errorf("ai-copilot createBriefing: HTTP %d", resp.StatusCode())
	}
	return toSheet(*resp.JSON200), nil
}

func (c *Client) buildRequest(in activities.BriefingInput) (briefingRequest, error) {
	if in.Patient == nil {
		return briefingRequest{}, errors.New("briefing context: no certified patient record")
	}
	if in.Alert.News2 == nil {
		return briefingRequest{}, errors.New("briefing context: the alert carries no NEWS2 score")
	}
	age, ok := domain.AgeAt(in.Patient.BirthDate, in.Alert.RaisedAt)
	if !ok || age < minimumAge {
		return briefingRequest{}, errors.New("briefing context: patient age unknown or under 16")
	}
	if in.Patient.Sex != domain.SexMale && in.Patient.Sex != domain.SexFemale {
		return briefingRequest{}, errors.New("briefing context: patient sex unknown")
	}

	request := briefingRequest{
		InterventionID: in.InterventionID,
		PatientRef:     domain.PatientRef(c.salt, in.PatientID),
		Patient:        patient{Age: age, Sex: string(in.Patient.Sex)},
		Alert: alert{
			Type: string(in.Alert.Type), Risk: string(in.Alert.Risk),
			Message: truncate(in.Alert.Message, 500), RaisedAt: in.Alert.RaisedAt.UTC(),
		},
		News2:           *in.Alert.News2,
		Conditions:      append([]domain.Condition{}, in.Patient.Conditions...),
		Allergies:       make([]domain.Allergy, 0, len(in.Patient.Allergies)),
		Treatments:      append([]domain.Treatment{}, in.Patient.Treatments...),
		CoverageStatus:  string(in.Coverage),
		RoutingDecision: string(in.Routing),
		Locale:          "fr",
	}
	if request.News2.Components == nil {
		request.News2.Components = []domain.News2Component{}
	}
	for _, allergy := range in.Patient.Allergies {
		switch allergy.Severity {
		case "MILD", "MODERATE", "SEVERE":
		default:
			// The contract requires a severity. An allergy of unknown severity is reported as
			// severe rather than dropped: over-warning is the safe side.
			allergy.Severity = "SEVERE"
		}
		request.Allergies = append(request.Allergies, allergy)
	}
	return request, nil
}

func toSheet(resp gen.BriefingResponse) domain.Sheet {
	sheet := domain.Sheet{
		Summary:           resp.Sheet.Summary,
		Source:            domain.BriefingSource(resp.GeneratedBy),
		Findings:          make([]domain.Finding, 0, len(resp.Sheet.Findings)),
		Recommendations:   append([]string{}, resp.Sheet.Recommendations...),
		Allergies:         append([]string{}, resp.Sheet.Allergies...),
		CurrentTreatments: append([]string{}, resp.Sheet.CurrentTreatments...),
		GeneratedAt:       resp.GeneratedAt.UTC(),
	}
	if sheet.Source != domain.BriefingLLM {
		// The copilot itself fell back to its rules: still a valid, deterministic sheet.
		sheet.Source = domain.BriefingRules
	}
	if resp.Model != nil && sheet.Source == domain.BriefingLLM {
		sheet.Model = *resp.Model
	}
	if resp.Sheet.CoverageNote != nil {
		sheet.CoverageNote = *resp.Sheet.CoverageNote
	}
	for _, finding := range resp.Sheet.Findings {
		sheet.Findings = append(sheet.Findings, domain.Finding{Statement: finding.Statement, SourceRef: finding.SourceRef})
	}
	return sheet
}

func truncate(s string, limit int) string {
	runes := []rune(s)
	if len(runes) <= limit {
		return s
	}
	return string(runes[:limit])
}
