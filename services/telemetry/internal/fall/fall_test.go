package fall_test

import (
	"math"
	"testing"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/fall"
)

const step = 100 * time.Millisecond // 10 Hz accelerometer, as the simulator

type sample struct{ ax, ay, az float64 }

var (
	upright  = sample{0.02, 0.03, 1.0} // standing, gravity on z
	lying    = sample{1.0, 0.02, 0.03} // lying on the side, gravity on x
	weight   = sample{0.05, 0.05, 0.1} // free fall, ‖a‖ ≈ 0.12 g
	impact36 = sample{2.0, 1.0, 2.8}   // ‖a‖ ≈ 3.58 g
	moving   = sample{0.6, 0.9, 1.4}   // ‖a‖ ≈ 1.77 g: getting up
	bump     = sample{1.5, 1.5, 3.4}   // ‖a‖ ≈ 4.0 g without free fall (dropping into a chair)
	impact34 = sample{1.9, 1.0, 2.6}   // ‖a‖ ≈ 3.37 g, below the impact threshold
)

type harness struct {
	t   *testing.T
	d   *fall.Detector
	now time.Time
	ev  []fall.Event
}

func newHarness(t *testing.T) *harness {
	return &harness{t: t, d: fall.New(fall.DefaultConfig()), now: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
}

// feed sends n samples of s at 10 Hz and records non-empty events.
func (h *harness) feed(s sample, n int) {
	for range n {
		h.now = h.now.Add(step)
		if e := h.d.Observe(h.now, s.ax, s.ay, s.az); e.Kind != fall.EventNone {
			h.ev = append(h.ev, e)
		}
	}
}

func (h *harness) count(kind fall.EventKind) int {
	n := 0
	for _, e := range h.ev {
		if e.Kind == kind {
			n++
		}
	}
	return n
}

func (h *harness) fallThenImpact(impact sample) {
	h.feed(upright, 20)
	h.feed(weight, 4) // 400 ms below 0.5 g (seed scenario: 350 ms)
	h.feed(impact, 1)
}

func TestFreeFallImpactThenStillnessConfirmsAFall(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	if h.count(fall.EventImpact) != 1 {
		t.Fatalf("impact not detected: %+v", h.ev)
	}
	h.feed(lying, 290) // 29 s after the impact: not yet
	if h.count(fall.EventConfirmed) != 0 {
		t.Fatalf("fall confirmed before 30 s of immobility: %+v", h.ev)
	}
	h.feed(lying, 10) // 30 s
	if h.count(fall.EventConfirmed) != 1 {
		t.Fatalf("fall not confirmed after 30 s of immobility: %+v", h.ev)
	}
	confirmed := h.ev[len(h.ev)-1]
	if math.Abs(confirmed.ImpactG-3.58) > 0.02 {
		t.Errorf("impact peak = %.3f g, want ≈ 3.58", confirmed.ImpactG)
	}
	if confirmed.ImmobilitySeconds != 30 {
		t.Errorf("immobility = %d s, want 30", confirmed.ImmobilitySeconds)
	}
	h.feed(lying, 600) // still lying for 1 min: the same fall is never reported twice
	if h.count(fall.EventConfirmed) != 1 {
		t.Errorf("fall reported %d times", h.count(fall.EventConfirmed))
	}
	if h.d.Phase() != fall.PhaseIdle {
		t.Errorf("phase after confirmation = %v, want idle", h.d.Phase())
	}
}

func TestMovementWithinCancelWindowCancelsTheFall(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	h.feed(lying, 50) // 5 s on the floor
	h.feed(moving, 5) // the patient gets up
	h.feed(upright, 400)
	if h.count(fall.EventCancelled) != 1 || h.count(fall.EventConfirmed) != 0 {
		t.Errorf("want one cancellation and no fall, got %+v", h.ev)
	}
}

func TestPatientCancellationWithinWindowCancelsTheFall(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	h.feed(lying, 100) // 10 s
	if !h.d.Cancel(h.now) {
		t.Fatal("cancellation inside the window was refused")
	}
	h.feed(lying, 400)
	if h.count(fall.EventConfirmed) != 0 {
		t.Errorf("cancelled fall was confirmed: %+v", h.ev)
	}
}

func TestCancellationWithoutPendingImpactIsRefused(t *testing.T) {
	h := newHarness(t)
	h.feed(upright, 10)
	if h.d.Cancel(h.now) {
		t.Error("cancellation accepted without a detected impact")
	}
}

func TestReboundDuringSettlePeriodDoesNotCancel(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	h.feed(moving, 5) // 500 ms of rebound right after the impact
	h.feed(lying, 300)
	if h.count(fall.EventConfirmed) != 1 {
		t.Errorf("rebound after impact must not cancel the fall: %+v", h.ev)
	}
}

func TestSingleMovingSampleDoesNotCancel(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	h.feed(lying, 50)
	h.feed(moving, 1) // a twitch, not sustained movement
	h.feed(lying, 260)
	if h.count(fall.EventConfirmed) != 1 {
		t.Errorf("an isolated moving sample must not cancel: %+v", h.ev)
	}
}

func TestNoFallWithoutTheThreePhases(t *testing.T) {
	cases := map[string]func(h *harness){
		"walking only": func(h *harness) { h.feed(upright, 600) },
		"impact without free fall": func(h *harness) {
			h.feed(upright, 20)
			h.feed(bump, 1)
			h.feed(lying, 400)
		},
		"free fall too short (< 100 ms)": func(h *harness) {
			h.feed(upright, 20)
			h.feed(weight, 1)
			h.feed(impact36, 1)
			h.feed(lying, 400)
		},
		"impact below 3.5 g": func(h *harness) {
			h.fallThenImpact(impact34)
			h.feed(lying, 400)
		},
		"free fall without impact": func(h *harness) {
			h.feed(upright, 20)
			h.feed(weight, 4)
			h.feed(upright, 20) // more than 1 s: the impact window expires
			h.feed(impact36, 1)
			h.feed(lying, 400)
		},
	}
	for name, run := range cases {
		h := newHarness(t)
		run(h)
		if h.count(fall.EventConfirmed) != 0 {
			t.Errorf("%s: unexpected fall %+v", name, h.ev)
		}
	}
}

func TestOutOfOrderSamplesAreIgnored(t *testing.T) {
	h := newHarness(t)
	h.fallThenImpact(impact36)
	late := h.now.Add(-5 * time.Second)
	if e := h.d.Observe(late, moving.ax, moving.ay, moving.az); e.Kind != fall.EventNone {
		t.Errorf("late sample produced %+v", e)
	}
	h.feed(lying, 300)
	if h.count(fall.EventConfirmed) != 1 {
		t.Errorf("want one fall, got %+v", h.ev)
	}
}
