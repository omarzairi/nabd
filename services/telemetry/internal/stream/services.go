package stream

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"time"

	"google.golang.org/grpc/codes"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/auth"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/protomap"
)

func principal(ctx context.Context) (auth.Principal, error) {
	p, ok := auth.FromContext(ctx)
	if !ok {
		return auth.Principal{}, Errorf(codes.Unauthenticated, ReasonUnauthenticated, "authentification requise")
	}
	return p, nil
}

func forbidden() error {
	return Errorf(codes.PermissionDenied, ReasonForbidden, "accès refusé aux données de ce patient")
}

// patientScope resolves the patient filter of a request: a patient is implicitly limited to their own data and
// may not name another patient (OWASP API1 BOLA). An empty scope means « every patient », so it is only ever
// returned to staff and services: anyone else without a patient_id fails closed.
func patientScope(p auth.Principal, requested *string) (string, error) {
	switch {
	case p.IsStaff() || p.IsService():
		if requested == nil {
			return "", nil
		}
		return *requested, nil
	case p.PatientID == "":
		return "", forbidden()
	case requested == nil:
		return p.PatientID, nil
	case p.CanReadPatient(*requested):
		return *requested, nil
	default:
		return "", forbidden()
	}
}

// Monitoring implements nabd.telemetry.v1.MonitoringService.
type Monitoring struct {
	telemetryv1.UnimplementedMonitoringServiceServer
	svc      *app.MonitoringService
	shutdown <-chan struct{}
}

// NewMonitoring returns the MonitoringService server.
func NewMonitoring(svc *app.MonitoringService, shutdown <-chan struct{}) *Monitoring {
	return &Monitoring{svc: svc, shutdown: shutdown}
}

// WatchVitals streams a patient's vitals in real time.
func (m *Monitoring) WatchVitals(req *telemetryv1.WatchVitalsRequest, stream telemetryv1.MonitoringService_WatchVitalsServer) error {
	p, err := principal(stream.Context())
	if err != nil {
		return err
	}
	if !p.CanReadPatient(req.GetPatientId()) {
		return forbidden()
	}
	types := make([]domain.VitalType, 0, len(req.GetTypes()))
	for _, t := range req.GetTypes() {
		types = append(types, domain.VitalType(t))
	}
	sub := m.svc.Watch(req.GetPatientId(), types)
	defer sub.Close()
	for {
		select {
		case v, ok := <-sub.C():
			if !ok {
				return nil
			}
			if err := stream.Send(protomap.VitalToProto(v)); err != nil {
				return err
			}
		case <-m.shutdown:
			return Errorf(codes.Unavailable, ReasonShuttingDown, "arrêt du serveur : se reconnecter")
		case <-stream.Context().Done():
			return nil
		}
	}
}

// GetVitalsWindow returns min / max / mean / last per vital over the window and the current NEWS2.
func (m *Monitoring) GetVitalsWindow(ctx context.Context, req *telemetryv1.GetVitalsWindowRequest) (*telemetryv1.GetVitalsWindowResponse, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	if !p.CanReadPatient(req.GetPatientId()) {
		return nil, forbidden()
	}
	w, err := m.svc.VitalsWindow(ctx, req.GetPatientId(), req.GetWindow().AsDuration())
	if err != nil {
		return nil, AppError(err)
	}
	resp := &telemetryv1.GetVitalsWindowResponse{
		PatientId: w.PatientID, WindowStart: protomap.Timestamp(w.Start), WindowEnd: protomap.Timestamp(w.End), News2: protomap.News2ToProto(w.News2),
		Consciousness: telemetryv1.ConsciousnessLevel(w.Consciousness),
	}
	for _, a := range w.Aggregates {
		resp.Aggregates = append(resp.Aggregates, protomap.AggregateToProto(a))
	}
	return resp, nil
}

// Alerts implements nabd.telemetry.v1.AlertService.
type Alerts struct {
	telemetryv1.UnimplementedAlertServiceServer
	svc      *app.AlertService
	shutdown <-chan struct{}
}

// NewAlerts returns the AlertService server.
func NewAlerts(svc *app.AlertService, shutdown <-chan struct{}) *Alerts {
	return &Alerts{svc: svc, shutdown: shutdown}
}

// SubscribeAlerts streams the alerts raised from now on that match the filter and the caller's rights.
func (a *Alerts) SubscribeAlerts(req *telemetryv1.AlertFilter, stream telemetryv1.AlertService_SubscribeAlertsServer) error {
	p, err := principal(stream.Context())
	if err != nil {
		return err
	}
	var requested *string
	if req.PatientId != nil {
		requested = req.PatientId
	}
	patient, err := patientScope(p, requested)
	if err != nil {
		return err
	}
	filter := app.AlertFilter{MinRisk: domain.RiskLevel(req.GetMinRisk())}
	if patient != "" {
		filter.PatientIDs = []string{patient}
	}
	for _, t := range req.GetTypes() {
		filter.Types = append(filter.Types, domain.AlertType(t))
	}
	sub := a.svc.Subscribe(filter)
	defer sub.Close()
	for {
		select {
		case alert, ok := <-sub.C():
			if !ok {
				if sub.Lagged() {
					return Errorf(codes.ResourceExhausted, ReasonSlowSubscriber,
						"abonné trop lent : se réabonner et rattraper avec ListAlerts")
				}
				return nil
			}
			if err := stream.Send(protomap.AlertToProto(alert)); err != nil {
				return err
			}
		case <-a.shutdown:
			return Errorf(codes.Unavailable, ReasonShuttingDown, "arrêt du serveur : se reconnecter")
		case <-stream.Context().Done():
			return nil
		}
	}
}

// AcknowledgeAlert acknowledges an alert (idempotent) and publishes alert.acknowledged.
func (a *Alerts) AcknowledgeAlert(ctx context.Context, req *telemetryv1.AcknowledgeAlertRequest) (*telemetryv1.AcknowledgeAlertResponse, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	if !p.CanAcknowledge() {
		return nil, Errorf(codes.PermissionDenied, ReasonForbidden, "seuls les soignants peuvent acquitter une alerte")
	}
	// A person acknowledges under their own account; only a service account acts on behalf of a named user.
	if !p.IsService() && req.GetAcknowledgedBy() != p.Username {
		return nil, Errorf(codes.PermissionDenied, ReasonForbidden, "acknowledged_by doit être le compte de l’appelant")
	}
	alert, err := a.svc.Acknowledge(ctx, req.GetAlertId(), req.GetAcknowledgedBy(), req.GetNote())
	if err != nil {
		return nil, AppError(err)
	}
	return &telemetryv1.AcknowledgeAlertResponse{Alert: protomap.AlertToProto(alert)}, nil
}

type pageToken struct {
	RaisedAt time.Time `json:"t"`
	ID       string    `json:"i"`
}

func encodePageToken(c app.AlertCursor) string {
	if c.IsZero() {
		return ""
	}
	raw, _ := json.Marshal(pageToken{RaisedAt: c.RaisedAt, ID: c.ID})
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodePageToken(s string) (app.AlertCursor, error) {
	if s == "" {
		return app.AlertCursor{}, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	var t pageToken
	if err == nil {
		err = json.Unmarshal(raw, &t)
	}
	if err != nil || t.ID == "" {
		return app.AlertCursor{}, Errorf(codes.InvalidArgument, ReasonInvalidPageToken, "page_token invalide")
	}
	return app.AlertCursor{RaisedAt: t.RaisedAt, ID: t.ID}, nil
}

// ListAlerts returns a page of alerts, most recent first.
func (a *Alerts) ListAlerts(ctx context.Context, req *telemetryv1.ListAlertsRequest) (*telemetryv1.ListAlertsResponse, error) {
	p, err := principal(ctx)
	if err != nil {
		return nil, err
	}
	patient, err := patientScope(p, req.PatientId)
	if err != nil {
		return nil, err
	}
	after, err := decodePageToken(req.GetPageToken())
	if err != nil {
		return nil, err
	}
	q := app.AlertQuery{PatientID: patient, Limit: int(req.GetPageSize()), After: after}
	for _, s := range req.GetStatuses() {
		q.Statuses = append(q.Statuses, domain.AlertStatus(s))
	}
	alerts, next, err := a.svc.List(ctx, q)
	if err != nil {
		return nil, AppError(err)
	}
	resp := &telemetryv1.ListAlertsResponse{NextPageToken: encodePageToken(next)}
	for _, al := range alerts {
		resp.Alerts = append(resp.Alerts, protomap.AlertToProto(al))
	}
	return resp, nil
}
