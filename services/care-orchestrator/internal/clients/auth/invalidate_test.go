package auth_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
)

// A 401 means the cached token is no longer accepted (revoked, key rotation, clock skew) although
// it has not expired locally: the retry must present a NEW token, not the same one.
func TestTransport_401InvalidatesTheCachedTokenSoTheRetryFetchesANewOne(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	var mu sync.Mutex
	var seen []string
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		seen = append(seen, r.Header.Get("Authorization"))
		if r.Header.Get("Authorization") == "Bearer token-1" {
			w.WriteHeader(http.StatusUnauthorized) // token-1 has been revoked
		}
	}))
	defer api.Close()
	client := &http.Client{Transport: &auth.Transport{Source: source(k, "s3cret")}}

	first, err := client.Get(api.URL)
	require.NoError(t, err)
	first.Body.Close()
	second, err := client.Get(api.URL) // the activity retry
	require.NoError(t, err)
	second.Body.Close()

	assert.Equal(t, http.StatusUnauthorized, first.StatusCode)
	assert.Equal(t, http.StatusOK, second.StatusCode)
	assert.Equal(t, []string{"Bearer token-1", "Bearer token-2"}, seen)
	assert.EqualValues(t, 2, k.requests.Load())
}

func TestInvalidate_ForcesANewTokenRequest(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	ts := source(k, "s3cret")

	first, err := ts.Token(context.Background())
	require.NoError(t, err)
	ts.Invalidate()
	second, err := ts.Token(context.Background())
	require.NoError(t, err)

	assert.NotEqual(t, first, second)
	assert.EqualValues(t, 2, k.requests.Load())
}

func TestUnaryInterceptor_UnauthenticatedInvalidatesTheCachedToken(t *testing.T) {
	k := newFakeKeycloak(t, 300)
	ts := source(k, "s3cret")
	_, err := ts.Token(context.Background())
	require.NoError(t, err)
	interceptor := auth.InvalidateOnUnauthenticated(ts)

	ok := func(context.Context, string, any, any, *grpc.ClientConn, ...grpc.CallOption) error { return nil }
	rejected := func(context.Context, string, any, any, *grpc.ClientConn, ...grpc.CallOption) error {
		return status.Error(codes.Unauthenticated, "token expired")
	}

	require.NoError(t, interceptor(context.Background(), "/svc/Method", nil, nil, nil, ok))
	_, err = ts.Token(context.Background())
	require.NoError(t, err)
	assert.EqualValues(t, 1, k.requests.Load(), "a successful call keeps the cached token")

	err = interceptor(context.Background(), "/svc/Method", nil, nil, nil, rejected)
	assert.Equal(t, codes.Unauthenticated, status.Code(err), "the error is still returned for the retry policy")
	_, err = ts.Token(context.Background())
	require.NoError(t, err)
	assert.EqualValues(t, 2, k.requests.Load())
}
