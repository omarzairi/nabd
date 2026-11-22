// Package coverage is the outbound adapter to the integration hub: the gRPC API
// nabd.coverage.v1.CoverageService, itself an anti-corruption layer in front of the legacy CNAM
// SOAP service. The client is generated from contracts/proto (gen/proto).
package coverage

import (
	"context"
	"fmt"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	coveragev1 "github.com/nabd/platform/services/care-orchestrator/gen/proto/nabd/coverage/v1"
	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/seed"
)

// prestationTypes translates the reference-data (SOAP) vocabulary into the proto enum.
var prestationTypes = map[string]coveragev1.PrestationType{
	"CONSULTATION":        coveragev1.PrestationType_PRESTATION_TYPE_CONSULTATION,
	"ACTE_MEDICAL":        coveragev1.PrestationType_PRESTATION_TYPE_MEDICAL_ACT,
	"PARAMEDICAL":         coveragev1.PrestationType_PRESTATION_TYPE_PARAMEDICAL,
	"RADIOLOGIE":          coveragev1.PrestationType_PRESTATION_TYPE_RADIOLOGY,
	"BIOLOGIE":            coveragev1.PrestationType_PRESTATION_TYPE_BIOLOGY,
	"DENTAIRE":            coveragev1.PrestationType_PRESTATION_TYPE_DENTAL,
	"MEDICAMENT_V":        coveragev1.PrestationType_PRESTATION_TYPE_MEDICINE_V,
	"MEDICAMENT_E":        coveragev1.PrestationType_PRESTATION_TYPE_MEDICINE_E,
	"MEDICAMENT_I":        coveragev1.PrestationType_PRESTATION_TYPE_MEDICINE_I,
	"TRANSPORT_SANITAIRE": coveragev1.PrestationType_PRESTATION_TYPE_MEDICAL_TRANSPORT,
}

// keyLetters translates the reference-data (SOAP) key letters into the proto enum.
var keyLetters = map[string]coveragev1.KeyLetter{
	"C":           coveragev1.KeyLetter_KEY_LETTER_C,
	"Cs":          coveragev1.KeyLetter_KEY_LETTER_CS,
	"KE":          coveragev1.KeyLetter_KEY_LETTER_KE,
	"KC":          coveragev1.KeyLetter_KEY_LETTER_KC,
	"Z":           coveragev1.KeyLetter_KEY_LETTER_Z,
	"E":           coveragev1.KeyLetter_KEY_LETTER_E,
	"Cd":          coveragev1.KeyLetter_KEY_LETTER_CD,
	"Cds":         coveragev1.KeyLetter_KEY_LETTER_CDS,
	"D":           coveragev1.KeyLetter_KEY_LETTER_D,
	"S":           coveragev1.KeyLetter_KEY_LETTER_S,
	"I":           coveragev1.KeyLetter_KEY_LETTER_I,
	"B":           coveragev1.KeyLetter_KEY_LETTER_B,
	"P":           coveragev1.KeyLetter_KEY_LETTER_P,
	"APB":         coveragev1.KeyLetter_KEY_LETTER_APB,
	"KINE_SEANCE": coveragev1.KeyLetter_KEY_LETTER_KINE_SESSION,
	"FORFAIT":     coveragev1.KeyLetter_KEY_LETTER_FLAT_FEE,
}

// Client implements activities.CoverageGateway over gRPC.
type Client struct {
	rpc          coveragev1.CoverageServiceClient
	providerCode string
	acts         map[domain.RoutingDecision][]*coveragev1.CareAct
}

var _ activities.CoverageGateway = (*Client)(nil)

// New builds the client. The emergency care-sheet templates of the reference data are translated
// once, at startup, so that an unknown vocabulary fails fast instead of at closure time.
func New(conn grpc.ClientConnInterface, ref seed.Reference) (*Client, error) {
	acts := make(map[domain.RoutingDecision][]*coveragev1.CareAct, len(ref.CareSheetActs))
	for routing, template := range ref.CareSheetActs {
		for _, act := range template {
			prestation, ok := prestationTypes[act.PrestationType]
			if !ok {
				return nil, fmt.Errorf("act %s: unknown prestation type %q", act.Code, act.PrestationType)
			}
			letter, ok := keyLetters[act.KeyLetter]
			if !ok {
				return nil, fmt.Errorf("act %s: unknown key letter %q", act.Code, act.KeyLetter)
			}
			acts[routing] = append(acts[routing], &coveragev1.CareAct{
				ActCode: act.Code, Label: act.Label, PrestationType: prestation, KeyLetter: letter,
				Coefficient: act.Coefficient, FeeMillimes: act.TariffMillimes,
			})
		}
	}
	client := &Client{providerCode: ref.ProviderCode, acts: acts}
	if conn != nil {
		client.rpc = coveragev1.NewCoverageServiceClient(conn)
	}
	return client, nil
}

// GetPatientContext reads the certified patient record and keeps the clinical data only: names
// and the CNAM identifier never leave this adapter (data minimisation).
func (c *Client) GetPatientContext(ctx context.Context, patientID string) (*domain.PatientContext, error) {
	resp, err := c.rpc.GetPatientRecord(ctx, &coveragev1.GetPatientRecordRequest{PatientId: patientID})
	if err != nil {
		return nil, classify("GetPatientRecord", err)
	}
	record := resp.GetRecord()

	apci := map[string]bool{}
	for _, decision := range record.GetApciDecisions() {
		if decision.GetStatus() == coveragev1.ApciStatus_APCI_STATUS_GRANTED {
			apci[decision.GetIcd10Code()] = true
		}
	}
	out := &domain.PatientContext{
		BirthDate:  record.GetBirthDate(),
		Conditions: make([]domain.Condition, 0, len(record.GetHistory())),
		Allergies:  make([]domain.Allergy, 0, len(record.GetAllergies())),
		Treatments: make([]domain.Treatment, 0, len(record.GetTreatments())),
	}
	switch record.GetSex() {
	case coveragev1.Sex_SEX_MALE:
		out.Sex = domain.SexMale
	case coveragev1.Sex_SEX_FEMALE:
		out.Sex = domain.SexFemale
	}
	for _, entry := range record.GetHistory() {
		if !entry.GetActive() {
			continue
		}
		out.Conditions = append(out.Conditions, domain.Condition{
			ICD10Code: entry.GetIcd10Code(), Label: entry.GetLabel(), APCI: apci[entry.GetIcd10Code()],
		})
	}
	for _, allergy := range record.GetAllergies() {
		out.Allergies = append(out.Allergies, domain.Allergy{
			Substance: allergy.GetSubstance(), Reaction: allergy.GetReaction(),
			Severity: enumSuffix(allergy.GetSeverity().String(), "ALLERGY_SEVERITY_"),
		})
	}
	for _, treatment := range record.GetTreatments() {
		out.Treatments = append(out.Treatments, domain.Treatment{
			DCI: treatment.GetDci(), ATCCode: treatment.GetAtcCode(), Dosage: treatment.GetDosage(),
		})
	}
	return out, nil
}

// CheckCoverage verifies the CNAM rights. Business outcomes (closed rights, unknown insured) are
// carried by the status, never by an error (contract rule "an emergency is never refused");
// UNAVAILABLE and DEADLINE_EXCEEDED surface as retryable errors.
func (c *Client) CheckCoverage(ctx context.Context, in activities.CoverageInput) (activities.CoverageResult, error) {
	resp, err := c.rpc.CheckCoverage(ctx, &coveragev1.CheckCoverageRequest{
		PatientId:      in.PatientID,
		CareDate:       in.CareDate,
		ProviderCode:   c.providerCode,
		PrestationType: coveragev1.PrestationType_PRESTATION_TYPE_CONSULTATION,
	})
	if err != nil {
		return activities.CoverageResult{}, classify("CheckCoverage", err)
	}
	cov := resp.GetCoverage()
	result := activities.CoverageResult{Status: domain.CoverageUnknown}
	switch cov.GetStatus() {
	case coveragev1.CoverageStatus_COVERAGE_STATUS_COVERED:
		result.Status = domain.CoverageCovered
	case coveragev1.CoverageStatus_COVERAGE_STATUS_CLOSED:
		result.Status = domain.CoverageClosed
		if cov.GetClosureReason() != coveragev1.ClosureReason_CLOSURE_REASON_UNSPECIFIED {
			result.ClosureReason = enumSuffix(cov.GetClosureReason().String(), "CLOSURE_REASON_")
		}
	}
	return result, nil
}

// IssueCareSheet issues the certified emergency care sheet. The intervention id is the
// idempotency key: a retried activity gets the sheet already issued.
func (c *Client) IssueCareSheet(ctx context.Context, in activities.CareSheetInput) (activities.CareSheetResult, error) {
	acts, ok := c.acts[in.Routing]
	if !ok {
		return activities.CareSheetResult{}, activities.Permanent(fmt.Errorf("no care sheet template for routing %q", in.Routing))
	}
	resp, err := c.rpc.IssueCareSheet(ctx, &coveragev1.IssueCareSheetRequest{
		IdempotencyKey: in.InterventionID,
		PatientId:      in.PatientID,
		ProviderCode:   c.providerCode,
		CareDate:       in.CareDate,
		Emergency:      true,
		Acts:           acts,
	})
	if err != nil {
		return activities.CareSheetResult{}, classify("IssueCareSheet", err)
	}
	sheet := resp.GetCareSheet()
	result := activities.CareSheetResult{
		Number:            sheet.GetCareSheetNumber(),
		TotalMillimes:     sheet.GetTotalMillimes(),
		CNAMShareMillimes: sheet.GetCnamShareMillimes(),
		SignatureVerified: sheet.GetSignatureVerified(),
	}
	switch sheet.GetBillingStatus() {
	case coveragev1.BillingStatus_BILLING_STATUS_ACCEPTED:
		result.BillingStatus = domain.BillingAccepted
	case coveragev1.BillingStatus_BILLING_STATUS_REJECTED:
		result.BillingStatus = domain.BillingRejected
	default:
		result.BillingStatus = domain.BillingToRegularize
	}
	return result, nil
}

// classify separates technical failures (retryable: the hub or the CNAM is unreachable, the
// token expired) from permanent ones (invalid request, business refusal, unknown patient).
// The gRPC status is preserved (%w) for callers and traces.
func classify(rpc string, err error) error {
	wrapped := fmt.Errorf("coverage %s: %w", rpc, err)
	switch status.Code(err) {
	case codes.InvalidArgument, codes.NotFound, codes.FailedPrecondition, codes.PermissionDenied,
		codes.Unimplemented, codes.OutOfRange, codes.AlreadyExists:
		return activities.Permanent(wrapped)
	default:
		return wrapped
	}
}

func enumSuffix(name, prefix string) string {
	return strings.TrimPrefix(name, prefix)
}
