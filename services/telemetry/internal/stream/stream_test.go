package stream_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/auth/authtest"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
	"github.com/nabd/platform/services/telemetry/internal/store"
	"github.com/nabd/platform/services/telemetry/internal/stream"
)

const (
	patient1 = "0190a000-0000-7000-8000-000000000001"
	device1  = "NBD-DEV-0001"
	patient2 = "0190a000-0000-7000-8000-000000000002"
	device2  = "NBD-DEV-0002"
)

type env struct {
	t        *testing.T
	store    *store.Memory
	issuer   *authtest.TestIssuer
	conn     *grpc.ClientConn
	shutdown chan struct{}
	seq      uint64
	at       time.Time
}

func newEnv(t *testing.T) *env {
	t.Helper()
	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	newID := func() string { return uuid.Must(uuid.NewV7()).String() }
	st := store.NewMemory()
	events := kafka.Events{NewID: newID}
	ing := app.NewIngestor(app.DefaultIngestConfig(), app.IngestorDeps{
		Store: st, Events: events, Clock: time.Now, NewID: newID, Log: log,
		Profiles: []domain.PatientProfile{
			{PatientID: patient1, DeviceID: device1, Spo2Scale: domain.Spo2Scale1},
			{PatientID: patient2, DeviceID: device2, Spo2Scale: domain.Spo2Scale2},
		},
	})
	issuer := authtest.New(t)
	shutdown := make(chan struct{})
	srv, err := stream.NewServer(stream.ServerDeps{
		Ingestor: ing, Alerts: app.NewAlertService(st, events, time.Now, log, ing.Alerts, nil),
		Monitoring: app.NewMonitoringService(st, ing, time.Now), Verifier: issuer.Verifier(),
		DeviceClients: []string{"svc-simulator"}, Log: log, Shutdown: shutdown,
	})
	if err != nil {
		t.Fatal(err)
	}
	lis := bufconn.Listen(1 << 20)
	go func() { _ = srv.GRPC.Serve(lis) }()
	conn, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = conn.Close()
		srv.GRPC.Stop()
	})
	// The device clock starts a few minutes ago: ticks stay in the past and fresh for the live NEWS2.
	return &env{t: t, store: st, issuer: issuer, conn: conn, shutdown: shutdown, seq: 5000, at: time.Now().Add(-5 * time.Minute)}
}

func withToken(ctx context.Context, token string) context.Context {
	return metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+token)
}

var allTypes = []telemetryv1.VitalType{
	telemetryv1.VitalType_VITAL_TYPE_HEART_RATE, telemetryv1.VitalType_VITAL_TYPE_RESPIRATORY_RATE,
	telemetryv1.VitalType_VITAL_TYPE_SPO2, telemetryv1.VitalType_VITAL_TYPE_SYSTOLIC_BP,
	telemetryv1.VitalType_VITAL_TYPE_DIASTOLIC_BP, telemetryv1.VitalType_VITAL_TYPE_TEMPERATURE,
}

func hello(device, patient string, interval uint32) *telemetryv1.DeviceMessage {
	return &telemetryv1.DeviceMessage{Payload: &telemetryv1.DeviceMessage_Hello{Hello: &telemetryv1.DeviceHello{
		DeviceId: device, PatientId: patient, FirmwareVersion: "1.4.2", Capabilities: allTypes, SamplingIntervalMs: interval}}}
}

func consciousness(device, patient string, at time.Time) *telemetryv1.DeviceMessage {
	return &telemetryv1.DeviceMessage{Payload: &telemetryv1.DeviceMessage_Consciousness{Consciousness: &telemetryv1.ConsciousnessReport{
		DeviceId: device, PatientId: patient, EffectiveAt: timestamppb.New(at), Level: telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_ALERT}}}
}

// tick returns the six samples of one device tick.
func (e *env) tick(device, patient string, hr, rr, spo2, sbp float64) []*telemetryv1.DeviceMessage {
	e.at = e.at.Add(5 * time.Second)
	values := map[telemetryv1.VitalType]float64{
		telemetryv1.VitalType_VITAL_TYPE_HEART_RATE: hr, telemetryv1.VitalType_VITAL_TYPE_RESPIRATORY_RATE: rr,
		telemetryv1.VitalType_VITAL_TYPE_SPO2: spo2, telemetryv1.VitalType_VITAL_TYPE_SYSTOLIC_BP: sbp,
		telemetryv1.VitalType_VITAL_TYPE_DIASTOLIC_BP: 80, telemetryv1.VitalType_VITAL_TYPE_TEMPERATURE: 36.8,
	}
	var msgs []*telemetryv1.DeviceMessage
	for _, vt := range allTypes {
		e.seq++
		dt := domain.VitalType(vt)
		msgs = append(msgs, &telemetryv1.DeviceMessage{Payload: &telemetryv1.DeviceMessage_Vital{Vital: &telemetryv1.VitalSample{
			PatientId: patient, DeviceId: device, EffectiveAt: timestamppb.New(e.at), Type: vt, LoincCode: dt.LOINC(),
			Value: values[vt], Unit: dt.Unit(), Sequence: e.seq}}})
	}
	return msgs
}

// device is a test client of DeviceGateway.Connect that records every server message.
type device struct {
	t      *testing.T
	stream telemetryv1.DeviceGateway_ConnectClient
	cancel context.CancelFunc
	mu     sync.Mutex
	got    []*telemetryv1.ServerMessage
	done   chan error
}

func (e *env) connect(token string, first ...*telemetryv1.DeviceMessage) *device {
	e.t.Helper()
	ctx, cancel := context.WithCancel(withToken(context.Background(), token))
	s, err := telemetryv1.NewDeviceGatewayClient(e.conn).Connect(ctx)
	if err != nil {
		e.t.Fatal(err)
	}
	d := &device{t: e.t, stream: s, cancel: cancel, done: make(chan error, 1)}
	go func() {
		for {
			m, err := s.Recv()
			if err != nil {
				d.done <- err
				return
			}
			d.mu.Lock()
			d.got = append(d.got, m)
			d.mu.Unlock()
		}
	}()
	d.send(first...)
	return d
}

func (d *device) send(msgs ...*telemetryv1.DeviceMessage) {
	d.t.Helper()
	for _, m := range msgs {
		if err := d.stream.Send(m); err != nil {
			d.t.Fatalf("send: %v", err)
		}
	}
}

// end waits for the server to close the stream and returns its status.
func (d *device) end() error {
	select {
	case err := <-d.done:
		return err
	case <-time.After(5 * time.Second):
		d.t.Fatal("stream not closed by the server")
		return nil
	}
}

func (d *device) lastAck() uint64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	var seq uint64
	for _, m := range d.got {
		if a := m.GetAck(); a != nil {
			seq = a.GetSequence()
		}
	}
	return seq
}

func (d *device) commands() []*telemetryv1.DeviceCommand {
	d.mu.Lock()
	defer d.mu.Unlock()
	var out []*telemetryv1.DeviceCommand
	for _, m := range d.got {
		if c := m.GetCommand(); c != nil {
			out = append(out, c)
		}
	}
	return out
}

func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timeout waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func reason(err error) string {
	st, _ := status.FromError(err)
	for _, d := range st.Details() {
		if info, ok := d.(*errdetails.ErrorInfo); ok {
			return info.GetReason()
		}
	}
	return ""
}

func TestDisconnectAndReconnectResumeWithoutPanicOrDuplicateAlert(t *testing.T) {
	e := newEnv(t)
	doctor := withToken(context.Background(), e.issuer.Staff(t, "dr.belhadj", "medecin"))
	subCtx, stopSub := context.WithCancel(doctor)
	defer stopSub()
	sub, err := telemetryv1.NewAlertServiceClient(e.conn).SubscribeAlerts(subCtx, &telemetryv1.AlertFilter{})
	if err != nil {
		t.Fatal(err)
	}
	received := make(chan *telemetryv1.Alert, 10)
	go func() {
		for {
			a, err := sub.Recv()
			if err != nil {
				return
			}
			received <- a
		}
	}()
	time.Sleep(50 * time.Millisecond) // let the subscription register

	token := e.issuer.Device(t)
	t1, t2 := e.tick(device1, patient1, 74, 16, 85, 132), e.tick(device1, patient1, 74, 16, 85, 132)
	t3 := e.tick(device1, patient1, 74, 16, 85, 132)

	d1 := e.connect(token, hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	d1.send(append(t1, t2...)...)
	d1.send(t3[:2]...) // the connection drops in the middle of the third tick
	eventually(t, "acknowledgement of the first two ticks", func() bool { return d1.lastAck() >= t2[5].GetVital().GetSequence() })
	d1.cancel()
	_ = d1.end()

	// Reconnection: the device re-sends everything after its last acknowledgement, then the rest of the tick.
	d2 := e.connect(token, hello(device1, patient1, 5000))
	d2.send(t1...) // duplicates (already acknowledged): must be harmless
	eventually(t, "acknowledgement of the duplicates", func() bool { return d2.lastAck() >= t1[5].GetVital().GetSequence() })
	if n := len(e.store.Alerts()); n != 0 {
		t.Fatalf("re-sent samples were counted again: %d alert(s) before the third distinct tick", n)
	}
	d2.send(t3...)
	eventually(t, "alert after the third distinct tick", func() bool { return len(e.store.Alerts()) == 1 })
	d2.cancel()
	_ = d2.end()

	d3 := e.connect(token, hello(device1, patient1, 5000))
	d3.send(append(append(t1, t2...), t3...)...) // a device replaying its whole buffer
	d3.send(e.tick(device1, patient1, 74, 16, 85, 132)...)
	eventually(t, "acknowledgement on the third session", func() bool { return d3.lastAck() > 0 })
	time.Sleep(100 * time.Millisecond)

	alerts := e.store.Alerts()
	if len(alerts) != 1 || alerts[0].Type != domain.AlertHypoxemia {
		t.Fatalf("want exactly one HYPOXEMIA alert, got %+v", alerts)
	}
	select {
	case a := <-received:
		if a.GetType() != telemetryv1.AlertType_ALERT_TYPE_HYPOXEMIA || a.GetPatientId() != patient1 {
			t.Errorf("subscriber received %v", a)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("subscriber did not receive the alert")
	}
	select {
	case a := <-received:
		t.Fatalf("subscriber received a duplicate alert %v", a)
	case <-time.After(200 * time.Millisecond):
	}

	// The server is still healthy after the abrupt disconnections.
	resp, err := healthpb.NewHealthClient(e.conn).Check(context.Background(), &healthpb.HealthCheckRequest{})
	if err != nil || resp.GetStatus() != healthpb.HealthCheckResponse_SERVING {
		t.Fatalf("health after reconnections: %v %v", resp, err)
	}
}

func TestManyAbruptDisconnectionsNeverCrashTheServer(t *testing.T) {
	e := newEnv(t)
	token := e.issuer.Device(t)
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := context.WithCancel(withToken(context.Background(), token))
			s, err := telemetryv1.NewDeviceGatewayClient(e.conn).Connect(ctx)
			if err != nil {
				cancel()
				return
			}
			_ = s.Send(hello(device1, patient1, 5000))
			at := time.Now().Add(-time.Hour).Add(time.Duration(i) * time.Second)
			_ = s.Send(&telemetryv1.DeviceMessage{Payload: &telemetryv1.DeviceMessage_Vital{Vital: &telemetryv1.VitalSample{
				PatientId: patient1, DeviceId: device1, EffectiveAt: timestamppb.New(at), Type: telemetryv1.VitalType_VITAL_TYPE_HEART_RATE,
				LoincCode: "8867-4", Value: 80, Unit: "/min", Sequence: uint64(100 + i)}}})
			if i%2 == 0 {
				_ = s.CloseSend()
			}
			cancel()
		}()
	}
	wg.Wait()
	resp, err := healthpb.NewHealthClient(e.conn).Check(context.Background(), &healthpb.HealthCheckRequest{})
	if err != nil || resp.GetStatus() != healthpb.HealthCheckResponse_SERVING {
		t.Fatalf("server unhealthy after concurrent disconnections: %v %v", resp, err)
	}
}

func TestIncreaseSamplingRateIsSentWhenRiskReachesMedium(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	for range 3 {
		d.send(e.tick(device1, patient1, 125, 22, 95, 124)...) // seed « tachycardie »: NEWS2 5, MEDIUM
	}
	var inc *telemetryv1.IncreaseSamplingRate
	var cmd *telemetryv1.DeviceCommand
	eventually(t, "IncreaseSamplingRate", func() bool {
		for _, c := range d.commands() {
			if c.GetIncreaseSamplingRate() != nil {
				cmd, inc = c, c.GetIncreaseSamplingRate()
				return true
			}
		}
		return false
	})
	if inc.GetSamplingIntervalMs() != 2000 || inc.GetDuration().AsDuration() <= 0 || cmd.GetTriggerRisk() != telemetryv1.RiskLevel_RISK_LEVEL_MEDIUM {
		t.Errorf("command = %v", cmd)
	}
	if _, err := uuid.Parse(cmd.GetCommandId()); err != nil || !strings.Contains(cmd.GetReason(), "NEWS2 = 5") {
		t.Errorf("command id / reason: %q %q", cmd.GetCommandId(), cmd.GetReason())
	}
	alerts := e.store.Alerts()
	if len(alerts) != 1 || alerts[0].Type != domain.AlertTachycardia || alerts[0].Risk != domain.RiskMedium {
		t.Errorf("alerts = %+v", alerts)
	}
}

func TestSecondConnectionSupersedesTheFirst(t *testing.T) {
	e := newEnv(t)
	token := e.issuer.Device(t)
	d1 := e.connect(token, hello(device1, patient1, 5000))
	d1.send(e.tick(device1, patient1, 74, 16, 97, 132)...)
	eventually(t, "first ack", func() bool { return d1.lastAck() > 0 })
	e.connect(token, hello(device1, patient1, 5000))
	err := d1.end()
	if status.Code(err) != codes.Aborted || reason(err) != stream.ReasonSessionSuperseded {
		t.Fatalf("first session ended with %v", err)
	}
}

// Clients such as tonic wait for the response headers before streaming: the server must send them as soon as the
// session is open, even when it has no message to send yet.
func TestHeadersAreSentAsSoonAsTheSessionIsOpen(t *testing.T) {
	e := newEnv(t)
	token := e.issuer.Device(t)
	d1 := e.connect(token, hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	d1.send(e.tick(device1, patient1, 74, 16, 97, 132)...)
	eventually(t, "first session acknowledged", func() bool { return d1.lastAck() > 0 })
	d1.cancel()
	_ = d1.end()

	d2 := e.connect(token, hello(device1, patient1, 5000)) // consciousness known, no boost: nothing to send
	got := make(chan error, 1)
	go func() { _, err := d2.stream.Header(); got <- err }()
	select {
	case err := <-got:
		if err != nil {
			t.Fatalf("headers: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("response headers not sent at session open")
	}
}

func TestFirstMessageMustBeHello(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), e.tick(device1, patient1, 74, 16, 97, 132)[0])
	err := d.end()
	if status.Code(err) != codes.FailedPrecondition || reason(err) != stream.ReasonHelloRequired {
		t.Fatalf("got %v", err)
	}
}

func TestInvalidSampleIsRejectedWithBadRequestDetails(t *testing.T) {
	e := newEnv(t)
	msg := e.tick(device1, patient1, 74, 16, 97, 132)[0]
	msg.GetVital().LoincCode = "9279-1" // respiratory-rate code on a heart-rate sample
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000), msg)
	err := d.end()
	if status.Code(err) != codes.InvalidArgument || reason(err) != stream.ReasonValidation {
		t.Fatalf("got %v", err)
	}
	st, _ := status.FromError(err)
	found := false
	for _, det := range st.Details() {
		if br, ok := det.(*errdetails.BadRequest); ok && len(br.GetFieldViolations()) > 0 {
			found = true
		}
	}
	if !found {
		t.Error("missing BadRequest detail")
	}
}

func TestDeviceAuthentication(t *testing.T) {
	e := newEnv(t)
	cases := []struct {
		name   string
		token  string
		hello  *telemetryv1.DeviceMessage
		code   codes.Code
		reason string
	}{
		{"no token", "", hello(device1, patient1, 5000), codes.Unauthenticated, stream.ReasonUnauthenticated},
		{"doctor token", e.issuer.Staff(t, "dr.belhadj", "medecin"), hello(device1, patient1, 5000), codes.PermissionDenied, stream.ReasonForbidden},
		{"other service account", e.issuer.Sign(t, authtest.Claims{ClientID: "svc-ai", Roles: []string{"service"}}), hello(device1, patient1, 5000), codes.PermissionDenied, stream.ReasonForbidden},
		{"device of another patient", e.issuer.Device(t), hello(device1, patient2, 5000), codes.PermissionDenied, stream.ReasonDeviceNotPaired},
		{"unknown device", e.issuer.Device(t), hello("NBD-DEV-0999", patient1, 5000), codes.PermissionDenied, stream.ReasonDeviceUnknown},
	}
	for _, c := range cases {
		d := e.connect(c.token, c.hello)
		err := d.end()
		if status.Code(err) != c.code || reason(err) != c.reason {
			t.Errorf("%s: got %v (reason %q)", c.name, err, reason(err))
		}
	}
}

func TestPatientsOnlyReadTheirOwnData(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	for range 3 {
		d.send(e.tick(device1, patient1, 74, 16, 85, 132)...)
	}
	eventually(t, "alert", func() bool { return len(e.store.Alerts()) == 1 })

	ahmed := withToken(context.Background(), e.issuer.Patient(t, "ahmed.bensalah", patient1))
	fatma := withToken(context.Background(), e.issuer.Patient(t, "fatma.trabelsi", patient2))
	mon := telemetryv1.NewMonitoringServiceClient(e.conn)
	alerts := telemetryv1.NewAlertServiceClient(e.conn)
	window := &telemetryv1.GetVitalsWindowRequest{PatientId: patient1, Window: durationpb.New(24 * time.Hour)}

	resp, err := mon.GetVitalsWindow(ahmed, window)
	if err != nil || len(resp.GetAggregates()) != 6 || resp.GetNews2() == nil {
		t.Fatalf("own window: %v %v", resp, err)
	}
	if _, err := mon.GetVitalsWindow(fatma, window); status.Code(err) != codes.PermissionDenied {
		t.Errorf("another patient's window: got %v", err)
	}
	own, err := alerts.ListAlerts(fatma, &telemetryv1.ListAlertsRequest{})
	if err != nil || len(own.GetAlerts()) != 0 {
		t.Errorf("a patient listing without filter sees only their own alerts: %v %v", own, err)
	}
	p1 := patient1
	if _, err := alerts.ListAlerts(fatma, &telemetryv1.ListAlertsRequest{PatientId: &p1}); status.Code(err) != codes.PermissionDenied {
		t.Errorf("another patient's alerts: got %v", err)
	}
	mine, err := alerts.ListAlerts(ahmed, &telemetryv1.ListAlertsRequest{})
	if err != nil || len(mine.GetAlerts()) != 1 {
		t.Errorf("own alerts: %v %v", mine, err)
	}
}

// Review fix 2: a patient token lacking the patient_id claim gets PERMISSION_DENIED everywhere (fail closed).
func TestPatientTokenWithoutPatientIDIsDenied(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	for range 3 {
		d.send(e.tick(device1, patient1, 74, 16, 85, 132)...)
	}
	eventually(t, "alert", func() bool { return len(e.store.Alerts()) == 1 })

	orphan := withToken(context.Background(), e.issuer.Sign(t, authtest.Claims{Username: "ghost", ClientID: "nabd-web", Roles: []string{"patient"}}))
	mon := telemetryv1.NewMonitoringServiceClient(e.conn)
	alerts := telemetryv1.NewAlertServiceClient(e.conn)

	if resp, err := alerts.ListAlerts(orphan, &telemetryv1.ListAlertsRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Errorf("ListAlerts: got %d alerts, err %v; want PERMISSION_DENIED", len(resp.GetAlerts()), err)
	}
	if _, err := mon.GetVitalsWindow(orphan, &telemetryv1.GetVitalsWindowRequest{PatientId: patient1, Window: durationpb.New(time.Hour)}); status.Code(err) != codes.PermissionDenied {
		t.Errorf("GetVitalsWindow: got %v", err)
	}
	for name, open := range map[string]func(context.Context) (interface{ RecvMsg(any) error }, error){
		"SubscribeAlerts": func(ctx context.Context) (interface{ RecvMsg(any) error }, error) {
			return alerts.SubscribeAlerts(ctx, &telemetryv1.AlertFilter{})
		},
		"WatchVitals": func(ctx context.Context) (interface{ RecvMsg(any) error }, error) {
			return mon.WatchVitals(ctx, &telemetryv1.WatchVitalsRequest{PatientId: patient1})
		},
	} {
		ctx, cancel := context.WithTimeout(orphan, 2*time.Second)
		s, err := open(ctx)
		if err == nil {
			err = s.RecvMsg(new(telemetryv1.Alert))
			if name == "WatchVitals" {
				err = s.RecvMsg(new(telemetryv1.VitalSample))
			}
		}
		cancel()
		if status.Code(err) != codes.PermissionDenied {
			t.Errorf("%s: got %v, want PERMISSION_DENIED", name, err)
		}
	}
}

func TestAcknowledgeAlert(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000), consciousness(device1, patient1, e.at))
	for range 3 {
		d.send(e.tick(device1, patient1, 74, 16, 85, 132)...)
	}
	eventually(t, "alert", func() bool { return len(e.store.Alerts()) == 1 })
	id := e.store.Alerts()[0].ID
	client := telemetryv1.NewAlertServiceClient(e.conn)
	doctor := withToken(context.Background(), e.issuer.Staff(t, "dr.belhadj", "medecin"))

	if _, err := client.AcknowledgeAlert(doctor, &telemetryv1.AcknowledgeAlertRequest{AlertId: id, AcknowledgedBy: "inf.ayari"}); status.Code(err) != codes.PermissionDenied {
		t.Errorf("acknowledging under another name: got %v", err)
	}
	patient := withToken(context.Background(), e.issuer.Patient(t, "ahmed.bensalah", patient1))
	if _, err := client.AcknowledgeAlert(patient, &telemetryv1.AcknowledgeAlertRequest{AlertId: id, AcknowledgedBy: "ahmed.bensalah"}); status.Code(err) != codes.PermissionDenied {
		t.Errorf("patient acknowledging: got %v", err)
	}
	resp, err := client.AcknowledgeAlert(doctor, &telemetryv1.AcknowledgeAlertRequest{AlertId: id, AcknowledgedBy: "dr.belhadj", Note: "Pris en charge"})
	if err != nil || resp.GetAlert().GetStatus() != telemetryv1.AlertStatus_ALERT_STATUS_ACKNOWLEDGED || resp.GetAlert().GetAcknowledgedBy() != "dr.belhadj" {
		t.Fatalf("ack: %v %v", resp, err)
	}
	again, err := client.AcknowledgeAlert(doctor, &telemetryv1.AcknowledgeAlertRequest{AlertId: id, AcknowledgedBy: "dr.belhadj"})
	if err != nil || !again.GetAlert().GetAcknowledgedAt().AsTime().Equal(resp.GetAlert().GetAcknowledgedAt().AsTime()) {
		t.Errorf("idempotent ack: %v %v", again, err)
	}
	if _, err := client.AcknowledgeAlert(doctor, &telemetryv1.AcknowledgeAlertRequest{AlertId: uuid.NewString(), AcknowledgedBy: "dr.belhadj"}); status.Code(err) != codes.NotFound {
		t.Errorf("unknown alert: got %v", err)
	}
	if _, err := client.AcknowledgeAlert(doctor, &telemetryv1.AcknowledgeAlertRequest{AlertId: "not-a-uuid", AcknowledgedBy: "dr.belhadj"}); status.Code(err) != codes.InvalidArgument {
		t.Errorf("invalid id: got %v", err)
	}
}

func TestWatchVitalsStreamsLiveSamples(t *testing.T) {
	e := newEnv(t)
	ctx, cancel := context.WithCancel(withToken(context.Background(), e.issuer.Staff(t, "inf.ayari", "infirmier")))
	defer cancel()
	w, err := telemetryv1.NewMonitoringServiceClient(e.conn).WatchVitals(ctx, &telemetryv1.WatchVitalsRequest{
		PatientId: patient1, Types: []telemetryv1.VitalType{telemetryv1.VitalType_VITAL_TYPE_SPO2}})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000))
	d.send(e.tick(device1, patient1, 74, 16, 97, 132)...)
	got, err := w.Recv()
	if err != nil || got.GetType() != telemetryv1.VitalType_VITAL_TYPE_SPO2 || got.GetValue() != 97 {
		t.Fatalf("watch: %v %v", got, err)
	}
}

func TestShutdownEndsDeviceSessionsWithUnavailable(t *testing.T) {
	e := newEnv(t)
	d := e.connect(e.issuer.Device(t), hello(device1, patient1, 5000))
	d.send(e.tick(device1, patient1, 74, 16, 97, 132)...)
	eventually(t, "ack", func() bool { return d.lastAck() > 0 })
	close(e.shutdown)
	if err := d.end(); status.Code(err) != codes.Unavailable {
		t.Fatalf("got %v", err)
	}
}

func TestHealthAndReflectionNeedNoToken(t *testing.T) {
	e := newEnv(t)
	resp, err := healthpb.NewHealthClient(e.conn).Check(context.Background(),
		&healthpb.HealthCheckRequest{Service: "nabd.telemetry.v1.DeviceGateway"})
	if err != nil || resp.GetStatus() != healthpb.HealthCheckResponse_SERVING {
		t.Fatalf("health: %v %v", resp, err)
	}
	_, err = telemetryv1.NewAlertServiceClient(e.conn).ListAlerts(context.Background(), &telemetryv1.ListAlertsRequest{})
	if status.Code(err) != codes.Unauthenticated {
		t.Errorf("ListAlerts without token: got %v", err)
	}
	if errors.Is(err, io.EOF) {
		t.Error("unexpected EOF")
	}
}
