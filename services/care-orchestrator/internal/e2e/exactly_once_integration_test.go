//go:build integration

// Package e2e holds the tests that need a real Temporal server. They are excluded from the
// default run and executed with `go test -tags integration ./internal/e2e/...`.
//
// The server is the Temporal development server started as a local process by the SDK
// (testsuite.StartDevServer downloads the Temporal CLI once) — no container involved.
package e2e

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.temporal.io/api/workflowservice/v1"
	"go.temporal.io/sdk/testsuite"
	"go.temporal.io/sdk/worker"
	sdkworkflow "go.temporal.io/sdk/workflow"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/consumer"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

const (
	alertID   = "0190a000-0000-7000-8005-0000000000e1"
	patientID = "0190a000-0000-7000-8000-000000000006" // Salma Jaziri: closed CNAM rights
	taskQueue = "emergency-care-e2e"
)

// world is an in-memory implementation of every outbound port; it counts side effects.
type world struct {
	mu         sync.Mutex
	dispatches map[string]string // idempotency key -> dispatch id
	calls      int
	steps      []string
	completed  []domain.Completed
	sheets     []activities.PublishSheetInput
}

func (w *world) GetPatientContext(context.Context, string) (*domain.PatientContext, error) {
	return &domain.PatientContext{BirthDate: "1970-05-02", Sex: domain.SexFemale}, nil
}

func (w *world) CheckCoverage(context.Context, activities.CoverageInput) (activities.CoverageResult, error) {
	return activities.CoverageResult{Status: domain.CoverageClosed, ClosureReason: "INSUFFICIENT_CONTRIBUTIONS"}, nil
}

func (w *world) IssueCareSheet(context.Context, activities.CareSheetInput) (activities.CareSheetResult, error) {
	return activities.CareSheetResult{Number: "BS-2026-000103", BillingStatus: domain.BillingToRegularize}, nil
}

func (w *world) DispatchAmbulance(_ context.Context, in activities.DispatchInput) (activities.DispatchResult, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.calls++
	if _, seen := w.dispatches[in.IdempotencyKey]; !seen {
		w.dispatches[in.IdempotencyKey] = "0190a000-0000-7000-8006-0000000000e1"
	}
	return activities.DispatchResult{DispatchID: w.dispatches[in.IdempotencyKey], AmbulanceID: "AMB-01", ETAMinutes: 8}, nil
}

func (w *world) BookEmergencyAppointment(context.Context, activities.AppointmentInput) (activities.AppointmentResult, error) {
	return activities.AppointmentResult{}, nil
}
func (w *world) CancelAmbulanceDispatch(context.Context, activities.CancelDispatchInput) error {
	return nil
}
func (w *world) CancelAppointment(context.Context, activities.CancelAppointmentInput) error {
	return nil
}

// GenerateBriefing fails: the AI copilot is down for this scenario.
func (w *world) GenerateBriefing(context.Context, activities.BriefingInput) (domain.Sheet, error) {
	return domain.Sheet{}, context.DeadlineExceeded
}

func (w *world) PublishSheet(_ context.Context, in activities.PublishSheetInput) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.sheets = append(w.sheets, in)
	return nil
}

func (w *world) PublishStepChanged(_ context.Context, e domain.StepChanged) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.steps = append(w.steps, string(e.Step)+":"+string(e.StepStatus))
	return nil
}

func (w *world) PublishCompleted(_ context.Context, e domain.Completed) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.completed = append(w.completed, e)
	return nil
}

// Review focus, on a real Temporal server: a replayed alert yields exactly one workflow and one
// dispatch; closed rights (patient 6) continue with TO_REGULARIZE; an AI failure falls back to the
// deterministic sheet and the workflow completes.
func TestReplayedAlert_ExactlyOneWorkflowAndOneDispatch(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	server, err := testsuite.StartDevServer(ctx, testsuite.DevServerOptions{LogLevel: "error"})
	require.NoError(t, err)
	t.Cleanup(func() { _ = server.Stop() })
	temporal := server.Client()

	w := &world{dispatches: map[string]string{}}
	wk := worker.New(temporal, taskQueue, worker.Options{})
	wk.RegisterWorkflowWithOptions(workflow.EmergencyCareWorkflow, sdkworkflow.RegisterOptions{Name: workflow.Name})
	wk.RegisterActivity(&activities.Activities{Coverage: w, Portal: w, Briefing: w, Dashboard: w, Events: w})
	require.NoError(t, wk.Start())
	t.Cleanup(wk.Stop)

	gateway := consumer.NewTemporalGateway(temporal, taskQueue)
	input := workflow.Input{
		Alert: domain.Alert{
			AlertID: alertID, PatientID: patientID, DeviceID: "NBD-DEV-0006",
			Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskHigh,
			Message: "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)", RaisedAt: time.Now().UTC(),
		},
		EscalationTimeout: time.Minute,
	}

	// The same alert is delivered three times while the process is running.
	started, err := gateway.StartEmergencyCare(ctx, input)
	require.NoError(t, err)
	assert.True(t, started)
	for range 2 {
		started, err = gateway.StartEmergencyCare(ctx, input)
		require.NoError(t, err, "already started is a success for the idempotent consumer")
		assert.False(t, started)
	}

	// The process reaches the human task; the query exposes the active BPMN element.
	require.Eventually(t, func() bool {
		value, err := temporal.QueryWorkflow(ctx, alertID, "", workflow.QueryCurrentStep)
		if err != nil {
			return false
		}
		var step string
		return value.Get(&step) == nil && step == string(domain.StepAwaitingAck)
	}, 30*time.Second, 200*time.Millisecond)

	require.NoError(t, gateway.Acknowledge(ctx, alertID, workflow.Acknowledgement{AcknowledgedBy: "dr.belhadj", AcknowledgedAt: time.Now().UTC()}))

	var result workflow.Result
	require.NoError(t, temporal.GetWorkflow(ctx, alertID, "").Get(ctx, &result))
	assert.Equal(t, domain.OutcomeCompleted, result.Outcome)
	assert.Equal(t, domain.CoverageClosed, result.CoverageStatus)
	assert.Equal(t, domain.BillingToRegularize, result.BillingStatus)
	assert.Equal(t, domain.BriefingRules, result.BriefingSource)
	assert.Equal(t, domain.RoutingAmbulance, result.RoutingDecision)

	// A replay AFTER completion is rejected too (reuse policy REJECT_DUPLICATE).
	started, err = gateway.StartEmergencyCare(ctx, input)
	require.NoError(t, err)
	assert.False(t, started)

	// A late command for the closed intervention is reported as "not found".
	err = gateway.Acknowledge(ctx, alertID, workflow.Acknowledgement{AcknowledgedBy: "dr.belhadj"})
	assert.ErrorIs(t, err, consumer.ErrWorkflowNotFound)

	// Visibility is eventually consistent: wait for the closed execution to be indexed.
	require.Eventually(t, func() bool {
		executions, err := temporal.CountWorkflow(ctx, &workflowservice.CountWorkflowExecutionsRequest{
			Query: "WorkflowId = '" + alertID + "'",
		})
		return err == nil && executions.GetCount() == 1
	}, 30*time.Second, 500*time.Millisecond, "exactly one workflow execution for the alert")

	w.mu.Lock()
	defer w.mu.Unlock()
	assert.Equal(t, 1, w.calls, "exactly one dispatch call")
	assert.Len(t, w.dispatches, 1, "exactly one ambulance dispatched")
	require.Len(t, w.sheets, 1)
	assert.Equal(t, domain.BriefingRules, w.sheets[0].Sheet.Source)
	require.Len(t, w.completed, 1)
	assert.Equal(t, domain.BillingToRegularize, w.completed[0].BillingStatus)
	assert.Contains(t, w.steps, "CARE_SHEET_ISSUED:COMPLETED")
	assert.Equal(t, "COMPLETED:COMPLETED", w.steps[len(w.steps)-1])
}
