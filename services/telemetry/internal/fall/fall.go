// Package fall implements the three-phase fall detector of the design spec §5.4 (research 03 §B.5, seed
// clinical.alertRules.fall): free fall (‖a‖ < 0.5 g for ≥ 100 ms) → impact (‖a‖ ≥ 3.5 g, Bourke's 3.52 g trunk
// threshold) → post-fall immobility for 30 s, with a cancel window during which the patient can say « je vais bien »
// (FallCancellation) or visibly get up (sustained movement).
//
// The detector is a pure state machine driven by sample timestamps (device clock), so it is deterministic and does
// not depend on the arrival rate or on wall-clock timers.
package fall

import (
	"math"
	"time"
)

// Config holds the thresholds. Defaults come from the seed (alertRules.fall) plus three implementation
// parameters (impact window, settle period, movement detection) documented in the service ADR.
type Config struct {
	FreeFallBelowG float64       // free-fall magnitude threshold, in g
	FreeFallMin    time.Duration // minimum free-fall duration
	ImpactAtLeastG float64       // impact magnitude threshold, in g
	// ImpactWindow is the maximum delay between the end of the free fall and the impact.
	ImpactWindow time.Duration
	// Settle is the rebound period after the impact during which movement is ignored.
	Settle time.Duration
	// StillnessToleranceG: a sample is still when | ‖a‖ − 1 g | ≤ tolerance.
	StillnessToleranceG float64
	// MovementMinSamples consecutive non-still samples count as sustained movement (the patient got up).
	MovementMinSamples int
	Immobility         time.Duration // immobility required to confirm the fall
	CancelWindow       time.Duration // cancellation window after the impact
}

// DefaultConfig returns the seed values (freeFallBelowG 0.5, freeFallMinMs 100, impactAtLeastG 3.5,
// immobilitySeconds 30, cancelWindowSeconds 30).
func DefaultConfig() Config {
	return Config{
		FreeFallBelowG:      0.5,
		FreeFallMin:         100 * time.Millisecond,
		ImpactAtLeastG:      3.5,
		ImpactWindow:        time.Second,
		Settle:              time.Second,
		StillnessToleranceG: 0.3,
		MovementMinSamples:  3,
		Immobility:          30 * time.Second,
		CancelWindow:        30 * time.Second,
	}
}

// Phase is the automaton state.
type Phase int

const (
	PhaseIdle        Phase = iota
	PhaseFreeFall          // magnitude below the free-fall threshold
	PhaseAwaitImpact       // free fall long enough, waiting for the impact
	PhasePostImpact        // impact detected: immobility / cancellation window
)

func (p Phase) String() string {
	switch p {
	case PhaseFreeFall:
		return "free-fall"
	case PhaseAwaitImpact:
		return "await-impact"
	case PhasePostImpact:
		return "post-impact"
	default:
		return "idle"
	}
}

// EventKind is the outcome of one observation.
type EventKind int

const (
	EventNone      EventKind = iota
	EventImpact              // free fall followed by an impact: the cancel window opens
	EventCancelled           // the patient moved during the window
	EventConfirmed           // FALL: impact then immobility, not cancelled
)

// Event is returned by Observe.
type Event struct {
	Kind              EventKind
	ImpactG           float64 // peak magnitude at impact (EventImpact, EventConfirmed)
	ImmobilitySeconds uint32  // EventConfirmed
}

// Detector is the per-device automaton. It is not safe for concurrent use (the caller serialises per device).
type Detector struct {
	cfg       Config
	phase     Phase
	last      time.Time // timestamp of the last accepted sample
	ffStart   time.Time // first sample of the current free fall
	ffLast    time.Time // last sample below the free-fall threshold
	impactAt  time.Time
	peakG     float64
	moveCount int
}

// New returns a detector in the idle phase.
func New(cfg Config) *Detector { return &Detector{cfg: cfg} }

// Phase returns the current phase.
func (d *Detector) Phase() Phase { return d.phase }

// Observe feeds one accelerometer sample (in g) taken at the given device time. Samples older than the previous
// one are ignored (out-of-order delivery after a reconnection).
func (d *Detector) Observe(at time.Time, ax, ay, az float64) Event {
	if !d.last.IsZero() && at.Before(d.last) {
		return Event{}
	}
	d.last = at
	mag := math.Sqrt(ax*ax + ay*ay + az*az)

	switch d.phase {
	case PhaseIdle:
		if mag < d.cfg.FreeFallBelowG {
			d.startFreeFall(at)
		}
	case PhaseFreeFall:
		if mag < d.cfg.FreeFallBelowG {
			d.ffLast = at
			return Event{}
		}
		if d.ffLast.Sub(d.ffStart) < d.cfg.FreeFallMin {
			d.reset() // too short to be a fall (a jump, a bump)
			return Event{}
		}
		if mag >= d.cfg.ImpactAtLeastG {
			return d.impact(at, mag)
		}
		d.phase = PhaseAwaitImpact
	case PhaseAwaitImpact:
		switch {
		case mag >= d.cfg.ImpactAtLeastG && at.Sub(d.ffLast) <= d.cfg.ImpactWindow:
			return d.impact(at, mag)
		case at.Sub(d.ffLast) > d.cfg.ImpactWindow:
			d.reset()
			if mag < d.cfg.FreeFallBelowG {
				d.startFreeFall(at)
			}
		case mag < d.cfg.FreeFallBelowG:
			d.startFreeFall(at)
		}
	case PhasePostImpact:
		return d.postImpact(at, mag)
	}
	return Event{}
}

// Cancel handles a FallCancellation from the patient. It returns true when a detected impact was pending and the
// cancellation arrived inside the cancel window.
func (d *Detector) Cancel(at time.Time) bool {
	if d.phase != PhasePostImpact || at.Sub(d.impactAt) > d.cfg.CancelWindow {
		return false
	}
	d.reset()
	return true
}

func (d *Detector) startFreeFall(at time.Time) {
	d.phase = PhaseFreeFall
	d.ffStart = at
	d.ffLast = at
}

func (d *Detector) impact(at time.Time, mag float64) Event {
	d.phase = PhasePostImpact
	d.impactAt = at
	d.peakG = mag
	d.moveCount = 0
	return Event{Kind: EventImpact, ImpactG: mag}
}

func (d *Detector) postImpact(at time.Time, mag float64) Event {
	elapsed := at.Sub(d.impactAt)
	if elapsed <= d.cfg.Settle {
		d.peakG = math.Max(d.peakG, mag) // the impact spike may span several samples
		return Event{}
	}
	if math.Abs(mag-1) > d.cfg.StillnessToleranceG {
		d.moveCount++
	} else {
		d.moveCount = 0
	}
	if d.moveCount >= d.cfg.MovementMinSamples {
		d.reset() // the patient got up: no alert
		return Event{Kind: EventCancelled}
	}
	if elapsed >= d.cfg.Immobility {
		ev := Event{Kind: EventConfirmed, ImpactG: d.peakG, ImmobilitySeconds: uint32(elapsed / time.Second)}
		d.reset()
		return ev
	}
	return Event{}
}

func (d *Detector) reset() {
	d.phase = PhaseIdle
	d.moveCount = 0
	d.peakG = 0
}
