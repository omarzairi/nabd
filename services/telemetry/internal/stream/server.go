// Package stream is the gRPC driving adapter: DeviceGateway (bidirectional ingestion), MonitoringService and
// AlertService of nabd.telemetry.v1, with JWT authentication, protovalidate validation and google.rpc error
// details.
package stream

import (
	"log/slog"
	"time"

	"buf.build/go/protovalidate"
	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/keepalive"
	"google.golang.org/grpc/reflection"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/auth"
)

// ServerDeps groups what the gRPC server needs.
type ServerDeps struct {
	Ingestor      *app.Ingestor
	Alerts        *app.AlertService
	Monitoring    *app.MonitoringService
	Verifier      *auth.Verifier
	DeviceClients []string
	Log           *slog.Logger
	// Shutdown is closed when the service stops: open streams end with UNAVAILABLE.
	Shutdown <-chan struct{}
	// Options are extra server options (OpenTelemetry stats handler).
	Options []grpc.ServerOption
}

// Server bundles the gRPC server and its health service.
type Server struct {
	GRPC   *grpc.Server
	Health *health.Server
}

// Services lists the gRPC services whose health is reported.
var Services = []string{
	telemetryv1.DeviceGateway_ServiceDesc.ServiceName,
	telemetryv1.MonitoringService_ServiceDesc.ServiceName,
	telemetryv1.AlertService_ServiceDesc.ServiceName,
}

// NewServer builds the gRPC server: the three nabd.telemetry.v1 services, grpc.health.v1 and server reflection.
func NewServer(deps ServerDeps) (*Server, error) {
	validator, err := protovalidate.New()
	if err != nil {
		return nil, err
	}
	ic := NewInterceptors(deps.Verifier, validator, deps.DeviceClients, deps.Log)
	opts := append([]grpc.ServerOption{
		grpc.ChainUnaryInterceptor(ic.Unary()),
		grpc.ChainStreamInterceptor(ic.Stream()),
		// Detect dead device connections (half-open TCP) so that their sessions end and state is kept consistent.
		grpc.KeepaliveParams(keepalive.ServerParameters{Time: 30 * time.Second, Timeout: 10 * time.Second}),
		grpc.KeepaliveEnforcementPolicy(keepalive.EnforcementPolicy{MinTime: 10 * time.Second, PermitWithoutStream: true}),
		grpc.MaxRecvMsgSize(1 << 20),
	}, deps.Options...)
	s := grpc.NewServer(opts...)
	telemetryv1.RegisterDeviceGatewayServer(s, NewGateway(deps.Ingestor, deps.Log, deps.Shutdown))
	telemetryv1.RegisterMonitoringServiceServer(s, NewMonitoring(deps.Monitoring, deps.Shutdown))
	telemetryv1.RegisterAlertServiceServer(s, NewAlerts(deps.Alerts, deps.Shutdown))

	hs := health.NewServer()
	healthpb.RegisterHealthServer(s, hs)
	for _, name := range append([]string{""}, Services...) {
		hs.SetServingStatus(name, healthpb.HealthCheckResponse_SERVING)
	}
	reflection.Register(s)
	return &Server{GRPC: s, Health: hs}, nil
}
