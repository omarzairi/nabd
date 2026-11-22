package auth_test

import (
	"errors"
	"testing"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/auth"
	"github.com/nabd/platform/services/telemetry/internal/auth/authtest"
)

func TestVerifyAcceptsAValidKeycloakToken(t *testing.T) {
	iss := authtest.New(t)
	p, err := iss.Verifier().Verify(iss.Patient(t, "ahmed.bensalah", "0190a000-0000-7000-8000-000000000001"))
	if err != nil {
		t.Fatal(err)
	}
	if p.Username != "ahmed.bensalah" || p.PatientID != "0190a000-0000-7000-8000-000000000001" || !p.IsPatient() {
		t.Errorf("principal = %+v", p)
	}
	svc, err := iss.Verifier().Verify(iss.Device(t))
	if err != nil || svc.ClientID != "svc-simulator" || !svc.IsService() {
		t.Errorf("service principal = %+v, %v", svc, err)
	}
}

func TestVerifyRejectsInvalidTokens(t *testing.T) {
	iss := authtest.New(t)
	other := authtest.New(t)
	cases := map[string]string{
		"empty":          "",
		"garbage":        "not-a-jwt",
		"wrong issuer":   iss.Sign(t, authtest.Claims{Roles: []string{"medecin"}, Issuer: "http://evil/realms/nabd"}),
		"wrong audience": iss.Sign(t, authtest.Claims{Roles: []string{"medecin"}, Audience: []string{"account"}}),
		"expired":        iss.Sign(t, authtest.Claims{Roles: []string{"medecin"}, ExpiresIn: -time.Hour}),
		"foreign key":    other.Sign(t, authtest.Claims{Roles: []string{"medecin"}}),
	}
	for name, token := range cases {
		if _, err := iss.Verifier().Verify(token); err == nil {
			t.Errorf("%s: token accepted", name)
		} else if !errors.Is(err, auth.ErrInvalidToken) && !errors.Is(err, auth.ErrMissingToken) {
			t.Errorf("%s: unexpected error %v", name, err)
		}
	}
}

func TestResourceLevelAuthorization(t *testing.T) {
	own := "0190a000-0000-7000-8000-000000000001"
	other := "0190a000-0000-7000-8000-000000000002"
	patient := auth.Principal{Roles: []string{auth.RolePatient}, PatientID: own}
	doctor := auth.Principal{Roles: []string{auth.RoleMedecin}}
	service := auth.Principal{Roles: []string{auth.RoleService}}
	nobody := auth.Principal{Roles: []string{"offline_access"}}

	if !patient.CanReadPatient(own) || patient.CanReadPatient(other) {
		t.Error("a patient reads only their own data")
	}
	if !doctor.CanReadPatient(other) || !service.CanReadPatient(other) {
		t.Error("staff and services read every patient")
	}
	if patient.CanAcknowledge() || !doctor.CanAcknowledge() {
		t.Error("only staff and services acknowledge alerts")
	}
	if nobody.CanReadTelemetry() || nobody.CanReadPatient(own) {
		t.Error("a token without a Nabd role reads nothing")
	}
}

// Review fix 2: a patient token without patient_id must fail closed (never "all patients").
func TestPatientWithoutPatientIDClaimReadsNothing(t *testing.T) {
	orphan := auth.Principal{Roles: []string{auth.RolePatient}}
	if orphan.CanReadTelemetry() {
		t.Error("a patient without patient_id must not reach the telemetry APIs")
	}
	if orphan.CanReadPatient("") || orphan.CanReadPatient("0190a000-0000-7000-8000-000000000001") {
		t.Error("a patient without patient_id reads no patient")
	}
}

func TestBearerToken(t *testing.T) {
	if got := auth.BearerToken("Bearer abc.def"); got != "abc.def" {
		t.Errorf("got %q", got)
	}
	if got := auth.BearerToken("Basic abc"); got != "" {
		t.Errorf("got %q", got)
	}
}
