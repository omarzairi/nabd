package stream_test

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
	"github.com/nabd/platform/services/telemetry/internal/store"
	"github.com/nabd/platform/services/telemetry/internal/stream"
)

// panickingStream delivers a DeviceHello, then panics in Recv (as a faulty validator or decoder would).
type panickingStream struct {
	mu    sync.Mutex
	calls int
	ctx   context.Context
}

func (p *panickingStream) Recv() (*telemetryv1.DeviceMessage, error) {
	p.mu.Lock()
	p.calls++
	n := p.calls
	p.mu.Unlock()
	if n == 1 {
		return hello(device1, patient1, 5000), nil
	}
	panic("decoder bug")
}
func (p *panickingStream) Send(*telemetryv1.ServerMessage) error { return nil }
func (p *panickingStream) SetHeader(metadata.MD) error           { return nil }
func (p *panickingStream) SendHeader(metadata.MD) error          { return nil }
func (p *panickingStream) SetTrailer(metadata.MD)                {}
func (p *panickingStream) Context() context.Context              { return p.ctx }
func (p *panickingStream) SendMsg(any) error                     { return nil }
func (p *panickingStream) RecvMsg(any) error                     { return nil }

// Review fix 9: the reader goroutine runs outside the interceptor's recovery; a panic there must end the session
// with INTERNAL instead of crashing the service.
func TestPanicInTheReaderGoroutineEndsTheSessionOnly(t *testing.T) {
	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	newID := func() string { return uuid.Must(uuid.NewV7()).String() }
	ing := app.NewIngestor(app.DefaultIngestConfig(), app.IngestorDeps{
		Store: store.NewMemory(), Events: kafka.Events{NewID: newID}, Clock: time.Now, NewID: newID, Log: log,
		Profiles: []domain.PatientProfile{{PatientID: patient1, DeviceID: device1, Spo2Scale: domain.Spo2Scale1}},
	})
	gw := stream.NewGateway(ing, log, make(chan struct{}))
	done := make(chan error, 1)
	go func() { done <- gw.Connect(&panickingStream{ctx: context.Background()}) }()
	select {
	case err := <-done:
		if status.Code(err) != codes.Internal {
			t.Fatalf("got %v, want INTERNAL", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("session did not end after the panic")
	}
}
