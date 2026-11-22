package stream

import (
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/nabd/platform/services/telemetry/internal/auth"
)

// patientScope is the second line of defence behind the interceptor: an empty scope (« every patient ») is never
// returned to a caller that is neither staff nor a service.
func TestPatientScopeFailsClosed(t *testing.T) {
	other := "0190a000-0000-7000-8000-000000000002"
	own := "0190a000-0000-7000-8000-000000000001"
	cases := []struct {
		name      string
		p         auth.Principal
		requested *string
		want      string
		code      codes.Code
	}{
		{"patient without claim, no filter", auth.Principal{Roles: []string{auth.RolePatient}}, nil, "", codes.PermissionDenied},
		{"patient without claim, filter", auth.Principal{Roles: []string{auth.RolePatient}}, &own, "", codes.PermissionDenied},
		{"no role at all", auth.Principal{}, nil, "", codes.PermissionDenied},
		{"patient, implicit own scope", auth.Principal{Roles: []string{auth.RolePatient}, PatientID: own}, nil, own, codes.OK},
		{"patient, another patient", auth.Principal{Roles: []string{auth.RolePatient}, PatientID: own}, &other, "", codes.PermissionDenied},
		{"doctor, every patient", auth.Principal{Roles: []string{auth.RoleMedecin}}, nil, "", codes.OK},
	}
	for _, c := range cases {
		got, err := patientScope(c.p, c.requested)
		if status.Code(err) != c.code || got != c.want {
			t.Errorf("%s: got %q, %v; want %q, %v", c.name, got, err, c.want, c.code)
		}
	}
}
