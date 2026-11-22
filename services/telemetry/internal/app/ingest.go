package app

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/fall"
	"github.com/nabd/platform/services/telemetry/internal/news2"
	"github.com/nabd/platform/services/telemetry/internal/rules"
)

// IngestConfig configures the ingestion use case.
type IngestConfig struct {
	Rules rules.Config
	Fall  fall.Config
	// Sampling period commanded when the confirmed risk reaches MEDIUM / HIGH, and how long it applies.
	BoostIntervalMedium uint32
	BoostIntervalHigh   uint32
	BoostDuration       time.Duration
	// TickIdleFlush completes a partial tick (Aggregator completion timeout).
	TickIdleFlush time.Duration
	// Consciousness checks: answer timeout and minimum delay between two requests.
	ConsciousnessTimeout time.Duration
	ConsciousnessRecheck time.Duration
	// RehydrateWindow: unresolved alerts younger than this re-open the episode after a restart.
	RehydrateWindow time.Duration
	// FallObservation: after a fall, the faster sampling is kept this long, then restored if no vital episode.
	FallObservation time.Duration
}

// DefaultIngestConfig returns the defaults (seed rules, plan §1).
func DefaultIngestConfig() IngestConfig {
	return IngestConfig{
		Rules:                rules.DefaultConfig(),
		Fall:                 fall.DefaultConfig(),
		BoostIntervalMedium:  2000,
		BoostIntervalHigh:    1000,
		BoostDuration:        30 * time.Minute,
		TickIdleFlush:        2 * time.Second,
		ConsciousnessTimeout: time.Minute,
		ConsciousnessRecheck: 5 * time.Minute,
		RehydrateWindow:      6 * time.Hour,
		FallObservation:      15 * time.Minute,
	}
}

// Metrics is the business-metrics port (OpenTelemetry adapter in production, no-op in tests).
type Metrics interface {
	VitalReceived(t domain.VitalType)
	DuplicateDropped()
	AlertRaised(a domain.Alert)
	News2Scored(total int)
	SessionOpened()
	SessionClosed()
	CommandSent(kind CommandKind)
}

// NopMetrics discards every metric.
type NopMetrics struct{}

func (NopMetrics) VitalReceived(domain.VitalType) {}
func (NopMetrics) DuplicateDropped()              {}
func (NopMetrics) AlertRaised(domain.Alert)       {}
func (NopMetrics) News2Scored(int)                {}
func (NopMetrics) SessionOpened()                 {}
func (NopMetrics) SessionClosed()                 {}
func (NopMetrics) CommandSent(CommandKind)        {}

// CommandKind is the kind of a server → device command.
type CommandKind int

const (
	CommandIncreaseSamplingRate CommandKind = iota + 1
	CommandRestoreSamplingRate
	CommandRequestConsciousnessCheck
)

func (k CommandKind) String() string {
	switch k {
	case CommandIncreaseSamplingRate:
		return "increase_sampling_rate"
	case CommandRestoreSamplingRate:
		return "restore_sampling_rate"
	case CommandRequestConsciousnessCheck:
		return "request_consciousness_check"
	default:
		return "unknown"
	}
}

// Command is a server → device command (nabd.telemetry.v1.DeviceCommand).
type Command struct {
	ID          string
	IssuedAt    time.Time
	TriggerRisk domain.RiskLevel
	Reason      string // French
	Kind        CommandKind
	IntervalMs  uint32        // IncreaseSamplingRate
	Duration    time.Duration // IncreaseSamplingRate
	Timeout     time.Duration // RequestConsciousnessCheck
}

// Outbound is a server → device message: a cumulative acknowledgement or a command.
type Outbound struct {
	Ack     *Ack
	Command *Command
}

// Ack acknowledges every measurement up to Sequence (persisted or processed).
type Ack struct {
	Sequence   uint64
	ReceivedAt time.Time
}

// Hello opens a device session (nabd.telemetry.v1.DeviceHello).
type Hello struct {
	DeviceID           string
	PatientID          string
	FirmwareVersion    string
	Capabilities       []domain.VitalType
	SamplingIntervalMs uint32
}

// LiveState is the live view of a patient used by GetVitalsWindow.
type LiveState struct {
	News2         *domain.News2Score
	Consciousness domain.Consciousness
}

// Ingestor is the ingestion use case: it owns one monitor per patient (rule engine, fall detector, sequence
// high-water marks, sampling boost). Monitors live outside the gRPC streams, so a device that disconnects and
// reconnects resumes exactly where it was.
type Ingestor struct {
	cfg      IngestConfig
	store    Store
	events   EventFactory
	clock    Clock
	newID    IDGenerator
	log      *slog.Logger
	metrics  Metrics
	devices  map[string]domain.PatientProfile // device id → profile (seed pairing)
	batcher  *Batcher
	notify   func() // wakes the outbox relay
	mu       sync.Mutex
	monitors map[string]*monitor // patient id → monitor

	// Vitals and Alerts are Publish-Subscribe Channels feeding WatchVitals and SubscribeAlerts.
	Vitals *Broker[domain.VitalSample]
	Alerts *Broker[domain.Alert]
}

// IngestorDeps groups the collaborators of the Ingestor.
type IngestorDeps struct {
	Store    Store
	Events   EventFactory
	Clock    Clock
	NewID    IDGenerator
	Log      *slog.Logger
	Metrics  Metrics
	Profiles []domain.PatientProfile
	Batcher  *Batcher // optional
	Notify   func()   // optional: outbox relay wake-up
}

// NewIngestor wires the ingestion use case.
func NewIngestor(cfg IngestConfig, deps IngestorDeps) *Ingestor {
	devices := make(map[string]domain.PatientProfile, len(deps.Profiles))
	for _, p := range deps.Profiles {
		devices[p.DeviceID] = p
	}
	if deps.Metrics == nil {
		deps.Metrics = NopMetrics{}
	}
	if deps.Notify == nil {
		deps.Notify = func() {}
	}
	return &Ingestor{
		cfg: cfg, store: deps.Store, events: deps.Events, clock: deps.Clock, newID: deps.NewID, log: deps.Log,
		metrics: deps.Metrics, devices: devices, batcher: deps.Batcher, notify: deps.Notify,
		monitors: make(map[string]*monitor),
		Vitals:   NewBroker[domain.VitalSample](DropOnFull, 256),
		Alerts:   NewBroker[domain.Alert](CloseOnFull, 64),
	}
}

// monitor is the per-patient state shared by the successive sessions of its device.
type monitor struct {
	mu         sync.Mutex
	profile    domain.PatientProfile
	engine     *rules.Engine
	fall       *fall.Detector
	session    *Session
	rehydrated bool

	vitalHWM  uint64 // highest persisted vital sequence (Idempotent Receiver)
	motionHWM uint64 // highest processed motion sequence

	boostRisk     domain.RiskLevel // risk of the last IncreaseSamplingRate
	boostInterval uint32
	boostUntil    time.Time

	consciousnessRequestedAt time.Time
	reassess                 bool           // a consciousness reassessment is due (risk escalation)
	fallObservedUntil        time.Time      // end of the post-fall observation (zero when none)
	unsaved                  []domain.Alert // alerts whose persistence failed, retried on the next tick
}

func (i *Ingestor) monitorFor(profile domain.PatientProfile) *monitor {
	i.mu.Lock()
	defer i.mu.Unlock()
	m, ok := i.monitors[profile.PatientID]
	if !ok {
		m = &monitor{
			profile: profile,
			engine:  rules.NewEngine(i.cfg.Rules, profile),
			fall:    fall.New(i.cfg.Fall),
		}
		i.monitors[profile.PatientID] = m
	}
	return m
}

// LiveState returns the current NEWS2 and consciousness of a patient (nil score when no data was received).
func (i *Ingestor) LiveState(patientID string) LiveState {
	i.mu.Lock()
	m, ok := i.monitors[patientID]
	i.mu.Unlock()
	if !ok {
		return LiveState{}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	now := i.clock()
	score := m.engine.News2(now)
	state := LiveState{Consciousness: m.engine.LastConsciousness()}
	if len(score.Components) > 0 {
		state.News2 = &score
	}
	return state
}

// OpenSession validates the DeviceHello (pairing), supersedes a previous session of the same device and returns
// the commands the device needs right away.
func (i *Ingestor) OpenSession(ctx context.Context, hello Hello) (*Session, []Outbound, error) {
	profile, ok := i.devices[hello.DeviceID]
	if !ok {
		return nil, nil, fmt.Errorf("%w: %s", ErrUnknownDevice, hello.DeviceID)
	}
	if profile.PatientID != hello.PatientID {
		return nil, nil, fmt.Errorf("%w: %s", ErrDeviceNotPaired, hello.DeviceID)
	}
	m := i.monitorFor(profile)
	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.rehydrated {
		i.rehydrate(ctx, m)
	}
	caps := make(map[domain.VitalType]bool, len(hello.Capabilities))
	for _, c := range hello.Capabilities {
		caps[c] = true
	}
	s := &Session{
		ing: i, m: m, deviceID: hello.DeviceID, patientID: hello.PatientID, capabilities: caps,
		superseded: make(chan struct{}),
	}
	if m.session != nil {
		close(m.session.superseded)
		i.log.InfoContext(ctx, "device session superseded by a new connection", "device_id", hello.DeviceID)
	}
	m.session = s
	i.metrics.SessionOpened()

	now := i.clock()
	var out []Outbound
	// A device that rebooted or reconnected must keep the faster sampling period while the risk persists.
	if m.boostRisk >= domain.RiskMedium && now.Before(m.boostUntil) && hello.SamplingIntervalMs > m.boostInterval {
		out = append(out, s.command(Command{
			Kind: CommandIncreaseSamplingRate, TriggerRisk: m.boostRisk, IntervalMs: m.boostInterval,
			Duration: m.boostUntil.Sub(now), Reason: "Reconnexion : surveillance rapprochée maintenue",
		}))
	}
	out = append(out, s.consciousnessCheck(now)...)
	return s, out, nil
}

// rehydrate re-opens the episode of a patient whose alerts are still unresolved (after a restart), so that the
// same condition is not alerted twice. Must hold m.mu.
func (i *Ingestor) rehydrate(ctx context.Context, m *monitor) {
	open, err := i.store.OpenAlerts(ctx, m.profile.PatientID, i.clock().Add(-i.cfg.RehydrateWindow))
	if err != nil {
		i.log.WarnContext(ctx, "cannot load open alerts, episode state starts empty", "error", err.Error())
		return
	}
	risk := domain.RiskUnspecified
	for _, a := range open {
		if a.Type != domain.AlertFall {
			risk = domain.MaxRisk(risk, a.Risk)
		}
	}
	if risk != domain.RiskUnspecified {
		m.engine.RestoreEpisode(risk)
	}
	m.rehydrated = true
}

// Session is one DeviceGateway.Connect stream. Its methods are called by the stream's single goroutine; the
// shared monitor is locked for each call because a superseded session may still be finishing.
type Session struct {
	ing          *Ingestor
	m            *monitor
	deviceID     string
	patientID    string
	capabilities map[domain.VitalType]bool
	superseded   chan struct{}

	// Aggregator [EIP]: samples of the current tick, correlated by effective time.
	group         []domain.VitalSample
	groupAt       time.Time
	groupReceived time.Time

	maxSeen   uint64 // highest sequence received in this session
	lastAcked uint64
}

// Superseded is closed when a newer session of the same device replaced this one.
func (s *Session) Superseded() <-chan struct{} { return s.superseded }

// DeviceID returns the device of the session.
func (s *Session) DeviceID() string { return s.deviceID }

// PatientID returns the patient of the session.
func (s *Session) PatientID() string { return s.patientID }

func (s *Session) checkOwner(deviceID, patientID string) error {
	if deviceID != s.deviceID || (patientID != "" && patientID != s.patientID) {
		return ErrSessionMismatch
	}
	return nil
}

// HandleVital ingests one vital sample.
func (s *Session) HandleVital(ctx context.Context, v domain.VitalSample) ([]Outbound, error) {
	if err := s.checkOwner(v.DeviceID, v.PatientID); err != nil {
		return nil, err
	}
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	s.ing.metrics.VitalReceived(v.Type)
	if v.Sequence != 0 && (v.Sequence <= s.m.vitalHWM || s.inGroup(v.Sequence)) {
		s.ing.metrics.DuplicateDropped() // re-sent after a reconnection: acknowledged, never re-processed
		if v.Sequence <= s.m.vitalHWM {
			s.maxSeen = max(s.maxSeen, v.Sequence)
		}
		return s.ackIfAdvanced(), nil
	}
	var out []Outbound
	if len(s.group) > 0 && !v.EffectiveAt.Equal(s.groupAt) {
		flushed, err := s.flush(ctx)
		if err != nil {
			return nil, err
		}
		out = append(out, flushed...)
	}
	if len(s.group) == 0 {
		s.groupAt = v.EffectiveAt
		s.groupReceived = s.ing.clock()
	}
	s.group = append(s.group, v)
	s.maxSeen = max(s.maxSeen, v.Sequence)
	if s.groupComplete() {
		flushed, err := s.flush(ctx)
		if err != nil {
			return nil, err
		}
		out = append(out, flushed...)
	}
	return out, nil
}

// HandleMotion feeds the fall detector.
func (s *Session) HandleMotion(ctx context.Context, ms domain.MotionSample) ([]Outbound, error) {
	if err := s.checkOwner(ms.DeviceID, ms.PatientID); err != nil {
		return nil, err
	}
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	if ms.Sequence != 0 && ms.Sequence <= s.m.motionHWM {
		s.ing.metrics.DuplicateDropped()
		s.maxSeen = max(s.maxSeen, ms.Sequence)
		return nil, nil
	}
	s.m.motionHWM = max(s.m.motionHWM, ms.Sequence)
	s.maxSeen = max(s.maxSeen, ms.Sequence)
	ev := s.m.fall.Observe(ms.EffectiveAt, ms.Ax, ms.Ay, ms.Az)
	switch ev.Kind {
	case fall.EventImpact:
		s.ing.log.InfoContext(ctx, "impact detected, fall cancel window open", "device_id", s.deviceID, "impact_g", ev.ImpactG)
	case fall.EventCancelled:
		s.ing.log.InfoContext(ctx, "fall cancelled: movement after impact", "device_id", s.deviceID)
	case fall.EventConfirmed:
		return s.raiseFall(ctx, ms.EffectiveAt, ev), nil
	}
	return nil, nil
}

// HandleConsciousness records a ConsciousnessReport.
func (s *Session) HandleConsciousness(deviceID, patientID string, level domain.Consciousness, at time.Time) error {
	if err := s.checkOwner(deviceID, patientID); err != nil {
		return err
	}
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	s.m.engine.SetConsciousness(level, at)
	return nil
}

// HandleFallCancellation handles the patient's « je vais bien ».
func (s *Session) HandleFallCancellation(ctx context.Context, deviceID, patientID string, at time.Time) error {
	if err := s.checkOwner(deviceID, patientID); err != nil {
		return err
	}
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	if s.m.fall.Cancel(at) {
		s.ing.log.InfoContext(ctx, "fall cancelled by the patient", "device_id", s.deviceID)
	}
	return nil
}

// HandleHeartbeat acknowledges the device's progress.
func (s *Session) HandleHeartbeat(deviceID string) ([]Outbound, error) {
	if err := s.checkOwner(deviceID, ""); err != nil {
		return nil, err
	}
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	return s.ackIfAdvanced(), nil
}

// HandleCommandResult logs the device's report on a command.
func (s *Session) HandleCommandResult(ctx context.Context, commandID string, applied bool, detail string) {
	s.ing.log.InfoContext(ctx, "device command result", "device_id", s.deviceID, "command_id", commandID,
		"applied", applied, "detail", detail)
}

// Tick runs the periodic duties of the session: retry unsaved alerts, complete an idle tick, acknowledge.
func (s *Session) Tick(ctx context.Context) ([]Outbound, error) {
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	s.retryUnsaved(ctx)
	out := s.restoreAfterFall(s.ing.clock())
	if len(s.group) > 0 && s.ing.clock().Sub(s.groupReceived) >= s.ing.cfg.TickIdleFlush {
		flushed, err := s.flush(ctx)
		if err != nil {
			return nil, err
		}
		out = append(out, flushed...)
	}
	return append(out, s.ackIfAdvanced()...), nil
}

// Close ends the session: the pending tick is processed (not acknowledged, so the device re-sends it and the
// duplicate is dropped).
func (s *Session) Close(ctx context.Context) {
	s.m.mu.Lock()
	defer s.m.mu.Unlock()
	if len(s.group) > 0 {
		if _, err := s.flush(ctx); err != nil {
			s.ing.log.WarnContext(ctx, "pending tick lost at session close (device will re-send it)", "error", err.Error())
		}
	}
	if s.m.session == s {
		s.m.session = nil
	}
	s.ing.metrics.SessionClosed()
}

func (s *Session) inGroup(seq uint64) bool {
	for _, g := range s.group {
		if g.Sequence == seq {
			return true
		}
	}
	return false
}

func (s *Session) groupComplete() bool {
	if len(s.capabilities) == 0 {
		return false
	}
	seen := make(map[domain.VitalType]bool, len(s.group))
	for _, g := range s.group {
		seen[g.Type] = true
	}
	for c := range s.capabilities {
		if !seen[c] {
			return false
		}
	}
	return true
}

// ackable is the highest sequence below which everything was handled.
func (s *Session) ackable() uint64 {
	if len(s.group) == 0 {
		return s.maxSeen
	}
	lowest := s.group[0].Sequence
	for _, g := range s.group {
		lowest = min(lowest, g.Sequence)
	}
	if lowest == 0 {
		return s.lastAcked
	}
	return lowest - 1
}

func (s *Session) ackIfAdvanced() []Outbound {
	seq := s.ackable()
	if seq <= s.lastAcked {
		return nil
	}
	s.lastAcked = seq
	return []Outbound{{Ack: &Ack{Sequence: seq, ReceivedAt: s.ing.clock()}}}
}

// flush persists and evaluates the current tick. Must hold m.mu.
func (s *Session) flush(ctx context.Context) ([]Outbound, error) {
	samples := s.group
	if err := s.ing.store.SaveVitals(ctx, samples); err != nil {
		return nil, fmt.Errorf("persist vitals: %w", err)
	}
	s.group = nil
	for _, v := range samples {
		s.m.vitalHWM = max(s.m.vitalHWM, v.Sequence)
		s.ing.Vitals.Publish(v)
	}
	s.retryUnsaved(ctx)

	d := s.m.engine.Evaluate(rules.Snapshot{At: s.groupAt, Samples: samples})
	if d.News2.Complete {
		s.ing.metrics.News2Scored(d.News2.Total)
	}
	if s.ing.batcher != nil {
		s.ing.batcher.Add(s.patientID, s.deviceID, samples, d.News2)
	}

	now := s.ing.clock()
	var out []Outbound
	if d.Raise != nil {
		s.raise(ctx, domain.Alert{
			Type: d.Raise.Type, Risk: d.Raise.Risk, Message: d.Raise.Message, News2: news2Ptr(d.Raise.News2),
			Evidence: d.Raise.Evidence,
		})
	}
	if d.EpisodeClosed {
		if n, err := s.ing.store.ResolveAlerts(ctx, s.patientID, []domain.AlertType{domain.AlertFall}); err != nil {
			s.ing.log.WarnContext(ctx, "cannot resolve alerts after recovery", "error", err.Error())
		} else if n > 0 {
			s.ing.log.InfoContext(ctx, "patient recovered, alerts resolved", "device_id", s.deviceID, "resolved", n)
		}
		if s.m.boostRisk >= domain.RiskMedium {
			s.m.boostRisk = domain.RiskUnspecified
			out = append(out, s.command(Command{Kind: CommandRestoreSamplingRate,
				Reason: "Retour à la normale : période d’échantillonnage nominale"}))
		}
	}
	out = append(out, s.restoreAfterFall(now)...)
	out = append(out, s.boost(now, d.ConfirmedRisk, d.News2)...)
	out = append(out, s.consciousnessCheck(now)...)
	return append(out, s.ackIfAdvanced()...), nil
}

// boost commands a faster sampling period when the confirmed risk rises to MEDIUM or above. Must hold m.mu.
func (s *Session) boost(now time.Time, risk domain.RiskLevel, score domain.News2Score) []Outbound {
	if s.m.boostRisk != domain.RiskUnspecified && !now.Before(s.m.boostUntil) {
		s.m.boostRisk = domain.RiskUnspecified // the device has reverted to its nominal period by itself
	}
	if risk < domain.RiskMedium || risk <= s.m.boostRisk {
		return nil
	}
	interval := s.ing.cfg.BoostIntervalMedium
	if risk >= domain.RiskHigh {
		interval = s.ing.cfg.BoostIntervalHigh
	}
	s.m.boostRisk, s.m.boostInterval, s.m.boostUntil = risk, interval, now.Add(s.ing.cfg.BoostDuration)
	reason := fmt.Sprintf("Risque %s confirmé : surveillance rapprochée", shortRisk(risk))
	if score.Complete {
		reason = fmt.Sprintf("NEWS2 = %d (%s) : surveillance rapprochée", score.Total, score.Risk.French())
	}
	out := []Outbound{s.command(Command{
		Kind: CommandIncreaseSamplingRate, TriggerRisk: risk, IntervalMs: interval,
		Duration: s.ing.cfg.BoostDuration, Reason: reason,
	})}
	// Reassess consciousness: it is the only NEWS2 parameter the sensor cannot measure.
	s.m.reassess = true
	return append(out, s.consciousnessCheck(now)...)
}

func shortRisk(r domain.RiskLevel) string {
	switch r {
	case domain.RiskHigh:
		return "élevé"
	case domain.RiskMedium:
		return "moyen"
	default:
		return "faible"
	}
}

// consciousnessCheck asks the patient for the level of consciousness when it is unknown (NEWS2 incomplete) or a
// reassessment was requested. Must hold m.mu.
func (s *Session) consciousnessCheck(now time.Time) []Outbound {
	unknown := s.m.engine.Consciousness(now) == domain.ConsciousnessUnknown
	recent := !s.m.consciousnessRequestedAt.IsZero() && now.Sub(s.m.consciousnessRequestedAt) < s.ing.cfg.ConsciousnessRecheck
	if !(unknown && !recent) && !s.m.reassess {
		return nil
	}
	s.m.reassess = false
	s.m.consciousnessRequestedAt = now
	return []Outbound{s.command(Command{
		Kind: CommandRequestConsciousnessCheck, TriggerRisk: s.m.boostRisk, Timeout: s.ing.cfg.ConsciousnessTimeout,
		Reason: "Évaluation du niveau de conscience (NEWS2)",
	})}
}

func (s *Session) command(c Command) Outbound {
	c.ID = s.ing.newID()
	c.IssuedAt = s.ing.clock()
	s.ing.metrics.CommandSent(c.Kind)
	return Outbound{Command: &c}
}

// raiseFall raises a FALL alert (risk HIGH) and boosts the sampling period. Must hold m.mu.
func (s *Session) raiseFall(ctx context.Context, at time.Time, ev fall.Event) []Outbound {
	score := s.m.engine.News2(at)
	a := domain.Alert{
		Type: domain.AlertFall,
		Risk: rules.AlertRisk(domain.AlertFall, news2.PartialRisk(score)), // HIGH floor

		Message:  fmt.Sprintf("%s — impact %.1f g, immobilité %d s", domain.AlertFall.French(), ev.ImpactG, ev.ImmobilitySeconds),
		Evidence: s.m.engine.Evidence(domain.AlertFall, at),
		Fall:     &domain.FallEvidence{ImpactG: ev.ImpactG, ImmobilitySeconds: ev.ImmobilitySeconds},
	}
	if score.Complete {
		a.News2 = &score
	}
	s.raise(ctx, a)
	s.m.fallObservedUntil = s.ing.clock().Add(s.ing.cfg.FallObservation)
	return s.boost(s.ing.clock(), domain.RiskHigh, domain.News2Score{})
}

// restoreAfterFall restores the nominal sampling period once the post-fall observation is over, unless a vital
// episode keeps the risk up (its own recovery restores the period). Must hold m.mu.
func (s *Session) restoreAfterFall(now time.Time) []Outbound {
	if s.m.fallObservedUntil.IsZero() || now.Before(s.m.fallObservedUntil) || s.m.engine.EpisodeOpen() {
		return nil
	}
	s.m.fallObservedUntil = time.Time{}
	if s.m.boostRisk < domain.RiskMedium {
		return nil
	}
	s.m.boostRisk = domain.RiskUnspecified
	return []Outbound{s.command(Command{Kind: CommandRestoreSamplingRate,
		Reason: "Fin de la surveillance après chute : période d’échantillonnage nominale"})}
}

// raise gives the alert its identity and stores it with its outbox event; on failure it is kept and retried.
// Must hold m.mu.
func (s *Session) raise(ctx context.Context, a domain.Alert) {
	a.ID = s.ing.newID()
	a.PatientID = s.patientID
	a.DeviceID = s.deviceID
	a.Status = domain.AlertActive
	a.RaisedAt = s.ing.clock().UTC().Truncate(time.Millisecond)
	if err := s.ing.persistAlert(ctx, a); err != nil {
		s.ing.log.ErrorContext(ctx, "alert not persisted yet, will retry", "correlation_id", a.ID, "error", err.Error())
		s.m.unsaved = append(s.m.unsaved, a)
	}
}

func (s *Session) retryUnsaved(ctx context.Context) {
	for len(s.m.unsaved) > 0 {
		if err := s.ing.persistAlert(ctx, s.m.unsaved[0]); err != nil {
			return
		}
		s.m.unsaved = s.m.unsaved[1:]
	}
}

func (i *Ingestor) persistAlert(ctx context.Context, a domain.Alert) error {
	ev, err := i.events.AlertRaised(ctx, a)
	if err != nil {
		return err
	}
	if err := i.store.CreateAlert(ctx, a, ev); err != nil {
		return err
	}
	i.notify()
	i.Alerts.Publish(a.Clone())
	i.metrics.AlertRaised(a)
	i.log.InfoContext(ctx, "alert raised", "correlation_id", a.ID, "alert_type", a.Type.String(),
		"risk", a.Risk.String(), "device_id", a.DeviceID)
	return nil
}

func news2Ptr(s domain.News2Score) *domain.News2Score {
	if len(s.Components) == 0 {
		return nil
	}
	return &s
}
