// Package auth provides the service-to-service identity of the orchestrator: an OAuth 2.0
// client-credentials access token for the Keycloak client `svc-orchestrator`, cached until it
// expires and attached to every outbound call (REST, GraphQL, gRPC). The token and the client
// secret are never logged.
package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/clientcredentials"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// expiryMargin is how long before its expiry a cached token stops being reused.
const expiryMargin = 30 * time.Second

// TokenSource yields a valid access token.
type TokenSource interface {
	Token(ctx context.Context) (string, error)
	// Invalidate drops the cached token: the next Token call fetches a new one. It is called when
	// a peer answers 401 / UNAUTHENTICATED although the token has not expired locally (revocation,
	// key rotation, clock skew), so that the retry does not present the same rejected token.
	Invalidate()
}

// Config is the client-credentials configuration (env: KEYCLOAK_TOKEN_URL, KEYCLOAK_CLIENT_ID,
// KEYCLOAK_CLIENT_SECRET).
type Config struct {
	TokenURL     string
	ClientID     string
	ClientSecret string
}

type clientCredentials struct {
	conf       clientcredentials.Config
	httpClient *http.Client

	mu     sync.Mutex
	token  string
	expiry time.Time
}

// NewClientCredentials returns a TokenSource that fetches a token with the client-credentials
// grant and reuses it until shortly before its expiry, or until it is invalidated (safe for
// concurrent use).
func NewClientCredentials(cfg Config, httpClient *http.Client) TokenSource {
	return &clientCredentials{
		conf: clientcredentials.Config{
			ClientID:     cfg.ClientID,
			ClientSecret: cfg.ClientSecret,
			TokenURL:     cfg.TokenURL,
			AuthStyle:    oauth2.AuthStyleInParams,
		},
		httpClient: httpClient,
	}
}

func (c *clientCredentials) Token(ctx context.Context) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.token != "" && time.Now().Before(c.expiry) {
		return c.token, nil
	}
	if c.httpClient != nil {
		ctx = context.WithValue(ctx, oauth2.HTTPClient, c.httpClient)
	}
	token, err := c.conf.Token(ctx)
	if err != nil {
		// oauth2.RetrieveError embeds the raw response body: report the status only.
		var retrieve *oauth2.RetrieveError
		if errors.As(err, &retrieve) && retrieve.Response != nil {
			return "", fmt.Errorf("client-credentials token request failed: HTTP %d %s",
				retrieve.Response.StatusCode, retrieve.ErrorCode)
		}
		return "", errors.New("client-credentials token request failed: token endpoint unreachable")
	}
	c.token = token.AccessToken
	c.expiry = token.Expiry.Add(-expiryMargin)
	if token.Expiry.IsZero() {
		// No expires_in: do not cache a token of unknown lifetime.
		c.expiry = time.Time{}
	}
	return c.token, nil
}

func (c *clientCredentials) Invalidate() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.token, c.expiry = "", time.Time{}
}

// StaticToken is a fixed TokenSource (tests, local runs without Keycloak).
type StaticToken string

// Token returns the fixed token.
func (s StaticToken) Token(context.Context) (string, error) { return string(s), nil }

// Invalidate does nothing: a static token cannot be renewed.
func (StaticToken) Invalidate() {}

// Transport is an http.RoundTripper that adds `Authorization: Bearer <token>` to every request
// and invalidates the cached token when the peer answers 401.
type Transport struct {
	Source TokenSource
	Base   http.RoundTripper
}

// RoundTrip implements http.RoundTripper.
func (t *Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	token, err := t.Source.Token(req.Context())
	if err != nil {
		return nil, err
	}
	clone := req.Clone(req.Context())
	clone.Header.Set("Authorization", "Bearer "+token)
	base := t.Base
	if base == nil {
		base = http.DefaultTransport
	}
	resp, err := base.RoundTrip(clone)
	if err == nil && resp.StatusCode == http.StatusUnauthorized {
		// The 401 is returned as is (the activity retry policy retries it); the next attempt
		// will carry a freshly issued token.
		t.Source.Invalidate()
	}
	return resp, err
}

// PerRPC implements grpc credentials.PerRPCCredentials with the same token.
type PerRPC struct {
	Source TokenSource
}

// GetRequestMetadata implements credentials.PerRPCCredentials.
func (p PerRPC) GetRequestMetadata(ctx context.Context, _ ...string) (map[string]string, error) {
	token, err := p.Source.Token(ctx)
	if err != nil {
		return nil, err
	}
	return map[string]string{"authorization": "Bearer " + token}, nil
}

// RequireTransportSecurity implements credentials.PerRPCCredentials. Service-to-service traffic
// stays on the private compose network in plaintext; TLS termination is a deployment concern.
func (PerRPC) RequireTransportSecurity() bool { return false }

// InvalidateOnUnauthenticated is the gRPC counterpart of Transport's 401 handling: a unary client
// interceptor that drops the cached token when a call fails with UNAUTHENTICATED.
func InvalidateOnUnauthenticated(source TokenSource) grpc.UnaryClientInterceptor {
	return func(ctx context.Context, method string, req, reply any, cc *grpc.ClientConn,
		invoker grpc.UnaryInvoker, opts ...grpc.CallOption) error {
		err := invoker(ctx, method, req, reply, cc, opts...)
		if status.Code(err) == codes.Unauthenticated {
			source.Invalidate()
		}
		return err
	}
}
