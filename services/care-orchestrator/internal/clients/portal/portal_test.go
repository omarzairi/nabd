package portal_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/portal"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

const (
	interventionID = "0190a000-0000-7000-8005-000000000001"
	patientID      = "0190a000-0000-7000-8000-000000000001"
	dispatchID     = "0190a000-0000-7000-8006-000000000001"
	appointmentID  = "0190a000-0000-7000-8003-000000000009"
)

type recorded struct {
	method, path, query, idempotencyKey, authorization string
	body                                               map[string]any
}

// fakePortal is an in-process patient portal that honours Idempotency-Key like the real one:
// replaying a key returns the original response and creates nothing new.
type fakePortal struct {
	*httptest.Server
	requests   []recorded
	dispatches map[string]string // idempotency key -> dispatch id
	status     int               // forced error status (0 = nominal)
}

func newFakePortal(t *testing.T) *fakePortal {
	t.Helper()
	p := &fakePortal{dispatches: map[string]string{}}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := recorded{
			method: r.Method, path: r.URL.Path, query: r.URL.RawQuery,
			idempotencyKey: r.Header.Get("Idempotency-Key"), authorization: r.Header.Get("Authorization"),
		}
		if raw, _ := io.ReadAll(r.Body); len(raw) > 0 {
			require.NoError(t, json.Unmarshal(raw, &rec.body))
		}
		p.requests = append(p.requests, rec)

		if p.status != 0 {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(p.status)
			_, _ = w.Write([]byte(`{"type":"about:blank","title":"Erreur","status":` + http.StatusText(0) + `0}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/emergency/ambulance-dispatches":
			if _, seen := p.dispatches[rec.idempotencyKey]; !seen {
				p.dispatches[rec.idempotencyKey] = dispatchID
			}
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":"` + p.dispatches[rec.idempotencyKey] + `","patientId":"` + patientID + `","alertId":"` + interventionID +
				`","interventionId":"` + interventionID + `","ambulanceId":"AMB-01","status":"DISPATCHED","priority":"P1",` +
				`"pickupAddress":{"line":"12 rue de Carthage","city":"Tunis"},"etaMinutes":8,"dispatchedAt":"2026-11-17T10:20:43Z"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/emergency/appointments":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":"` + appointmentID + `","patientId":"` + patientID + `","practitionerId":"0190a000-0000-7000-8001-000000000001",` +
				`"slotId":"0190a000-0000-7000-8002-000000000001","start":"2026-11-17T10:30:00Z","end":"2026-11-17T10:50:00Z","status":"BOOKED",` +
				`"type":"EMERGENCY","mode":"TELECONSULTATION","createdAt":"2026-11-17T10:20:43Z","updatedAt":"2026-11-17T10:20:43Z"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/emergency/ambulance-dispatches/"+dispatchID+"/cancel":
			_, _ = w.Write([]byte(`{"id":"` + dispatchID + `","patientId":"` + patientID + `","alertId":"` + interventionID +
				`","interventionId":"` + interventionID + `","ambulanceId":"AMB-01","status":"CANCELLED","priority":"P1",` +
				`"pickupAddress":{"line":"12 rue de Carthage","city":"Tunis"},"etaMinutes":8,"dispatchedAt":"2026-11-17T10:20:43Z"}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/api/v1/appointments/"+appointmentID:
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(p.Close)
	return p
}

func newClient(t *testing.T, p *fakePortal) *portal.Client {
	t.Helper()
	httpClient := &http.Client{Transport: &auth.Transport{Source: auth.StaticToken("svc-token")}}
	client, err := portal.New(p.URL+"/api/v1", httpClient)
	require.NoError(t, err)
	return client
}

func dispatchInput() activities.DispatchInput {
	return activities.DispatchInput{
		InterventionID: interventionID, AlertID: interventionID, PatientID: patientID,
		Priority: domain.PriorityP1, Reason: "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
		IdempotencyKey: interventionID + ":ambulance-dispatch",
	}
}

func TestDispatchAmbulance_PostsContractRequestWithIdempotencyKey(t *testing.T) {
	p := newFakePortal(t)

	res, err := newClient(t, p).DispatchAmbulance(context.Background(), dispatchInput())
	require.NoError(t, err)

	assert.Equal(t, activities.DispatchResult{DispatchID: dispatchID, AmbulanceID: "AMB-01", ETAMinutes: 8}, res)
	require.Len(t, p.requests, 1)
	req := p.requests[0]
	assert.Equal(t, http.MethodPost, req.method)
	assert.Equal(t, "/api/v1/emergency/ambulance-dispatches", req.path)
	assert.Equal(t, interventionID+":ambulance-dispatch", req.idempotencyKey)
	assert.Equal(t, "Bearer svc-token", req.authorization)
	assert.Equal(t, map[string]any{
		"patientId": patientID, "alertId": interventionID, "interventionId": interventionID,
		"priority": "P1", "reason": "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
	}, req.body)
}

// Review focus: a retried activity replays the same key -> exactly one dispatch.
func TestDispatchAmbulance_RetriedActivityCreatesExactlyOneDispatch(t *testing.T) {
	p := newFakePortal(t)
	client := newClient(t, p)

	first, err := client.DispatchAmbulance(context.Background(), dispatchInput())
	require.NoError(t, err)
	second, err := client.DispatchAmbulance(context.Background(), dispatchInput())
	require.NoError(t, err)

	assert.Equal(t, first, second)
	assert.Len(t, p.dispatches, 1)
	assert.Equal(t, p.requests[0].idempotencyKey, p.requests[1].idempotencyKey)
}

func TestDispatchAmbulance_ErrorClassification(t *testing.T) {
	cases := []struct {
		status    int
		permanent bool
	}{
		{http.StatusBadRequest, true},
		{http.StatusForbidden, true},
		{http.StatusNotFound, true},
		{http.StatusUnprocessableEntity, true},
		{http.StatusUnauthorized, false},        // token expired: a new one is fetched on retry
		{http.StatusRequestTimeout, false},      // request timeout
		{http.StatusConflict, false},            // no ambulance available yet / original request still in progress
		{http.StatusTooManyRequests, false},     // rate limited
		{http.StatusServiceUnavailable, false},  // portal down
		{http.StatusInternalServerError, false}, // portal error
	}
	for _, tc := range cases {
		t.Run(http.StatusText(tc.status), func(t *testing.T) {
			p := newFakePortal(t)
			p.status = tc.status
			_, err := newClient(t, p).DispatchAmbulance(context.Background(), dispatchInput())
			require.Error(t, err)
			var permanent *activities.PermanentError
			assert.Equal(t, tc.permanent, errors.As(err, &permanent))
		})
	}
}

func TestBookEmergencyAppointment_PostsContractRequest(t *testing.T) {
	p := newFakePortal(t)

	res, err := newClient(t, p).BookEmergencyAppointment(context.Background(), activities.AppointmentInput{
		InterventionID: interventionID, AlertID: interventionID, PatientID: patientID,
		Specialty: domain.SpecialtyCardiology, Reason: "Tachycardie persistante — NEWS2 = 5 (risque moyen)",
		IdempotencyKey: interventionID + ":emergency-appointment",
	})
	require.NoError(t, err)

	assert.Equal(t, appointmentID, res.AppointmentID)
	assert.Equal(t, "0190a000-0000-7000-8001-000000000001", res.PractitionerID)
	assert.False(t, res.Start.IsZero())
	req := p.requests[0]
	assert.Equal(t, "/api/v1/emergency/appointments", req.path)
	assert.Equal(t, interventionID+":emergency-appointment", req.idempotencyKey)
	assert.Equal(t, map[string]any{
		"patientId": patientID, "alertId": interventionID, "interventionId": interventionID,
		"specialty": "CARDIOLOGY", "mode": "TELECONSULTATION", "reason": "Tachycardie persistante — NEWS2 = 5 (risque moyen)",
	}, req.body)
}

func TestCancelAmbulanceDispatch_Compensation(t *testing.T) {
	p := newFakePortal(t)

	err := newClient(t, p).CancelAmbulanceDispatch(context.Background(), activities.CancelDispatchInput{
		DispatchID: dispatchID, Reason: "Fausse alerte : capteur déplacé",
	})
	require.NoError(t, err)

	req := p.requests[0]
	assert.Equal(t, http.MethodPost, req.method)
	assert.Equal(t, "/api/v1/emergency/ambulance-dispatches/"+dispatchID+"/cancel", req.path)
	assert.Equal(t, map[string]any{"reason": "Fausse alerte : capteur déplacé"}, req.body)
}

func TestCancelAmbulanceDispatch_CompletedDispatchCannotBeCancelled(t *testing.T) {
	p := newFakePortal(t)
	p.status = http.StatusConflict

	err := newClient(t, p).CancelAmbulanceDispatch(context.Background(), activities.CancelDispatchInput{DispatchID: dispatchID, Reason: "x"})

	var permanent *activities.PermanentError
	assert.True(t, errors.As(err, &permanent), "retrying cannot cancel a completed dispatch")
}

func TestCancelAppointment_Compensation(t *testing.T) {
	p := newFakePortal(t)

	err := newClient(t, p).CancelAppointment(context.Background(), activities.CancelAppointmentInput{
		AppointmentID: appointmentID, Reason: "Fausse alerte",
	})
	require.NoError(t, err)

	req := p.requests[0]
	assert.Equal(t, http.MethodDelete, req.method)
	assert.Equal(t, "/api/v1/appointments/"+appointmentID, req.path)
	assert.Equal(t, "reason=Fausse+alerte", req.query)
}

func TestInvalidIdentifiersArePermanent(t *testing.T) {
	p := newFakePortal(t)
	in := dispatchInput()
	in.PatientID = "not-a-uuid"

	_, err := newClient(t, p).DispatchAmbulance(context.Background(), in)

	var permanent *activities.PermanentError
	assert.True(t, errors.As(err, &permanent))
	assert.Empty(t, p.requests, "nothing is sent")
}
