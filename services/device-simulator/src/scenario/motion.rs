//! Triaxial accelerometer series (in g) of the wearable: upright daily activity, or the FALL scenario
//! (free fall → impact → lying still), research 03 §B.5 and seed `scenarios[chute].motion`.

use serde::Deserialize;

use super::prng::Prng;

/// Accelerometer sampling period of the wearable (10 Hz).
pub const MOTION_PERIOD_MS: u64 = 100;

/// Fall profile (seed `motion`: freeFallMs 350, impactG 4.2, immobilitySeconds 30, cancelled false).
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FallProfile {
    /// Delay between the scenario start and the fall.
    #[serde(default = "default_delay")]
    pub delay_seconds: f64,
    pub free_fall_ms: f64,
    pub impact_g: f64,
    pub immobility_seconds: f64,
    /// When true, the patient gets up 5 s after the impact (the fall is cancelled by movement).
    #[serde(default)]
    pub cancelled: bool,
}

fn default_delay() -> f64 {
    2.0
}

/// Acceleration (ax, ay, az) in g `elapsed_s` seconds after the scenario started; `fall` is None for every
/// scenario but FALL.
pub fn acceleration(fall: Option<&FallProfile>, elapsed_s: f64, rng: &mut Prng) -> [f64; 3] {
    // Upright daily activity: gravity on z, small sway (magnitude stays within 1 ± 0.15 g).
    let upright = |rng: &mut Prng| [rng.symmetric(0.05), rng.symmetric(0.05), 1.0 + rng.symmetric(0.06)];
    let Some(f) = fall else { return upright(rng) };

    let free_fall_start = f.delay_seconds;
    let impact_start = free_fall_start + f.free_fall_ms / 1000.0;
    // The impact spike lasts one sampling period, so a 10 Hz device always records it.
    let lying_start = impact_start + MOTION_PERIOD_MS as f64 / 1000.0;
    match elapsed_s {
        t if t < free_fall_start => upright(rng),
        // Free fall: the accelerometer measures almost nothing (≈ 0.1 g).
        t if t < impact_start => [rng.symmetric(0.04), rng.symmetric(0.04), 0.08 + rng.symmetric(0.03)],
        // Impact: resultant ≈ impactG, mostly on the vertical and lateral axes.
        t if t < lying_start => {
            let g = f.impact_g;
            [g * 0.6, g * 0.3, g * 0.742]
        }
        // The patient gets up 5 s after the impact (cancelled fall), then walks again.
        t if f.cancelled && t >= impact_start + 5.0 && t < impact_start + 7.0 => {
            [0.6 + rng.symmetric(0.2), 0.9 + rng.symmetric(0.2), 1.3 + rng.symmetric(0.2)]
        }
        t if f.cancelled && t >= impact_start + 7.0 => upright(rng),
        // Lying on the side: gravity on x, almost no movement (beyond the immobility window too).
        _ => [1.0 + rng.symmetric(0.02), rng.symmetric(0.02), rng.symmetric(0.02)],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEED_FALL: FallProfile = FallProfile {
        delay_seconds: 2.0,
        free_fall_ms: 350.0,
        impact_g: 4.2,
        immobility_seconds: 30.0,
        cancelled: false,
    };

    fn magnitude(a: [f64; 3]) -> f64 {
        (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt()
    }

    /// Samples at 10 Hz with a given phase offset (the device clock is not aligned with the scenario start).
    fn series(fall: Option<&FallProfile>, phase_ms: u64, seconds: u64) -> Vec<(f64, [f64; 3])> {
        let mut rng = Prng::new(phase_ms + 1);
        (0..seconds * 10)
            .map(|i| {
                let t = (phase_ms + i * MOTION_PERIOD_MS) as f64 / 1000.0;
                (t, acceleration(fall, t, &mut rng))
            })
            .collect()
    }

    #[test]
    fn daily_activity_never_looks_like_a_fall() {
        for (_, a) in series(None, 0, 600) {
            let m = magnitude(a);
            assert!((0.85..=1.15).contains(&m), "upright activity magnitude {m}");
        }
    }

    #[test]
    fn fall_has_free_fall_impact_and_stillness_at_any_phase() {
        for phase in (0..100).step_by(10) {
            let s = series(Some(&SEED_FALL), phase, 45);
            // Free fall: a run of samples below 0.5 g spanning at least 100 ms.
            let free: Vec<f64> = s.iter().filter(|(_, a)| magnitude(*a) < 0.5).map(|(t, _)| *t).collect();
            assert!(!free.is_empty(), "phase {phase}: no free fall");
            assert!(free.last().unwrap() - free.first().unwrap() >= 0.1, "phase {phase}: free fall too short");
            // Impact right after the free fall: at least 3.5 g, about the profile's peak.
            let (t_impact, impact) = s.iter().find(|(_, a)| magnitude(*a) >= 3.5).expect("no impact");
            assert!(*t_impact > *free.last().unwrap() && t_impact - free.last().unwrap() <= 0.2);
            assert!((magnitude(*impact) - 4.2).abs() < 0.1, "impact {}", magnitude(*impact));
            // Lying still for the whole immobility window (and beyond), gravity on a horizontal axis.
            for (t, a) in s.iter().filter(|(t, _)| *t > t_impact + 0.5 && *t <= t_impact + 31.0) {
                let m = magnitude(*a);
                assert!((m - 1.0).abs() <= 0.1, "phase {phase}: movement {m} at t={t} while lying");
                assert!(a[0].abs() > 0.9 && a[2].abs() < 0.2, "phase {phase}: not lying at t={t}: {a:?}");
            }
        }
    }

    #[test]
    fn cancelled_fall_shows_the_patient_getting_up() {
        let profile = FallProfile { cancelled: true, ..SEED_FALL };
        let s = series(Some(&profile), 0, 20);
        let (t_impact, _) = *s.iter().find(|(_, a)| magnitude(*a) >= 3.5).expect("no impact");
        let moving = s
            .iter()
            .filter(|(t, a)| *t > t_impact + 1.0 && *t < t_impact + 10.0 && (magnitude(*a) - 1.0).abs() > 0.3)
            .count();
        assert!(moving >= 5, "the patient must visibly move after the impact ({moving} samples)");
    }
}
