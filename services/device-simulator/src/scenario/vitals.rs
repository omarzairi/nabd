//! Vital-sign trajectory of a scenario: linear onset, then a held value with band-preserving sensor jitter.

use super::bands;
use super::prng::Prng;
use super::{Spo2Scale, VitalKind, Vitals};

const KINDS: [VitalKind; 7] = [
    VitalKind::HeartRate,
    VitalKind::RespiratoryRate,
    VitalKind::Spo2,
    VitalKind::SystolicBp,
    VitalKind::DiastolicBp,
    VitalKind::Temperature,
    VitalKind::BloodGlucose,
];

/// Sensor jitter amplitude of a held value.
pub fn jitter_amplitude(kind: VitalKind) -> f64 {
    match kind {
        VitalKind::HeartRate => 2.0,
        VitalKind::RespiratoryRate | VitalKind::Spo2 => 1.0,
        VitalKind::SystolicBp | VitalKind::DiastolicBp => 3.0,
        VitalKind::Temperature => 0.1,
        VitalKind::BloodGlucose => 4.0,
    }
}

/// Movement of every vital from `from` to `target` in `onset_s` seconds.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Trajectory {
    pub from: Vitals,
    pub target: Vitals,
    pub onset_s: f64,
}

impl Trajectory {
    /// Exact (unrounded, noiseless) values `elapsed_s` seconds after the scenario started.
    pub fn exact(&self, elapsed_s: f64) -> Vitals {
        let f = if self.onset_s <= 0.0 { 1.0 } else { (elapsed_s / self.onset_s).clamp(0.0, 1.0) };
        if f >= 1.0 {
            return self.target;
        }
        let lerp = |a: f64, b: f64| a + (b - a) * f;
        Vitals {
            heart_rate: lerp(self.from.heart_rate, self.target.heart_rate),
            respiratory_rate: lerp(self.from.respiratory_rate, self.target.respiratory_rate),
            spo2: lerp(self.from.spo2, self.target.spo2),
            systolic_bp: lerp(self.from.systolic_bp, self.target.systolic_bp),
            diastolic_bp: lerp(self.from.diastolic_bp, self.target.diastolic_bp),
            temperature: lerp(self.from.temperature, self.target.temperature),
            blood_glucose: match (self.from.blood_glucose, self.target.blood_glucose) {
                (Some(a), Some(b)) => Some(lerp(a, b)),
                (_, b) => b,
            },
        }
    }

    /// True once the target is reached.
    pub fn settled(&self, elapsed_s: f64) -> bool {
        elapsed_s >= self.onset_s
    }

    /// Values measured by the wearable: rounded to the device resolution; once settled, jittered without ever
    /// leaving the NEWS2 band / alert segment of the target.
    pub fn sample(&self, elapsed_s: f64, scale: Spo2Scale, rng: &mut Prng) -> Vitals {
        let exact = self.exact(elapsed_s);
        let settled = self.settled(elapsed_s);
        let mut out = exact;
        for kind in KINDS {
            let Some(value) = exact.get(kind) else { continue };
            let measured = if settled {
                // Sensor noise around the held target, kept inside the target's segment.
                let (lo, hi) = bands::segment(kind, scale, value);
                bands::round(kind, value + rng.symmetric(jitter_amplitude(kind))).clamp(lo, hi)
            } else {
                bands::round(kind, value)
            };
            out = out.with(kind, measured);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::bands;
    use super::*;

    const BASELINE: Vitals = Vitals {
        heart_rate: 74.0,
        respiratory_rate: 16.0,
        spo2: 97.0,
        systolic_bp: 132.0,
        diastolic_bp: 82.0,
        temperature: 36.8,
        blood_glucose: None,
    };
    const INFARCTUS: Vitals = Vitals {
        heart_rate: 132.0,
        respiratory_rate: 24.0,
        spo2: 93.0,
        systolic_bp: 95.0,
        diastolic_bp: 60.0,
        temperature: 37.2,
        blood_glucose: None,
    };
    const KINDS: [VitalKind; 6] = [
        VitalKind::HeartRate,
        VitalKind::RespiratoryRate,
        VitalKind::Spo2,
        VitalKind::SystolicBp,
        VitalKind::DiastolicBp,
        VitalKind::Temperature,
    ];

    fn trajectory() -> Trajectory {
        Trajectory { from: BASELINE, target: INFARCTUS, onset_s: 20.0 }
    }

    #[test]
    fn onset_is_linear_from_the_current_values_to_the_target() {
        let t = trajectory();
        assert_eq!(t.exact(0.0), BASELINE);
        assert_eq!(t.exact(20.0), INFARCTUS);
        assert_eq!(t.exact(60.0), INFARCTUS);
        let mid = t.exact(10.0);
        assert!((mid.heart_rate - 103.0).abs() < 1e-9, "mid HR = {}", mid.heart_rate);
        assert!((mid.systolic_bp - 113.5).abs() < 1e-9);
        assert!(!t.settled(19.9) && t.settled(20.0));
    }

    #[test]
    fn measured_values_are_rounded_to_the_device_resolution() {
        let mut rng = Prng::new(1);
        let v = trajectory().sample(7.3, Spo2Scale::Scale1, &mut rng);
        for kind in KINDS {
            let x = v.get(kind).unwrap();
            assert_eq!(x, bands::round(kind, x), "{kind:?} = {x} not rounded");
        }
    }

    #[test]
    fn held_values_jitter_without_leaving_the_target_segment() {
        let t = trajectory();
        let mut rng = Prng::new(2026);
        let mut varied = [false; 6];
        for i in 0..5_000 {
            let v = t.sample(20.0 + i as f64, Spo2Scale::Scale1, &mut rng);
            for (k, kind) in KINDS.iter().enumerate() {
                let x = v.get(*kind).unwrap();
                let target = INFARCTUS.get(*kind).unwrap();
                assert_eq!(
                    bands::segment(*kind, Spo2Scale::Scale1, x),
                    bands::segment(*kind, Spo2Scale::Scale1, target),
                    "{kind:?} jittered to {x}, outside the segment of {target}"
                );
                if (x - target).abs() > 1e-9 {
                    varied[k] = true;
                }
            }
        }
        assert!(varied.iter().all(|v| *v), "held values must show sensor noise: {varied:?}");
    }

    #[test]
    fn same_seed_same_series() {
        let t = trajectory();
        let (mut a, mut b) = (Prng::new(9), Prng::new(9));
        for i in 0..50 {
            assert_eq!(t.sample(i as f64, Spo2Scale::Scale1, &mut a), t.sample(i as f64, Spo2Scale::Scale1, &mut b));
        }
    }
}
