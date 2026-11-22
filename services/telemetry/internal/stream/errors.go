package stream

import (
	"context"
	"errors"

	"buf.build/go/protovalidate"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/nabd/platform/services/telemetry/internal/app"
)

// ErrorDomain is the google.rpc.ErrorInfo domain of telemetry errors.
const ErrorDomain = "telemetry.nabd.tn"

// Stable error reasons (google.rpc.ErrorInfo.reason).
const (
	ReasonUnauthenticated    = "UNAUTHENTICATED"
	ReasonForbidden          = "FORBIDDEN"
	ReasonValidation         = "VALIDATION_FAILED"
	ReasonHelloRequired      = "HELLO_REQUIRED"
	ReasonHelloRepeated      = "HELLO_REPEATED"
	ReasonDeviceUnknown      = "DEVICE_UNKNOWN"
	ReasonDeviceNotPaired    = "DEVICE_NOT_PAIRED"
	ReasonSessionMismatch    = "SESSION_MISMATCH"
	ReasonSessionSuperseded  = "SESSION_SUPERSEDED"
	ReasonShuttingDown       = "SERVER_SHUTTING_DOWN"
	ReasonStorageUnavailable = "STORAGE_UNAVAILABLE"
	ReasonNotFound           = "NOT_FOUND"
	ReasonSlowSubscriber     = "SUBSCRIBER_TOO_SLOW"
	ReasonInvalidPageToken   = "INVALID_PAGE_TOKEN"
	ReasonInternal           = "INTERNAL"
)

// Errorf builds a status carrying an ErrorInfo detail. Messages are French (user-facing).
func Errorf(code codes.Code, reason, message string, details ...*errdetails.BadRequest) error {
	st := status.New(code, message)
	withInfo, err := st.WithDetails(&errdetails.ErrorInfo{Reason: reason, Domain: ErrorDomain})
	if err != nil {
		return st.Err()
	}
	for _, d := range details {
		if w, err := withInfo.WithDetails(d); err == nil {
			withInfo = w
		}
	}
	return withInfo.Err()
}

// ValidationStatus maps protovalidate violations to INVALID_ARGUMENT with a BadRequest detail.
func ValidationStatus(err error) error {
	var verr *protovalidate.ValidationError
	if !errors.As(err, &verr) {
		return Errorf(codes.InvalidArgument, ReasonValidation, "message invalide")
	}
	br := &errdetails.BadRequest{}
	for _, v := range verr.Violations {
		field := protovalidate.FieldPathString(v.Proto.GetField())
		if field == "" {
			field = v.Proto.GetRuleId()
		}
		br.FieldViolations = append(br.FieldViolations, &errdetails.BadRequest_FieldViolation{
			Field: field, Description: v.Proto.GetMessage(), Reason: v.Proto.GetRuleId(),
		})
	}
	return Errorf(codes.InvalidArgument, ReasonValidation, "message invalide : "+verr.Error(), br)
}

// AppError maps application errors to gRPC statuses.
func AppError(err error) error {
	if err == nil {
		return nil
	}
	if _, ok := status.FromError(err); ok && status.Code(err) != codes.Unknown {
		return err
	}
	switch {
	case errors.Is(err, app.ErrNotFound):
		return Errorf(codes.NotFound, ReasonNotFound, "alerte introuvable")
	case errors.Is(err, app.ErrUnknownDevice):
		return Errorf(codes.PermissionDenied, ReasonDeviceUnknown, "capteur inconnu")
	case errors.Is(err, app.ErrDeviceNotPaired):
		return Errorf(codes.PermissionDenied, ReasonDeviceNotPaired, "capteur non apparié à ce patient")
	case errors.Is(err, app.ErrSessionMismatch):
		return Errorf(codes.InvalidArgument, ReasonSessionMismatch, "la mesure ne correspond pas au capteur ou au patient de la session")
	case errors.Is(err, context.Canceled):
		return status.Error(codes.Canceled, "requête annulée")
	case errors.Is(err, context.DeadlineExceeded):
		return status.Error(codes.DeadlineExceeded, "délai dépassé")
	default:
		return Errorf(codes.Unavailable, ReasonStorageUnavailable, "service temporairement indisponible, réessayer")
	}
}
