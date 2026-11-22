//! Classification boundaries of each vital: NEWS2 chart 1 bands (RCP 2017) and the telemetry alert thresholds
//! (seed clinical.alertRules). The jitter of a held value stays inside the segment of its target, so the NEWS2
//! points and the alert findings of a scenario never flicker.

use super::{Spo2Scale, VitalKind};

/// Upper-inclusive edges of the segments of a vital: a value v belongs to the first segment whose edge e ≥ v.
fn edges(kind: VitalKind, scale: Spo2Scale) -> &'static [f64] {
    match kind {
        // NEWS2 pulse 40 | 50 | 90 | 110 | 130, bradycardia < 60, tachycardia > 100.
        VitalKind::HeartRate => &[40.0, 50.0, 59.0, 90.0, 100.0, 110.0, 130.0],
        // NEWS2 respiration 8 | 11 | 20 | 24 (respiratory distress ≥ 25 or ≤ 8).
        VitalKind::RespiratoryRate => &[8.0, 11.0, 20.0, 24.0],
        // NEWS2 SpO2 scale 1: 91 | 93 | 95 (hypoxaemia ≤ 91).
        VitalKind::Spo2 if scale == Spo2Scale::Scale1 => &[91.0, 93.0, 95.0],
        // NEWS2 SpO2 scale 2: 83 | 85 | 87 | 92 | 94 | 96 (hypoxaemia ≤ 83; 93+ scores only under oxygen).
        VitalKind::Spo2 => &[83.0, 85.0, 87.0, 92.0, 94.0, 96.0],
        // NEWS2 systolic 90 | 100 | 110 | 219 (hypotension criterion of the cardiac rule ≤ 100).
        VitalKind::SystolicBp => &[90.0, 100.0, 110.0, 219.0],
        // NEWS2 temperature 35.0 | 36.0 | 38.0 | 39.0.
        VitalKind::Temperature => &[35.0, 36.0, 38.0, 39.0],
        VitalKind::DiastolicBp | VitalKind::BloodGlucose => &[],
    }
}

/// Measurement resolution of the wearable (integers, temperature to the tenth).
pub fn resolution(kind: VitalKind) -> f64 {
    if kind == VitalKind::Temperature { 0.1 } else { 1.0 }
}

/// Physiologically possible range of a measurement.
pub fn physical_bounds(kind: VitalKind) -> (f64, f64) {
    match kind {
        VitalKind::HeartRate => (25.0, 220.0),
        VitalKind::RespiratoryRate => (4.0, 60.0),
        VitalKind::Spo2 => (50.0, 100.0),
        VitalKind::SystolicBp => (60.0, 250.0),
        VitalKind::DiastolicBp => (30.0, 150.0),
        VitalKind::Temperature => (33.0, 42.0),
        VitalKind::BloodGlucose => (40.0, 500.0),
    }
}

/// Rounds to the device resolution (half away from zero) and clamps to the physical range.
pub fn round(kind: VitalKind, value: f64) -> f64 {
    let step = resolution(kind);
    let (lo, hi) = physical_bounds(kind);
    let r = (value / step).round() * step;
    // Remove binary noise of the tenth multiplication (36.800000000000004 → 36.8).
    let r = (r * 10.0).round() / 10.0;
    r.clamp(lo, hi)
}

/// Inclusive segment [lo, hi] containing `value` (rounded to the device resolution).
pub fn segment(kind: VitalKind, scale: Spo2Scale, value: f64) -> (f64, f64) {
    let v = round(kind, value);
    let step = resolution(kind);
    let (phys_lo, phys_hi) = physical_bounds(kind);
    let mut lo = phys_lo;
    for &edge in edges(kind, scale) {
        if v <= edge {
            return (lo, edge.min(phys_hi));
        }
        lo = round(kind, edge + step).max(phys_lo);
    }
    (lo, phys_hi)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segments_follow_news2_and_alert_edges() {
        assert_eq!(segment(VitalKind::HeartRate, Spo2Scale::Scale1, 132.0), (131.0, 220.0));
        assert_eq!(segment(VitalKind::HeartRate, Spo2Scale::Scale1, 125.0), (111.0, 130.0));
        assert_eq!(segment(VitalKind::HeartRate, Spo2Scale::Scale1, 74.0), (60.0, 90.0));
        assert_eq!(segment(VitalKind::HeartRate, Spo2Scale::Scale1, 98.0), (91.0, 100.0));
        assert_eq!(segment(VitalKind::RespiratoryRate, Spo2Scale::Scale1, 24.0), (21.0, 24.0));
        assert_eq!(segment(VitalKind::Spo2, Spo2Scale::Scale1, 97.0), (96.0, 100.0));
        assert_eq!(segment(VitalKind::Spo2, Spo2Scale::Scale2, 90.0), (88.0, 92.0));
        assert_eq!(segment(VitalKind::Spo2, Spo2Scale::Scale2, 82.0), (50.0, 83.0));
        assert_eq!(segment(VitalKind::SystolicBp, Spo2Scale::Scale1, 95.0), (91.0, 100.0));
        assert_eq!(segment(VitalKind::Temperature, Spo2Scale::Scale1, 37.2), (36.1, 38.0));
        assert_eq!(segment(VitalKind::DiastolicBp, Spo2Scale::Scale1, 80.0), (30.0, 150.0));
    }

    #[test]
    fn rounding_matches_the_device_resolution() {
        assert_eq!(round(VitalKind::HeartRate, 100.5), 101.0);
        assert_eq!(round(VitalKind::Temperature, 36.849), 36.8);
        assert_eq!(round(VitalKind::Spo2, 104.0), 100.0);
    }
}
