// Package rules is the deterministic clinical rule engine of a monitored patient (design spec §5.4, §7 step 1).
// No LLM is ever in this path.
//
// Model (ADR 001):
//   - Each Snapshot (one device tick) yields instantaneous findings computed on the latest fresh values:
//     TACHYCARDIA, BRADYCARDIA, HYPOXEMIA, RESPIRATORY_DISTRESS, SUSPECTED_CARDIAC_EVENT, NEWS2_THRESHOLD.
//   - Debounce: a finding is persistent once it held on N consecutive snapshots that measured its trigger vital(s).
//     A single out-of-range sample therefore never raises an alert.
//   - Episode: the first persistent finding opens an episode and raises one alert, labelled with the most specific
//     persistent finding, with the debounced NEWS2 risk (lowest risk of the last N snapshots). While a more
//     specific finding, or a higher risk, is still being confirmed, the alert waits at most N−1 snapshots.
//     Inside an episode a new alert is raised only when the debounced risk strictly escalates.
//   - Hysteresis: the episode closes after N consecutive snapshots where every finding is recovered with a margin
//     of hysteresisPercent, so values oscillating around a threshold never produce bursts of alerts.
package rules

import (
	"fmt"
	"math"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/news2"
)

// Config holds the alert thresholds (seed clinical.alertRules and research 03 §B.5).
type Config struct {
	PersistenceSamples        int     // N consecutive samples (seed: 3)
	HysteresisPercent         float64 // seed: 5
	TachycardiaAboveBpm       float64 // seed: 100
	BradycardiaBelowBpm       float64 // seed: 60
	HypoxemiaScale1AtMost     float64 // NEWS2 scale 1 red score: ≤ 91 %
	HypoxemiaScale2AtMost     float64 // NEWS2 scale 2 red score: ≤ 83 %
	RespiratoryRateAtLeast    float64 // NEWS2 red score: ≥ 25 /min
	RespiratoryRateAtMost     float64 // NEWS2 red score: ≤ 8 /min
	HypotensionSystolicAtMost float64 // cardiac-event criterion: SBP ≤ 100 mmHg (NEWS2 ≥ 2 points)
	VitalMaxAge               time.Duration
	ConsciousnessMaxAge       time.Duration
}

// DefaultConfig returns the seed defaults.
func DefaultConfig() Config {
	return Config{
		PersistenceSamples:        3,
		HysteresisPercent:         5,
		TachycardiaAboveBpm:       100,
		BradycardiaBelowBpm:       60,
		HypoxemiaScale1AtMost:     91,
		HypoxemiaScale2AtMost:     83,
		RespiratoryRateAtLeast:    25,
		RespiratoryRateAtMost:     8,
		HypotensionSystolicAtMost: 100,
		VitalMaxAge:               10 * time.Minute,
		ConsciousnessMaxAge:       time.Hour,
	}
}

// Snapshot is one coherent tick of a device: the samples sharing the same effective time.
type Snapshot struct {
	At      time.Time
	Samples []domain.VitalSample
}

// Raise is an alert decided by the engine; the application layer gives it an identity and persists it.
type Raise struct {
	Type     domain.AlertType
	Risk     domain.RiskLevel
	Message  string // French
	News2    domain.News2Score
	Evidence []domain.VitalSample
}

// Decision is the outcome of evaluating one snapshot.
type Decision struct {
	News2 domain.News2Score
	// ConfirmedRisk is the debounced risk of the patient (risk of the open episode, RiskUnspecified when none); the
	// sampling-rate commands follow it, so a single spike never changes the device's sampling period.
	ConfirmedRisk domain.RiskLevel
	Raise         *Raise
	EpisodeClosed bool
}

// news2UrgentThreshold is the RCP urgent-response aggregate score (chart 2).
const news2UrgentThreshold = 5

// Label priority: the most specific finding names the alert.
var priority = []domain.AlertType{
	domain.AlertSuspectedCardiacEvent,
	domain.AlertRespiratoryDistress,
	domain.AlertHypoxemia,
	domain.AlertTachycardia,
	domain.AlertBradycardia,
	domain.AlertNews2Threshold,
}

// riskFloor is the minimum risk of an alert type, whatever the NEWS2 score (a suspected cardiac event is at least
// an urgent-response situation; FALL is handled by the fall detector with a HIGH floor).
var riskFloor = map[domain.AlertType]domain.RiskLevel{
	domain.AlertSuspectedCardiacEvent: domain.RiskMedium,
	domain.AlertFall:                  domain.RiskHigh,
}

// evidenceOrder is the order of evidence samples in an alert (as in the AsyncAPI example).
var evidenceOrder = []domain.VitalType{domain.HeartRate, domain.SpO2, domain.RespiratoryRate, domain.SystolicBP, domain.Temperature}

var evidenceTypes = map[domain.AlertType]map[domain.VitalType]bool{
	domain.AlertTachycardia:           {domain.HeartRate: true},
	domain.AlertBradycardia:           {domain.HeartRate: true},
	domain.AlertHypoxemia:             {domain.SpO2: true},
	domain.AlertRespiratoryDistress:   {domain.RespiratoryRate: true, domain.SpO2: true},
	domain.AlertSuspectedCardiacEvent: {domain.HeartRate: true, domain.SpO2: true, domain.RespiratoryRate: true, domain.SystolicBP: true},
	domain.AlertNews2Threshold:        {domain.HeartRate: true, domain.SpO2: true, domain.RespiratoryRate: true, domain.SystolicBP: true, domain.Temperature: true},
	domain.AlertFall:                  {domain.HeartRate: true, domain.SpO2: true},
}

// Engine is the per-patient rule state. It is not safe for concurrent use: the caller serialises per patient.
type Engine struct {
	cfg             Config
	profile         domain.PatientProfile
	latest          map[domain.VitalType]domain.VitalSample
	consciousness   domain.Consciousness
	consciousnessAt time.Time
	counters        map[domain.AlertType]int
	countedAt       map[domain.AlertType]time.Time // tick last counted per finding (a tick counts once)
	lastAt          time.Time                      // instant of the last evaluated snapshot

	risks []domain.RiskLevel // NEWS2-derived risk of the last N snapshots

	episodeOpen bool
	episodeRisk domain.RiskLevel
	deferred    int // snapshots the opening alert waited for a more specific finding or a higher risk
	recovery    int
}

// NewEngine returns the engine of one patient.
func NewEngine(cfg Config, profile domain.PatientProfile) *Engine {
	return &Engine{
		cfg:       cfg,
		profile:   profile,
		latest:    make(map[domain.VitalType]domain.VitalSample),
		counters:  make(map[domain.AlertType]int),
		countedAt: make(map[domain.AlertType]time.Time),
	}
}

// SetConsciousness records a ConsciousnessReport.
func (e *Engine) SetConsciousness(level domain.Consciousness, at time.Time) {
	if at.Before(e.consciousnessAt) {
		return
	}
	e.consciousness = level
	e.consciousnessAt = at
}

// Consciousness returns the last reported level (ConsciousnessUnknown when none or too old at `at`).
func (e *Engine) Consciousness(at time.Time) domain.Consciousness {
	if e.consciousness == domain.ConsciousnessUnknown || at.Sub(e.consciousnessAt) > e.cfg.ConsciousnessMaxAge {
		return domain.ConsciousnessUnknown
	}
	return e.consciousness
}

// LastConsciousness returns the last reported level regardless of age.
func (e *Engine) LastConsciousness() domain.Consciousness { return e.consciousness }

// RestoreEpisode re-opens an episode after a restart (unresolved alerts found in the store), so that the
// condition that raised them does not raise them again.
func (e *Engine) RestoreEpisode(risk domain.RiskLevel) {
	e.episodeOpen = true
	e.episodeRisk = domain.MaxRisk(e.episodeRisk, risk)
}

// EpisodeOpen reports whether an alert episode is in progress.
func (e *Engine) EpisodeOpen() bool { return e.episodeOpen }

// News2 returns the NEWS2 score from the latest fresh values at the given instant.
func (e *Engine) News2(at time.Time) domain.News2Score {
	return news2.Score(e.news2Input(at), e.profile.Spo2Scale)
}

// Evidence returns the latest fresh samples relevant to an alert type, in evidence order.
func (e *Engine) Evidence(t domain.AlertType, at time.Time) []domain.VitalSample {
	var out []domain.VitalSample
	for _, vt := range evidenceOrder {
		if !evidenceTypes[t][vt] {
			continue
		}
		if s, ok := e.fresh(vt, at); ok {
			out = append(out, s)
		}
	}
	return out
}

// Evaluate ingests one snapshot and returns the decision. A snapshot older than the last evaluated one (late
// delivery) updates nothing: persistence only counts measurements in chronological order. A snapshot with the
// same effective time as the previous one completes the same tick: it never counts twice.
func (e *Engine) Evaluate(s Snapshot) Decision {
	if !e.lastAt.IsZero() && s.At.Before(e.lastAt) {
		d := Decision{News2: e.News2(e.lastAt)}
		if e.episodeOpen {
			d.ConfirmedRisk = e.episodeRisk
		}
		return d
	}
	newTick := e.lastAt.IsZero() || s.At.After(e.lastAt)
	e.lastAt = s.At
	present := make(map[domain.VitalType]bool, len(s.Samples))
	for _, sample := range s.Samples {
		if prev, ok := e.latest[sample.Type]; !ok || !sample.EffectiveAt.Before(prev.EffectiveAt) {
			e.latest[sample.Type] = sample
		}
		present[sample.Type] = true
	}
	score := e.News2(s.At)
	findings := e.findings(s.At, score)
	triggered := e.triggered(present, score, s.At)

	for _, t := range priority {
		switch {
		case !findings[t]:
			e.counters[t] = 0
		case triggered[t] && !e.countedAt[t].Equal(s.At):
			e.counters[t]++
			e.countedAt[t] = s.At
		}
	}

	// Debounced NEWS2 risk: the lowest risk of the last N ticks, so a single spike never raises it.
	instant := news2.PartialRisk(score)
	if newTick || len(e.risks) == 0 {
		e.risks = append(e.risks, instant)
	} else {
		e.risks[len(e.risks)-1] = instant // the tick is now complete
	}
	if len(e.risks) > e.cfg.PersistenceSamples {
		e.risks = e.risks[len(e.risks)-e.cfg.PersistenceSamples:]
	}
	debounced := e.debouncedRisk()

	d := Decision{News2: score}
	best, persistent := e.mostSpecificPersistent(findings)

	if !e.episodeOpen {
		switch {
		case !persistent:
			e.deferred = 0
		// A more specific finding, or a higher risk, is being confirmed right now: wait for it (at most N−1
		// snapshots) rather than labelling the alert from a value that may be a spike. A HIGH debounced risk never
		// waits: a better label is not worth delaying an urgent-response alert (patient safety over labelling).
		case debounced < domain.RiskHigh && (e.moreSpecificPending(best, findings) || instant > debounced) &&
			e.deferred < e.cfg.PersistenceSamples-1:
			if newTick {
				e.deferred++
			}
		default:
			e.deferred = 0
			e.episodeOpen = true
			e.episodeRisk = AlertRisk(best, debounced)
			e.recovery = 0
			raise := e.complete(best, e.episodeRisk, score, s.At)
			d.Raise = &raise
		}
	} else {
		// Escalation: the debounced risk already persisted N snapshots above the episode's risk.
		if persistent && AlertRisk(best, debounced) > e.episodeRisk {
			e.episodeRisk = AlertRisk(best, debounced)
			raise := e.complete(best, e.episodeRisk, score, s.At)
			d.Raise = &raise
		}
		if !anyHeld(findings) && e.recovered(s.At, score) {
			if newTick {
				e.recovery++
			}
		} else {
			e.recovery = 0
		}
		if e.recovery >= e.cfg.PersistenceSamples {
			e.closeEpisode()
			d.EpisodeClosed = true
		}
	}

	if e.episodeOpen {
		d.ConfirmedRisk = e.episodeRisk
	}
	return d
}

func (e *Engine) closeEpisode() {
	e.episodeOpen = false
	e.episodeRisk = domain.RiskUnspecified
	e.recovery, e.deferred = 0, 0
	for t := range e.counters {
		e.counters[t] = 0
	}
}

func (e *Engine) debouncedRisk() domain.RiskLevel {
	lowest := domain.RiskHigh
	for _, r := range e.risks {
		lowest = min(lowest, r)
	}
	return lowest
}

func anyHeld(findings map[domain.AlertType]bool) bool {
	for _, held := range findings {
		if held {
			return true
		}
	}
	return false
}

// mostSpecificPersistent returns the most specific finding that held on N consecutive snapshots: only persistent
// findings may name an alert.
func (e *Engine) mostSpecificPersistent(findings map[domain.AlertType]bool) (domain.AlertType, bool) {
	for _, t := range priority {
		if findings[t] && e.counters[t] >= e.cfg.PersistenceSamples {
			return t, true
		}
	}
	return domain.AlertUnspecified, false
}

// moreSpecificPending reports whether a finding more specific than `best` holds now without being persistent yet.
func (e *Engine) moreSpecificPending(best domain.AlertType, findings map[domain.AlertType]bool) bool {
	for _, t := range priority {
		if t == best {
			return false
		}
		if findings[t] && e.counters[t] < e.cfg.PersistenceSamples {
			return true
		}
	}
	return false
}

func (e *Engine) complete(t domain.AlertType, risk domain.RiskLevel, score domain.News2Score, at time.Time) Raise {
	return Raise{Type: t, Risk: risk, News2: score, Message: Message(t, score), Evidence: e.Evidence(t, at)}
}

// AlertRisk is the risk of an alert: the type floor or the (debounced) NEWS2 risk, whichever is higher. A partial
// score has no aggregate band: only the single-parameter rule applies (news2.PartialRisk).
func AlertRisk(t domain.AlertType, news2Risk domain.RiskLevel) domain.RiskLevel {
	return domain.MaxRisk(domain.MaxRisk(riskFloor[t], domain.RiskLow), news2Risk)
}

// Message renders the French alert message, e.g. « Suspicion d’événement cardiaque — NEWS2 = 9 (risque élevé) ».
func Message(t domain.AlertType, score domain.News2Score) string {
	if !score.Complete {
		return fmt.Sprintf("%s — NEWS2 partiel (paramètres manquants)", t.French())
	}
	return fmt.Sprintf("%s — NEWS2 = %d (%s)", t.French(), score.Total, score.Risk.French())
}

func (e *Engine) fresh(t domain.VitalType, at time.Time) (domain.VitalSample, bool) {
	s, ok := e.latest[t]
	if !ok || at.Sub(s.EffectiveAt) > e.cfg.VitalMaxAge {
		return domain.VitalSample{}, false
	}
	return s, true
}

func (e *Engine) value(t domain.VitalType, at time.Time) (float64, bool) {
	s, ok := e.fresh(t, at)
	if !ok {
		return 0, false
	}
	return math.Round(s.Value), true
}

func (e *Engine) news2Input(at time.Time) news2.Input {
	in := news2.Input{At: at, Consciousness: e.Consciousness(at)}
	val := func(t domain.VitalType) *float64 {
		if s, ok := e.fresh(t, at); ok {
			v := s.Value
			return &v
		}
		return nil
	}
	in.RespiratoryRate = val(domain.RespiratoryRate)
	in.SpO2 = val(domain.SpO2)
	in.SystolicBP = val(domain.SystolicBP)
	in.Pulse = val(domain.HeartRate)
	in.Temperature = val(domain.Temperature)
	// The oxygen flag travels with every sample: the most recent fresh sample tells whether oxygen is given.
	var newest domain.VitalSample
	found := false
	for t := range e.latest {
		if s, ok := e.fresh(t, at); ok && (!found || s.EffectiveAt.After(newest.EffectiveAt)) {
			newest, found = s, true
		}
	}
	if found {
		o := newest.OnSupplementalOxygen
		in.OnOxygen = &o
	}
	return in
}

func (e *Engine) hypoxemiaThreshold() float64 {
	if e.profile.Spo2Scale == domain.Spo2Scale2 {
		return e.cfg.HypoxemiaScale2AtMost
	}
	return e.cfg.HypoxemiaScale1AtMost
}

func (e *Engine) findings(at time.Time, score domain.News2Score) map[domain.AlertType]bool {
	f := make(map[domain.AlertType]bool, len(priority))
	hr, hasHR := e.value(domain.HeartRate, at)
	rr, hasRR := e.value(domain.RespiratoryRate, at)
	spo2, hasSpO2 := e.value(domain.SpO2, at)
	sbp, hasSBP := e.value(domain.SystolicBP, at)

	f[domain.AlertTachycardia] = hasHR && hr > e.cfg.TachycardiaAboveBpm
	f[domain.AlertBradycardia] = hasHR && hr < e.cfg.BradycardiaBelowBpm
	f[domain.AlertHypoxemia] = hasSpO2 && spo2 <= e.hypoxemiaThreshold()
	f[domain.AlertRespiratoryDistress] = hasRR && (rr >= e.cfg.RespiratoryRateAtLeast || rr <= e.cfg.RespiratoryRateAtMost)
	// Suspected cardiac event (research 03 §B.5: combinations only, clinician confirmation required): heart-rate
	// disorder with hypotension and desaturation below the patient's SpO2 target.
	if hasSBP && hasSpO2 && (f[domain.AlertTachycardia] || f[domain.AlertBradycardia]) {
		onOxygen := false
		if s, ok := e.fresh(domain.SpO2, at); ok {
			onOxygen = s.OnSupplementalOxygen
		}
		f[domain.AlertSuspectedCardiacEvent] = sbp <= e.cfg.HypotensionSystolicAtMost &&
			news2.SpO2Points(spo2, e.profile.Spo2Scale, onOxygen) >= 1
	}
	f[domain.AlertNews2Threshold] = score.Complete && score.Risk >= domain.RiskLowMedium
	return f
}

// triggered tells, per finding, whether this snapshot measured what the finding depends on: only fresh
// measurements count towards persistence, never the repeated reading of an old value.
func (e *Engine) triggered(present map[domain.VitalType]bool, score domain.News2Score, at time.Time) map[domain.AlertType]bool {
	t := map[domain.AlertType]bool{
		domain.AlertTachycardia:           present[domain.HeartRate],
		domain.AlertBradycardia:           present[domain.HeartRate],
		domain.AlertHypoxemia:             present[domain.SpO2],
		domain.AlertRespiratoryDistress:   present[domain.RespiratoryRate],
		domain.AlertSuspectedCardiacEvent: present[domain.HeartRate] && present[domain.SystolicBP] && present[domain.SpO2],
	}
	// NEWS2: the snapshot must contain a parameter that scores points (or the patient is CVPU / under oxygen,
	// facts that remain true between reports).
	points := make(map[domain.News2Parameter]int, len(score.Components))
	for _, c := range score.Components {
		points[c.Parameter] = c.Points
	}
	paramOf := map[domain.VitalType]domain.News2Parameter{
		domain.RespiratoryRate: domain.ParamRespiratoryRate,
		domain.SpO2:            domain.ParamSpO2,
		domain.SystolicBP:      domain.ParamSystolicBP,
		domain.HeartRate:       domain.ParamPulse,
		domain.Temperature:     domain.ParamTemperature,
	}
	news2Triggered := (points[domain.ParamConsciousness] > 0 || points[domain.ParamSupplementalOxygen] > 0) && len(present) > 0
	for vt := range present {
		if p, ok := paramOf[vt]; ok && points[p] > 0 {
			news2Triggered = true
		}
	}
	t[domain.AlertNews2Threshold] = news2Triggered
	return t
}

// recovered applies the hysteresis margins: every finding must be clearly back to normal, not merely below its
// trigger threshold. A missing value cannot hold a finding open.
func (e *Engine) recovered(at time.Time, score domain.News2Score) bool {
	h := e.cfg.HysteresisPercent / 100
	if hr, ok := e.value(domain.HeartRate, at); ok {
		if hr > e.cfg.TachycardiaAboveBpm*(1-h) || hr < e.cfg.BradycardiaBelowBpm*(1+h) {
			return false
		}
	}
	if spo2, ok := e.value(domain.SpO2, at); ok && spo2 < e.hypoxemiaThreshold()*(1+h) {
		return false
	}
	if rr, ok := e.value(domain.RespiratoryRate, at); ok {
		if rr > e.cfg.RespiratoryRateAtLeast*(1-h) || rr < e.cfg.RespiratoryRateAtMost*(1+h) {
			return false
		}
	}
	// NEWS2: back below the urgent-response threshold (5) with the margin, and no red parameter.
	if score.Complete && (float64(score.Total) >= news2UrgentThreshold*(1-h) || score.RedParameter != domain.ParamUnspecified) {
		return false
	}
	return true
}
