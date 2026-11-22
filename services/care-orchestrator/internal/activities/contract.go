// Package activities holds the Temporal activities of EmergencyCareWorkflow. Each activity is an
// application use case that drives one outbound port (hexagonal architecture): the adapters live
// in internal/clients and internal/events, and tests replace them with in-memory fakes.
package activities

import (
	"context"
	"time"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// ErrTypePermanent is the ApplicationError type of failures that must NOT be retried (invalid
// request, business refusal). The workflow lists it in NonRetryableErrorTypes.
const ErrTypePermanent = "PermanentError"

// PatientContextInput identifies the patient whose certified record is read.
type PatientContextInput struct {
	PatientID string
}

// CoverageInput is the input of the coverage check.
type CoverageInput struct {
	PatientID string
	// CareDate is the civil date of care, `YYYY-MM-DD`.
	CareDate string
}

// CoverageResult is the outcome of the coverage check.
type CoverageResult struct {
	Status        domain.CoverageStatus
	ClosureReason string
}

// DispatchInput asks the portal to dispatch an ambulance.
type DispatchInput struct {
	InterventionID string
	AlertID        string
	PatientID      string
	Priority       domain.DispatchPriority
	Reason         string
	// IdempotencyKey is derived by the workflow from workflowId + step: retries replay it.
	IdempotencyKey string
}

// DispatchResult describes the dispatched ambulance.
type DispatchResult struct {
	DispatchID  string
	AmbulanceID string
	ETAMinutes  int
}

// AppointmentInput asks the portal to book an emergency teleconsultation.
type AppointmentInput struct {
	InterventionID string
	AlertID        string
	PatientID      string
	Specialty      domain.Specialty
	Reason         string
	IdempotencyKey string
}

// AppointmentResult describes the booked emergency appointment.
type AppointmentResult struct {
	AppointmentID  string
	PractitionerID string
	Start          time.Time
}

// CancelDispatchInput is the compensation of an ambulance dispatch.
type CancelDispatchInput struct {
	DispatchID string
	Reason     string
}

// CancelAppointmentInput is the compensation of an emergency appointment.
type CancelAppointmentInput struct {
	AppointmentID string
	Reason        string
}

// BriefingInput is the structured context of the AI briefing.
type BriefingInput struct {
	InterventionID string
	PatientID      string
	Alert          domain.Alert
	// Patient is nil when the certified record could not be read.
	Patient  *domain.PatientContext
	Coverage domain.CoverageStatus
	Routing  domain.RoutingDecision
}

// PublishSheetInput publishes the intervention sheet on the clinical dashboard.
type PublishSheetInput struct {
	InterventionID string
	AlertID        string
	PatientID      string
	Routing        domain.RoutingDecision
	Coverage       domain.CoverageStatus
	DispatchID     string
	AppointmentID  string
	Sheet          domain.Sheet
}

// CareSheetInput asks the CNAM (through the hub) to issue the certified care sheet.
type CareSheetInput struct {
	InterventionID string
	PatientID      string
	CareDate       string
	Routing        domain.RoutingDecision
	// Coverage and ExpectedBilling carry the workflow's own decision (ruling R11): with closed or
	// unknown rights the emergency sheet is expected "to regularise". ExpectedBilling is empty
	// when the rights are open (the CNAM decides).
	Coverage        domain.CoverageStatus
	ExpectedBilling domain.BillingStatus
}

// CareSheetResult describes the issued care sheet.
type CareSheetResult struct {
	// Number is empty when the insured is unknown to the CNAM (sheet to regularise manually).
	Number            string
	BillingStatus     domain.BillingStatus
	TotalMillimes     int64
	CNAMShareMillimes int64
	SignatureVerified bool
}

// CoverageGateway is the outbound port to the integration hub (gRPC nabd.coverage.v1, itself an
// anti-corruption layer in front of the CNAM SOAP service).
type CoverageGateway interface {
	GetPatientContext(ctx context.Context, patientID string) (*domain.PatientContext, error)
	CheckCoverage(ctx context.Context, in CoverageInput) (CoverageResult, error)
	IssueCareSheet(ctx context.Context, in CareSheetInput) (CareSheetResult, error)
}

// PortalGateway is the outbound port to the patient portal emergency REST API.
type PortalGateway interface {
	DispatchAmbulance(ctx context.Context, in DispatchInput) (DispatchResult, error)
	BookEmergencyAppointment(ctx context.Context, in AppointmentInput) (AppointmentResult, error)
	CancelAmbulanceDispatch(ctx context.Context, in CancelDispatchInput) error
	CancelAppointment(ctx context.Context, in CancelAppointmentInput) error
}

// BriefingGateway is the outbound port to the AI copilot.
type BriefingGateway interface {
	GenerateBriefing(ctx context.Context, in BriefingInput) (domain.Sheet, error)
}

// DashboardGateway is the outbound port to the clinical dashboard (GraphQL).
type DashboardGateway interface {
	PublishSheet(ctx context.Context, in PublishSheetInput) error
}

// EventPublisher is the outbound port to `nabd.care.interventions.v1`.
type EventPublisher interface {
	PublishStepChanged(ctx context.Context, event domain.StepChanged) error
	PublishCompleted(ctx context.Context, event domain.Completed) error
}
