package auth_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
)

// fakeKeycloak is an in-process token endpoint implementing the client-credentials grant.
type fakeKeycloak struct {
	*httptest.Server
	requests  atomic.Int32
	expiresIn int
	fail      atomic.Bool
}

func newFakeKeycloak(t *testing.T, expiresIn int) *fakeKeycloak {
	t.Helper()
	k := &fakeKeycloak{expiresIn: expiresIn}
	k.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := k.requests.Add(1)
		if k.fail.Load() {
			http.Error(w, `{"error":"server_error"}`, http.StatusServiceUnavailable)
			return
		}
		require.NoError(t, r.ParseForm())
		if r.PostForm.Get("grant_type") != "client_credentials" ||
			r.PostForm.Get("client_id") != "svc-orchestrator" || r.PostForm.Get("client_secret") != "s3cret" {
			http.Error(w, `{"error":"invalid_client"}`, http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": "token-" + string(rune('0'+n)), "token_type": "Bearer", "expires_in": k.expiresIn,
		})
	}))
	t.Cleanup(k.Close)
	return k
}

func source(k *fakeKeycloak, secret string) auth.TokenSource {
	return auth.NewClientCredentials(auth.Config{
		TokenURL: k.URL, ClientID: "svc-orchestrator", ClientSecret: secret,
	}, k.Client())
}

func TestClientCredentials_TokenIsCachedUntilExpiry(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	ts := source(k, "s3cret")

	first, err := ts.Token(context.Background())
	require.NoError(t, err)
	second, err := ts.Token(context.Background())
	require.NoError(t, err)

	assert.Equal(t, "token-1", first)
	assert.Equal(t, first, second)
	assert.EqualValues(t, 1, k.requests.Load(), "one token request for several outbound calls")
}

func TestClientCredentials_ExpiredTokenIsRenewed(t *testing.T) {
	k := newFakeKeycloak(t, 1) // expires within the safety margin: never reusable
	ts := source(k, "s3cret")

	first, err := ts.Token(context.Background())
	require.NoError(t, err)
	second, err := ts.Token(context.Background())
	require.NoError(t, err)

	assert.NotEqual(t, first, second)
	assert.EqualValues(t, 2, k.requests.Load())
}

func TestClientCredentials_ErrorNeverLeaksTheSecret(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	ts := source(k, "wrong-secret-value")

	_, err := ts.Token(context.Background())
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "wrong-secret-value")
}

func TestTransport_AddsBearerTokenToEveryRequest(t *testing.T) {
	var got []string
	api := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got = append(got, r.Header.Get("Authorization"))
	}))
	defer api.Close()

	client := &http.Client{Transport: &auth.Transport{Source: auth.StaticToken("abc")}}
	for range 2 {
		resp, err := client.Get(api.URL)
		require.NoError(t, err)
		resp.Body.Close()
	}
	assert.Equal(t, []string{"Bearer abc", "Bearer abc"}, got)
}

func TestTransport_FailsTheRequestWhenNoTokenCanBeObtained(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	k.fail.Store(true)
	called := false
	api := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { called = true }))
	defer api.Close()

	client := &http.Client{Transport: &auth.Transport{Source: source(k, "s3cret")}}
	_, err := client.Get(api.URL)

	require.Error(t, err)
	assert.False(t, called, "no unauthenticated call is ever sent")
}

func TestPerRPC_ProvidesAuthorizationMetadata(t *testing.T) {
	creds := auth.PerRPC{Source: auth.StaticToken("abc")}
	md, err := creds.GetRequestMetadata(context.Background())
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"authorization": "Bearer abc"}, md)
	assert.False(t, creds.RequireTransportSecurity(), "plaintext gRPC on the internal compose network")
}
