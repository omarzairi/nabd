package coverage_test

import (
	"context"
	"errors"
	"net"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"

	coveragev1 "github.com/nabd/platform/services/care-orchestrator/gen/proto/nabd/coverage/v1"
	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/coverage"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/seed"
)

const patientID = "0190a000-0000-7000-8000-000000000006"

// fakeHub is an in-process CoverageService (the integration hub).
type fakeHub struct {
	coveragev1.UnimplementedCoverageServiceServer
	checkReq   *coveragev1.CheckCoverageRequest
	issueReq   *coveragev1.IssueCareSheetRequest
	authHeader []string
	coverage   *coveragev1.Coverage
	record     *coveragev1.PatientRecord
	sheet      *coveragev1.CareSheet
	err        error
}

func (f *fakeHub) CheckCoverage(ctx context.Context, req *coveragev1.CheckCoverageRequest) (*coveragev1.CheckCoverageResponse, error) {
	f.checkReq = req
	md, _ := metadata.FromIncomingContext(ctx)
	f.authHeader = md.Get("authorization")
	if f.err != nil {
		return nil, f.err
	}
	return &coveragev1.CheckCoverageResponse{Coverage: f.coverage}, nil
}

func (f *fakeHub) GetPatientRecord(context.Context, *coveragev1.GetPatientRecordRequest) (*coveragev1.GetPatientRecordResponse, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &coveragev1.GetPatientRecordResponse{Record: f.record}, nil
}

func (f *fakeHub) IssueCareSheet(_ context.Context, req *coveragev1.IssueCareSheetRequest) (*coveragev1.IssueCareSheetResponse, error) {
	f.issueReq = req
	if f.err != nil {
		return nil, f.err
	}
	return &coveragev1.IssueCareSheetResponse{CareSheet: f.sheet}, nil
}

func newClient(t *testing.T, hub *fakeHub) *coverage.Client {
	t.Helper()
	listener := bufconn.Listen(1 << 20)
	server := grpc.NewServer()
	coveragev1.RegisterCoverageServiceServer(server, hub)
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(server.Stop)

	conn, err := grpc.NewClient("passthrough:///hub",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return listener.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithPerRPCCredentials(auth.PerRPC{Source: auth.StaticToken("svc-token")}),
	)
	require.NoError(t, err)
	t.Cleanup(func() { _ = conn.Close() })

	ref, err := seed.Load(filepath.Join("../../../../..", "contracts/seed/seed-data.yaml"))
	require.NoError(t, err)
	client, err := coverage.New(conn, ref)
	require.NoError(t, err)
	return client
}

func TestCheckCoverage_OpenRights(t *testing.T) {
	hub := &fakeHub{coverage: &coveragev1.Coverage{Status: coveragev1.CoverageStatus_COVERAGE_STATUS_COVERED}}
	client := newClient(t, hub)

	res, err := client.CheckCoverage(context.Background(), activities.CoverageInput{PatientID: patientID, CareDate: "2026-11-17"})
	require.NoError(t, err)

	assert.Equal(t, domain.CoverageCovered, res.Status)
	assert.Equal(t, patientID, hub.checkReq.GetPatientId())
	assert.Equal(t, "2026-11-17", hub.checkReq.GetCareDate())
	assert.Equal(t, "CNV-ETB-0001", hub.checkReq.GetProviderCode())
	assert.Equal(t, coveragev1.PrestationType_PRESTATION_TYPE_CONSULTATION, hub.checkReq.GetPrestationType())
	assert.Equal(t, []string{"Bearer svc-token"}, hub.authHeader, "service token on every call")
}

// Patient 6 (Salma Jaziri): closed rights are a business outcome, never an error.
func TestCheckCoverage_ClosedRightsAreNotAnError(t *testing.T) {
	hub := &fakeHub{coverage: &coveragev1.Coverage{
		Status:        coveragev1.CoverageStatus_COVERAGE_STATUS_CLOSED,
		ClosureReason: coveragev1.ClosureReason_CLOSURE_REASON_INSUFFICIENT_CONTRIBUTIONS,
	}}
	res, err := newClient(t, hub).CheckCoverage(context.Background(), activities.CoverageInput{PatientID: patientID, CareDate: "2026-11-17"})
	require.NoError(t, err)
	assert.Equal(t, domain.CoverageClosed, res.Status)
	assert.Equal(t, "INSUFFICIENT_CONTRIBUTIONS", res.ClosureReason)
}

func TestCheckCoverage_UnknownInsured(t *testing.T) {
	hub := &fakeHub{coverage: &coveragev1.Coverage{Status: coveragev1.CoverageStatus_COVERAGE_STATUS_UNKNOWN}}
	res, err := newClient(t, hub).CheckCoverage(context.Background(), activities.CoverageInput{PatientID: patientID, CareDate: "2026-11-17"})
	require.NoError(t, err)
	assert.Equal(t, domain.CoverageUnknown, res.Status)
}

func TestCheckCoverage_TechnicalFailuresAreRetryable(t *testing.T) {
	for _, code := range []codes.Code{codes.Unavailable, codes.DeadlineExceeded, codes.Unauthenticated} {
		t.Run(code.String(), func(t *testing.T) {
			hub := &fakeHub{err: status.Error(code, "CNAM injoignable")}
			_, err := newClient(t, hub).CheckCoverage(context.Background(), activities.CoverageInput{PatientID: patientID, CareDate: "2026-11-17"})
			require.Error(t, err)
			var permanent *activities.PermanentError
			assert.False(t, errors.As(err, &permanent), "%s must be retried by the activity retry policy", code)
			assert.Equal(t, code, status.Code(err))
		})
	}
}

func TestCheckCoverage_InvalidRequestIsPermanent(t *testing.T) {
	hub := &fakeHub{err: status.Error(codes.InvalidArgument, "patient_id: UUID attendu")}
	_, err := newClient(t, hub).CheckCoverage(context.Background(), activities.CoverageInput{PatientID: "x", CareDate: "2026-11-17"})
	var permanent *activities.PermanentError
	assert.True(t, errors.As(err, &permanent))
}

func TestGetPatientContext_MapsClinicalDataWithoutIdentity(t *testing.T) {
	hub := &fakeHub{record: &coveragev1.PatientRecord{
		PatientId: patientID, CnamIdentifier: "1987654306", FamilyName: "Jaziri", GivenName: "Salma",
		BirthDate: "1959-03-12", Sex: coveragev1.Sex_SEX_FEMALE,
		History: []*coveragev1.MedicalHistoryEntry{
			{Icd10Code: "I50.9", Label: "Insuffisance cardiaque", Active: true},
			{Icd10Code: "I10", Label: "Hypertension artérielle essentielle", Active: true},
		},
		ApciDecisions: []*coveragev1.ApciDecision{
			{Icd10Code: "I50.9", Status: coveragev1.ApciStatus_APCI_STATUS_GRANTED},
			{Icd10Code: "I10", Status: coveragev1.ApciStatus_APCI_STATUS_REFUSED},
		},
		Allergies: []*coveragev1.Allergy{
			{Substance: "Pénicilline", Reaction: "Éruption", Severity: coveragev1.AllergySeverity_ALLERGY_SEVERITY_SEVERE},
		},
		Treatments: []*coveragev1.CurrentTreatment{
			{BrandName: "Concor", Dci: "Bisoprolol", AtcCode: "C07AB07", Dosage: "1 comprimé le matin"},
		},
	}}

	got, err := newClient(t, hub).GetPatientContext(context.Background(), patientID)
	require.NoError(t, err)

	assert.Equal(t, &domain.PatientContext{
		BirthDate: "1959-03-12", Sex: domain.SexFemale,
		Conditions: []domain.Condition{
			{ICD10Code: "I50.9", Label: "Insuffisance cardiaque", APCI: true},
			{ICD10Code: "I10", Label: "Hypertension artérielle essentielle", APCI: false},
		},
		Allergies:  []domain.Allergy{{Substance: "Pénicilline", Severity: "SEVERE", Reaction: "Éruption"}},
		Treatments: []domain.Treatment{{DCI: "Bisoprolol", ATCCode: "C07AB07", Dosage: "1 comprimé le matin"}},
	}, got)
}

func TestGetPatientContext_UnknownPatientIsPermanent(t *testing.T) {
	hub := &fakeHub{err: status.Error(codes.NotFound, "ASSURE_INCONNU")}
	_, err := newClient(t, hub).GetPatientContext(context.Background(), patientID)
	var permanent *activities.PermanentError
	assert.True(t, errors.As(err, &permanent))
}

func TestIssueCareSheet_EmergencySheetFromSeedTemplate(t *testing.T) {
	hub := &fakeHub{sheet: &coveragev1.CareSheet{
		CareSheetNumber: "BS-2026-000103", BillingStatus: coveragev1.BillingStatus_BILLING_STATUS_TO_REGULARIZE,
		TotalMillimes: 135000, CnamShareMillimes: 0, SignatureVerified: true,
	}}
	const interventionID = "0190a000-0000-7000-8005-000000000006"

	res, err := newClient(t, hub).IssueCareSheet(context.Background(), activities.CareSheetInput{
		InterventionID: interventionID, PatientID: patientID, CareDate: "2026-11-17", Routing: domain.RoutingAmbulance,
	})
	require.NoError(t, err)

	assert.Equal(t, activities.CareSheetResult{
		Number: "BS-2026-000103", BillingStatus: domain.BillingToRegularize, TotalMillimes: 135000, SignatureVerified: true,
	}, res)

	req := hub.issueReq
	assert.Equal(t, interventionID, req.GetIdempotencyKey(), "a replay returns the sheet already issued")
	assert.True(t, req.GetEmergency(), "emergency sheets are issued even with closed rights")
	assert.Equal(t, "CNV-ETB-0001", req.GetProviderCode())
	assert.Equal(t, "2026-11-17", req.GetCareDate())
	require.Len(t, req.GetActs(), 3)
	transport := req.GetActs()[0]
	assert.Equal(t, "TRANSPORT-AMB", transport.GetActCode())
	assert.Equal(t, coveragev1.PrestationType_PRESTATION_TYPE_MEDICAL_TRANSPORT, transport.GetPrestationType())
	assert.Equal(t, coveragev1.KeyLetter_KEY_LETTER_FLAT_FEE, transport.GetKeyLetter())
	assert.EqualValues(t, 60000, transport.GetFeeMillimes())
	consult := req.GetActs()[1]
	assert.Equal(t, coveragev1.PrestationType_PRESTATION_TYPE_CONSULTATION, consult.GetPrestationType())
	assert.Equal(t, coveragev1.KeyLetter_KEY_LETTER_CS, consult.GetKeyLetter())
	ecg := req.GetActs()[2]
	assert.Equal(t, coveragev1.PrestationType_PRESTATION_TYPE_MEDICAL_ACT, ecg.GetPrestationType())
	assert.Equal(t, coveragev1.KeyLetter_KEY_LETTER_KE, ecg.GetKeyLetter())
	assert.EqualValues(t, 10, ecg.GetCoefficient())
}

func TestIssueCareSheet_BusinessRefusalIsPermanentTechnicalFailureIsRetryable(t *testing.T) {
	in := activities.CareSheetInput{InterventionID: "i", PatientID: patientID, CareDate: "2026-11-17", Routing: domain.RoutingEmergencyAppointment}
	var permanent *activities.PermanentError

	_, err := newClient(t, &fakeHub{err: status.Error(codes.FailedPrecondition, "PLAFOND_ATTEINT")}).IssueCareSheet(context.Background(), in)
	assert.True(t, errors.As(err, &permanent))

	_, err = newClient(t, &fakeHub{err: status.Error(codes.Unavailable, "disjoncteur ouvert")}).IssueCareSheet(context.Background(), in)
	require.Error(t, err)
	assert.False(t, errors.As(err, &permanent))
}

func TestNew_RejectsUnknownSeedVocabulary(t *testing.T) {
	ref := seed.Reference{ProviderCode: "CNV-ETB-0001", CareSheetActs: map[domain.RoutingDecision][]seed.Act{
		domain.RoutingAmbulance: {{Code: "X", PrestationType: "INCONNU", KeyLetter: "C", Coefficient: 1}},
	}}
	_, err := coverage.New(nil, ref)
	assert.ErrorContains(t, err, "INCONNU")
}
