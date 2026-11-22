// Package authtest issues tokens signed by a local test key, shaped like Keycloak access tokens of realm nabd.
package authtest

import (
	"crypto/rand"
	"crypto/rsa"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/nabd/platform/services/telemetry/internal/auth"
)

// Issuer and Audience used by the tests (same values as the platform).
const (
	Issuer   = "http://localhost:8000/auth/realms/nabd"
	Audience = "nabd-api"
)

// TestIssuer signs tokens with an in-memory RSA key generated for the test run.
type TestIssuer struct {
	key *rsa.PrivateKey
}

// New generates a fresh signing key.
func New(t testing.TB) *TestIssuer {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate test key: %v", err)
	}
	return &TestIssuer{key: key}
}

// Verifier returns a verifier trusting this issuer's key.
func (i *TestIssuer) Verifier() *auth.Verifier {
	return auth.NewVerifier(func(*jwt.Token) (any, error) { return &i.key.PublicKey, nil }, Issuer, Audience)
}

// Claims are the token claims; zero values get realistic defaults.
type Claims struct {
	Subject   string
	Username  string
	ClientID  string
	Roles     []string
	PatientID string
	Issuer    string
	Audience  []string
	ExpiresIn time.Duration
}

// Sign returns a signed RS256 token.
func (i *TestIssuer) Sign(t testing.TB, c Claims) string {
	t.Helper()
	if c.Issuer == "" {
		c.Issuer = Issuer
	}
	if c.Audience == nil {
		c.Audience = []string{Audience, "account"}
	}
	if c.ExpiresIn == 0 {
		c.ExpiresIn = 5 * time.Minute
	}
	if c.Subject == "" {
		c.Subject = "0190a000-0000-7000-8fff-000000000001"
	}
	now := time.Now()
	claims := jwt.MapClaims{
		"iss": c.Issuer, "aud": c.Audience, "sub": c.Subject, "iat": now.Unix(), "exp": now.Add(c.ExpiresIn).Unix(),
		"realm_access": map[string]any{"roles": c.Roles},
	}
	if c.Username != "" {
		claims["preferred_username"] = c.Username
	}
	if c.ClientID != "" {
		claims["azp"] = c.ClientID
	}
	if c.PatientID != "" {
		claims["patient_id"] = c.PatientID
	}
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = "test"
	signed, err := token.SignedString(i.key)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return signed
}

// Device returns a svc-simulator service-account token.
func (i *TestIssuer) Device(t testing.TB) string {
	return i.Sign(t, Claims{Username: "service-account-svc-simulator", ClientID: "svc-simulator", Roles: []string{auth.RoleService}})
}

// Staff returns a token of a care professional or administrator.
func (i *TestIssuer) Staff(t testing.TB, username, role string) string {
	return i.Sign(t, Claims{Username: username, ClientID: "nabd-web", Roles: []string{role}})
}

// Patient returns a patient token bound to a patient id.
func (i *TestIssuer) Patient(t testing.TB, username, patientID string) string {
	return i.Sign(t, Claims{Username: username, ClientID: "nabd-web", Roles: []string{auth.RolePatient}, PatientID: patientID})
}
