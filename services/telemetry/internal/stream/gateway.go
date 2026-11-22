package stream

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/protomap"
)

// Gateway implements nabd.telemetry.v1.DeviceGateway.
type Gateway struct {
	telemetryv1.UnimplementedDeviceGatewayServer
	ingest   *app.Ingestor
	log      *slog.Logger
	shutdown <-chan struct{}
	tick     time.Duration
}

// NewGateway returns the DeviceGateway server; closing shutdown ends every session with UNAVAILABLE so that the
// devices reconnect (graceful shutdown).
func NewGateway(ingest *app.Ingestor, log *slog.Logger, shutdown <-chan struct{}) *Gateway {
	return &Gateway{ingest: ingest, log: log, shutdown: shutdown, tick: time.Second}
}

// Connect is the bidirectional device session. One goroutine reads the stream; the handler goroutine is the only
// sender (acknowledgements and commands), so Send is never called concurrently. The per-device state lives in the
// Ingestor: a disconnection loses nothing and a reconnection resumes it.
func (g *Gateway) Connect(stream telemetryv1.DeviceGateway_ConnectServer) error {
	ctx := stream.Context()
	first, err := stream.Recv()
	if err != nil {
		return recvError(err)
	}
	hello := first.GetHello()
	if hello == nil {
		return Errorf(codes.FailedPrecondition, ReasonHelloRequired, "le premier message doit être DeviceHello")
	}
	session, initial, err := g.ingest.OpenSession(ctx, protomap.HelloFromProto(hello))
	if err != nil {
		return AppError(err)
	}
	log := g.log.With("device_id", session.DeviceID())
	log.InfoContext(ctx, "device session opened", "firmware", hello.GetFirmwareVersion(), "sampling_interval_ms", hello.GetSamplingIntervalMs())
	defer func() {
		session.Close(context.WithoutCancel(ctx))
		log.InfoContext(ctx, "device session closed")
	}()
	// Flush the response headers now: some clients (tonic) wait for them before streaming their measurements.
	if err := stream.SendHeader(metadata.MD{}); err != nil {
		return err
	}
	if err := send(stream, initial); err != nil {
		return err
	}

	done := make(chan struct{})
	defer close(done)
	msgs := make(chan *telemetryv1.DeviceMessage)
	recvErr := make(chan error, 1)
	go func() {
		// The interceptor's recovery does not cover this goroutine (RecvMsg runs protovalidate here): a panic ends
		// this session with INTERNAL, never the service.
		defer func() {
			if r := recover(); r != nil {
				log.ErrorContext(ctx, "panic recovered while reading the device stream", "panic", fmt.Sprint(r))
				select {
				case recvErr <- Errorf(codes.Internal, ReasonInternal, "erreur interne"):
				default:
				}
			}
		}()
		for {
			m, err := stream.Recv()
			if err != nil {
				recvErr <- err
				return
			}
			select {
			case msgs <- m:
			case <-done:
				return
			}
		}
	}()

	ticker := time.NewTicker(g.tick)
	defer ticker.Stop()
	for {
		var out []app.Outbound
		select {
		case m := <-msgs:
			out, err = g.handle(ctx, session, m)
		case err := <-recvErr:
			return recvError(err)
		case <-ticker.C:
			out, err = session.Tick(ctx)
		case <-session.Superseded():
			return Errorf(codes.Aborted, ReasonSessionSuperseded, "session remplacée par une nouvelle connexion du capteur")
		case <-g.shutdown:
			return Errorf(codes.Unavailable, ReasonShuttingDown, "arrêt du serveur : se reconnecter")
		case <-ctx.Done():
			return nil
		}
		if err != nil {
			log.WarnContext(ctx, "device session ended on error", "error", err.Error())
			return AppError(err)
		}
		if err := send(stream, out); err != nil {
			return err
		}
	}
}

func (g *Gateway) handle(ctx context.Context, s *app.Session, m *telemetryv1.DeviceMessage) ([]app.Outbound, error) {
	switch p := m.GetPayload().(type) {
	case *telemetryv1.DeviceMessage_Vital:
		return s.HandleVital(ctx, protomap.VitalFromProto(p.Vital))
	case *telemetryv1.DeviceMessage_Motion:
		return s.HandleMotion(ctx, protomap.MotionFromProto(p.Motion))
	case *telemetryv1.DeviceMessage_Heartbeat:
		return s.HandleHeartbeat(p.Heartbeat.GetDeviceId())
	case *telemetryv1.DeviceMessage_Consciousness:
		c := p.Consciousness
		return nil, s.HandleConsciousness(c.GetDeviceId(), c.GetPatientId(), domain.Consciousness(c.GetLevel()), c.GetEffectiveAt().AsTime())
	case *telemetryv1.DeviceMessage_FallCancellation:
		f := p.FallCancellation
		return nil, s.HandleFallCancellation(ctx, f.GetDeviceId(), f.GetPatientId(), f.GetCancelledAt().AsTime())
	case *telemetryv1.DeviceMessage_CommandResult:
		r := p.CommandResult
		s.HandleCommandResult(ctx, r.GetCommandId(), r.GetApplied(), r.GetDetail())
		return nil, nil
	case *telemetryv1.DeviceMessage_Hello:
		return nil, Errorf(codes.FailedPrecondition, ReasonHelloRepeated, "DeviceHello déjà reçu pour cette session")
	default:
		return nil, nil
	}
}

func send(stream telemetryv1.DeviceGateway_ConnectServer, out []app.Outbound) error {
	for _, o := range out {
		if err := stream.Send(protomap.OutboundToProto(o)); err != nil {
			return err
		}
	}
	return nil
}

// recvError ends the session quietly when the device closed the stream, and propagates validation errors.
func recvError(err error) error {
	if errors.Is(err, io.EOF) || status.Code(err) == codes.Canceled {
		return nil
	}
	return err
}
