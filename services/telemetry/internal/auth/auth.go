// Package auth validates Keycloak access tokens (design spec §9: every service re-validates the JWT — zero trust)
// and holds the authorization policy of the telemetry APIs.
package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/time/rate"
)

// Realm roles (seed keycloak.roles).
const (
	RolePatient   = "patient"
	RoleMedecin   = "medecin"
	RoleInfirmier = "infirmier"
	RoleAdmin     = "admin"
	RoleService   = "service"
)

// Errors of token validation and authorization.
var (
	ErrMissingToken = errors.New("missing bearer token")
	ErrInvalidToken = errors.New("invalid token")
	ErrForbidden    = errors.New("forbidden")
)

// Principal is the authenticated caller.
type Principal struct {
	Subject   string
	Username  string // preferred_username, e.g. dr.belhadj (service accounts: service-account-<client>)
	ClientID  string // azp / client_id
	Roles     []string
	PatientID string // patient_id claim (patients only)
}

// HasRole reports whether the principal has the realm role.
func (p Principal) HasRole(role string) bool { return slices.Contains(p.Roles, role) }

// IsService reports whether the principal is a service account.
func (p Principal) IsService() bool { return p.HasRole(RoleService) }

// IsStaff reports whether the principal is a care professional or an administrator.
func (p Principal) IsStaff() bool {
	return p.HasRole(RoleMedecin) || p.HasRole(RoleInfirmier) || p.HasRole(RoleAdmin)
}

// IsPatient reports whether the principal is a patient (and nothing more privileged).
func (p Principal) IsPatient() bool { return p.HasRole(RolePatient) && !p.IsStaff() && !p.IsService() }

// CanReadPatient implements the resource-level rule (OWASP API1 BOLA): staff and services read every patient,
// a patient only reads their own data.
func (p Principal) CanReadPatient(patientID string) bool {
	if p.IsStaff() || p.IsService() {
		return true
	}
	return p.HasRole(RolePatient) && p.PatientID != "" && p.PatientID == patientID
}

// CanReadTelemetry reports whether the principal may call MonitoringService / AlertService at all. A patient
// token without the patient_id claim fails closed: it could otherwise be scoped to « every patient ».
func (p Principal) CanReadTelemetry() bool {
	return p.IsStaff() || p.IsService() || (p.HasRole(RolePatient) && p.PatientID != "")
}

// CanAcknowledge reports whether the principal may acknowledge alerts (care staff, administrators, services).
func (p Principal) CanAcknowledge() bool { return p.IsStaff() || p.IsService() }

type principalKey struct{}

// WithPrincipal stores the principal in the context.
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalKey{}, p)
}

// FromContext returns the authenticated principal.
func FromContext(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(principalKey{}).(Principal)
	return p, ok
}

// Verifier validates RS/ES/PS-signed access tokens: signature (JWKS), issuer, audience, expiry.
type Verifier struct {
	keyfunc  jwt.Keyfunc
	issuer   string
	audience string
	now      func() time.Time
}

// NewVerifier returns a verifier using the given key function (a local key in tests, the JWKS in production).
func NewVerifier(keyfunc jwt.Keyfunc, issuer, audience string) *Verifier {
	return &Verifier{keyfunc: keyfunc, issuer: issuer, audience: audience, now: time.Now}
}

// NewJWKSVerifier fetches signing keys from the Keycloak JWKS endpoint and refreshes them in the background.
// An unreachable Keycloak at startup is not fatal: keys are fetched again when an unknown key id shows up.
func NewJWKSVerifier(ctx context.Context, jwksURL, issuer, audience string) (*Verifier, error) {
	kf, err := keyfunc.NewDefaultOverrideCtx(ctx, []string{jwksURL}, keyfunc.Override{
		HTTPTimeout:       5 * time.Second,
		RefreshInterval:   15 * time.Minute,
		RefreshUnknownKID: rate.NewLimiter(rate.Every(10*time.Second), 1),
		RateLimitWaitMax:  5 * time.Second,
		RefreshErrorHandlerFunc: func(u string) func(context.Context, error) {
			return func(ctx context.Context, err error) {
				slog.WarnContext(ctx, "JWKS not reachable yet, tokens are rejected until it is", "url", u, "error", err.Error())
			}
		},
	})
	if err != nil {
		return nil, fmt.Errorf("jwks: %w", err)
	}
	return NewVerifier(kf.Keyfunc, issuer, audience), nil
}

type claims struct {
	jwt.RegisteredClaims
	PreferredUsername string `json:"preferred_username"`
	Azp               string `json:"azp"`
	ClientID          string `json:"client_id"`
	PatientID         string `json:"patient_id"`
	RealmAccess       struct {
		Roles []string `json:"roles"`
	} `json:"realm_access"`
}

// Verify validates a raw token and returns its principal.
func (v *Verifier) Verify(raw string) (Principal, error) {
	if raw == "" {
		return Principal{}, ErrMissingToken
	}
	var c claims
	_, err := jwt.ParseWithClaims(raw, &c, v.keyfunc,
		jwt.WithValidMethods([]string{"RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384"}),
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience(v.audience),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(30*time.Second),
		jwt.WithTimeFunc(v.now),
	)
	if err != nil {
		return Principal{}, fmt.Errorf("%w: %v", ErrInvalidToken, err)
	}
	client := c.Azp
	if client == "" {
		client = c.ClientID
	}
	return Principal{
		Subject: c.Subject, Username: c.PreferredUsername, ClientID: client, Roles: c.RealmAccess.Roles,
		PatientID: c.PatientID,
	}, nil
}

// BearerToken extracts the token of an "Authorization: Bearer <token>" value.
func BearerToken(header string) string {
	scheme, token, ok := strings.Cut(strings.TrimSpace(header), " ")
	if !ok || !strings.EqualFold(scheme, "bearer") {
		return ""
	}
	return strings.TrimSpace(token)
}
