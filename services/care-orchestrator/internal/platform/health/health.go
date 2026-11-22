// Package health serves the liveness and readiness probes (`GET /health/live`,
// `GET /health/ready`) and implements the `healthcheck` sub-command used by the container
// HEALTHCHECK (the distroless image has no curl).
package health

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Check reports whether one dependency is usable; nil means healthy.
type Check func(ctx context.Context) error

// Handler serves the probes. Readiness checks run lazily, on request, with a short timeout: a
// dependency that is down makes the service "not ready" but never crashes it.
type Handler struct {
	mu      sync.RWMutex
	checks  map[string]Check
	order   []string
	timeout time.Duration
}

// NewHandler builds a probe handler; each readiness check is bounded by timeout.
func NewHandler(timeout time.Duration) *Handler {
	return &Handler{checks: map[string]Check{}, timeout: timeout}
}

// Register adds (or replaces) a readiness check.
func (h *Handler) Register(name string, check Check) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, exists := h.checks[name]; !exists {
		h.order = append(h.order, name)
	}
	h.checks[name] = check
}

// Routes returns the HTTP routes of the probes.
func (h *Handler) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		write(w, http.StatusOK, map[string]any{"status": "UP"})
	})
	mux.HandleFunc("GET /health/ready", h.ready)
	return mux
}

func (h *Handler) ready(w http.ResponseWriter, r *http.Request) {
	h.mu.RLock()
	names := append([]string(nil), h.order...)
	checks := make(map[string]Check, len(h.checks))
	for name, check := range h.checks {
		checks[name] = check
	}
	h.mu.RUnlock()

	ctx, cancel := context.WithTimeout(r.Context(), h.timeout)
	defer cancel()

	status, code := "UP", http.StatusOK
	results := make(map[string]string, len(names))
	for _, name := range names {
		if err := checks[name](ctx); err != nil {
			// The cause stays in the service logs: the probe only exposes the state.
			results[name] = "DOWN"
			status, code = "DOWN", http.StatusServiceUnavailable
			continue
		}
		results[name] = "UP"
	}
	write(w, code, map[string]any{"status": status, "checks": results})
}

func write(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(body)
}

// Probe performs the container health check: GET url and succeed on HTTP 200.
func Probe(ctx context.Context, url string) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unhealthy: HTTP %d", resp.StatusCode)
	}
	return nil
}
