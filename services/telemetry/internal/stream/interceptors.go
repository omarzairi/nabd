package stream

import (
	"context"
	"log/slog"
	"runtime/debug"
	"slices"
	"strings"

	"buf.build/go/protovalidate"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/proto"

	"github.com/nabd/platform/services/telemetry/internal/auth"
)

// Method prefixes of the protected services.
const (
	deviceGatewayPrefix = "/nabd.telemetry.v1.DeviceGateway/"
	monitoringPrefix    = "/nabd.telemetry.v1.MonitoringService/"
	alertPrefix         = "/nabd.telemetry.v1.AlertService/"
)

// publicPrefixes are reachable without a token (probes and tooling).
var publicPrefixes = []string{"/grpc.health.v1.Health/", "/grpc.reflection.v1.ServerReflection/", "/grpc.reflection.v1alpha.ServerReflection/"}

// Interceptors implements the cross-cutting concerns of every RPC: panic recovery (a faulty message never takes
// the server down), authentication and coarse authorization, protovalidate validation of every request and of
// every message received on a stream.
type Interceptors struct {
	verifier      *auth.Verifier
	validator     protovalidate.Validator
	deviceClients []string
	log           *slog.Logger
}

// NewInterceptors returns the interceptors; deviceClients are the service accounts allowed to act as devices.
func NewInterceptors(verifier *auth.Verifier, validator protovalidate.Validator, deviceClients []string, log *slog.Logger) *Interceptors {
	return &Interceptors{verifier: verifier, validator: validator, deviceClients: deviceClients, log: log}
}

func isPublic(method string) bool {
	for _, p := range publicPrefixes {
		if strings.HasPrefix(method, p) {
			return true
		}
	}
	return false
}

// authenticate verifies the bearer token and applies the per-service policy.
func (i *Interceptors) authenticate(ctx context.Context, method string) (context.Context, error) {
	if isPublic(method) {
		return ctx, nil
	}
	md, _ := metadata.FromIncomingContext(ctx)
	var raw string
	if values := md.Get("authorization"); len(values) > 0 {
		raw = auth.BearerToken(values[0])
	}
	p, err := i.verifier.Verify(raw)
	if err != nil {
		return nil, Errorf(codes.Unauthenticated, ReasonUnauthenticated, "jeton d’accès absent, expiré ou invalide")
	}
	allowed := false
	switch {
	case strings.HasPrefix(method, deviceGatewayPrefix):
		allowed = p.IsService() && slices.Contains(i.deviceClients, p.ClientID)
	case strings.HasPrefix(method, monitoringPrefix), strings.HasPrefix(method, alertPrefix):
		allowed = p.CanReadTelemetry()
	}
	if !allowed {
		return nil, Errorf(codes.PermissionDenied, ReasonForbidden, "rôle insuffisant pour cette opération")
	}
	return auth.WithPrincipal(ctx, p), nil
}

func (i *Interceptors) recover(ctx context.Context, method string, err *error) {
	if r := recover(); r != nil {
		i.log.ErrorContext(ctx, "panic recovered in gRPC handler", "method", method, "panic", r, "stack", string(debug.Stack()))
		*err = Errorf(codes.Internal, ReasonInternal, "erreur interne")
	}
}

// Unary returns the unary interceptor.
func (i *Interceptors) Unary() grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (resp any, err error) {
		defer i.recover(ctx, info.FullMethod, &err)
		ctx, err = i.authenticate(ctx, info.FullMethod)
		if err != nil {
			return nil, err
		}
		if msg, ok := req.(proto.Message); ok && !isPublic(info.FullMethod) {
			if verr := i.validator.Validate(msg); verr != nil {
				return nil, ValidationStatus(verr)
			}
		}
		return handler(ctx, req)
	}
}

// Stream returns the stream interceptor.
func (i *Interceptors) Stream() grpc.StreamServerInterceptor {
	return func(srv any, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) (err error) {
		defer i.recover(ss.Context(), info.FullMethod, &err)
		ctx, err := i.authenticate(ss.Context(), info.FullMethod)
		if err != nil {
			return err
		}
		return handler(srv, &validatingStream{ServerStream: ss, ctx: ctx, validator: i.validator, validate: !isPublic(info.FullMethod)})
	}
}

// validatingStream validates every message received on a stream.
type validatingStream struct {
	grpc.ServerStream
	ctx       context.Context
	validator protovalidate.Validator
	validate  bool
}

func (s *validatingStream) Context() context.Context { return s.ctx }

func (s *validatingStream) RecvMsg(m any) error {
	if err := s.ServerStream.RecvMsg(m); err != nil {
		return err
	}
	if msg, ok := m.(proto.Message); ok && s.validate {
		if err := s.validator.Validate(msg); err != nil {
			return ValidationStatus(err)
		}
	}
	return nil
}
