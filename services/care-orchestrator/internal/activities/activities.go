package activities

import (
	"context"
	"errors"

	"go.temporal.io/sdk/temporal"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// PermanentError marks a failure that retrying cannot fix. Adapters wrap such failures with
// Permanent(); the activity layer turns them into non-retryable Temporal application errors.
type PermanentError struct {
	Err error
}

func (e *PermanentError) Error() string { return e.Err.Error() }

func (e *PermanentError) Unwrap() error { return e.Err }

// Permanent wraps err as a non-retryable failure.
func Permanent(err error) error {
	if err == nil {
		return nil
	}
	return &PermanentError{Err: err}
}

// Activities groups the activities of EmergencyCareWorkflow. The workflow references its methods
// by name; the worker registers one instance wired with the real adapters.
type Activities struct {
	Coverage  CoverageGateway
	Portal    PortalGateway
	Briefing  BriefingGateway
	Dashboard DashboardGateway
	Events    EventPublisher
}

// GetPatientContext reads the certified patient record (step PATIENT_CONTEXT).
func (a *Activities) GetPatientContext(ctx context.Context, in PatientContextInput) (*domain.PatientContext, error) {
	res, err := a.Coverage.GetPatientContext(ctx, in.PatientID)
	return res, classify(err)
}

// CheckCoverage verifies the CNAM rights (step COVERAGE_CHECK). Technical failures
// (UNAVAILABLE, DEADLINE_EXCEEDED) are returned as retryable errors: the activity retry policy
// retries them, and the workflow records UNKNOWN once the attempts are exhausted.
func (a *Activities) CheckCoverage(ctx context.Context, in CoverageInput) (CoverageResult, error) {
	res, err := a.Coverage.CheckCoverage(ctx, in)
	return res, classify(err)
}

// DispatchAmbulance dispatches an ambulance (step AMBULANCE_DISPATCH), idempotently.
func (a *Activities) DispatchAmbulance(ctx context.Context, in DispatchInput) (DispatchResult, error) {
	res, err := a.Portal.DispatchAmbulance(ctx, in)
	return res, classify(err)
}

// BookEmergencyAppointment books an emergency teleconsultation (step EMERGENCY_APPOINTMENT),
// idempotently.
func (a *Activities) BookEmergencyAppointment(ctx context.Context, in AppointmentInput) (AppointmentResult, error) {
	res, err := a.Portal.BookEmergencyAppointment(ctx, in)
	return res, classify(err)
}

// CancelAmbulanceDispatch is the saga compensation of DispatchAmbulance.
func (a *Activities) CancelAmbulanceDispatch(ctx context.Context, in CancelDispatchInput) error {
	return classify(a.Portal.CancelAmbulanceDispatch(ctx, in))
}

// CancelAppointment is the saga compensation of BookEmergencyAppointment.
func (a *Activities) CancelAppointment(ctx context.Context, in CancelAppointmentInput) error {
	return classify(a.Portal.CancelAppointment(ctx, in))
}

// GenerateBriefing asks the AI copilot for the intervention sheet (step AI_BRIEFING). Any error
// makes the workflow fall back to the deterministic sheet.
func (a *Activities) GenerateBriefing(ctx context.Context, in BriefingInput) (domain.Sheet, error) {
	res, err := a.Briefing.GenerateBriefing(ctx, in)
	return res, classify(err)
}

// PublishSheet publishes the sheet on the dashboard (step SHEET_PUBLISHED).
func (a *Activities) PublishSheet(ctx context.Context, in PublishSheetInput) error {
	return classify(a.Dashboard.PublishSheet(ctx, in))
}

// IssueCareSheet issues the certified care sheet (step CARE_SHEET_ISSUED).
func (a *Activities) IssueCareSheet(ctx context.Context, in CareSheetInput) (CareSheetResult, error) {
	res, err := a.Coverage.IssueCareSheet(ctx, in)
	return res, classify(err)
}

// PublishStepChanged publishes `intervention.step.changed`.
func (a *Activities) PublishStepChanged(ctx context.Context, event domain.StepChanged) error {
	return classify(a.Events.PublishStepChanged(ctx, event))
}

// PublishCompleted publishes `intervention.completed`.
func (a *Activities) PublishCompleted(ctx context.Context, event domain.Completed) error {
	return classify(a.Events.PublishCompleted(ctx, event))
}

// classify converts adapter errors into Temporal errors: permanent failures become non-retryable
// application errors, everything else stays retryable under the activity retry policy.
func classify(err error) error {
	if err == nil {
		return nil
	}
	var permanent *PermanentError
	if errors.As(err, &permanent) {
		return temporal.NewNonRetryableApplicationError(err.Error(), ErrTypePermanent, err)
	}
	return err
}
