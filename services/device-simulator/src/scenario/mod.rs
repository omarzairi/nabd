//! Clinical scenarios: vital-sign trajectories and accelerometer series of the virtual wearables.
//!
//! A scenario moves every vital linearly from its current value to the scenario target in `onsetSeconds`
//! (≈ 20 s, « quelques dizaines de secondes », contracts/openapi/device-simulator.v1.yaml), then holds it with a small
//! jitter that never crosses a NEWS2 band or an alert threshold of the target, so that the end-to-end expectations
//! of contracts/seed/seed-data.yaml are reproducible (ADR 001).

pub mod bands;
pub mod motion;
pub mod prng;
pub mod profile;
pub mod vitals;

use serde::{Deserialize, Serialize};

/// Clinical scenario (contract enum `Scenario`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Scenario {
    Normal,
    CardiacEvent,
    RespiratoryDistress,
    Tachycardia,
    Fall,
}

impl Scenario {
    /// Every scenario, in contract order.
    pub const ALL: [Scenario; 5] = [
        Scenario::CardiacEvent,
        Scenario::RespiratoryDistress,
        Scenario::Tachycardia,
        Scenario::Fall,
        Scenario::Normal,
    ];

    /// Contract name, e.g. `CARDIAC_EVENT`.
    pub fn as_str(self) -> &'static str {
        match self {
            Scenario::Normal => "NORMAL",
            Scenario::CardiacEvent => "CARDIAC_EVENT",
            Scenario::RespiratoryDistress => "RESPIRATORY_DISTRESS",
            Scenario::Tachycardia => "TACHYCARDIA",
            Scenario::Fall => "FALL",
        }
    }
}

/// NEWS2 SpO2 scale of a patient.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Deserialize)]
pub enum Spo2Scale {
    #[default]
    #[serde(rename = "SCALE_1")]
    Scale1,
    #[serde(rename = "SCALE_2")]
    Scale2,
}

/// Vital-sign kind measured by a wearable (contract `VitalType`, LOINC + UCUM).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum VitalKind {
    HeartRate,
    RespiratoryRate,
    Spo2,
    SystolicBp,
    DiastolicBp,
    Temperature,
    BloodGlucose,
}

impl VitalKind {
    /// LOINC code (contracts/fhir/mapping-telemetry.md §2).
    pub fn loinc(self) -> &'static str {
        match self {
            VitalKind::HeartRate => "8867-4",
            VitalKind::RespiratoryRate => "9279-1",
            VitalKind::Spo2 => "59408-5",
            VitalKind::SystolicBp => "8480-6",
            VitalKind::DiastolicBp => "8462-4",
            VitalKind::Temperature => "8310-5",
            VitalKind::BloodGlucose => "41653-7",
        }
    }

    /// UCUM unit.
    pub fn unit(self) -> &'static str {
        match self {
            VitalKind::HeartRate | VitalKind::RespiratoryRate => "/min",
            VitalKind::Spo2 => "%",
            VitalKind::SystolicBp | VitalKind::DiastolicBp => "mm[Hg]",
            VitalKind::Temperature => "Cel",
            VitalKind::BloodGlucose => "mg/dL",
        }
    }
}

/// A complete set of vital-sign values.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vitals {
    pub heart_rate: f64,
    pub respiratory_rate: f64,
    pub spo2: f64,
    pub systolic_bp: f64,
    pub diastolic_bp: f64,
    pub temperature: f64,
    pub blood_glucose: Option<f64>,
}

/// Vital-sign values of which some may be absent (seed baselines and targets, generic scenario targets).
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartialVitals {
    pub heart_rate: Option<f64>,
    pub respiratory_rate: Option<f64>,
    pub spo2: Option<f64>,
    pub systolic_bp: Option<f64>,
    pub diastolic_bp: Option<f64>,
    pub temperature: Option<f64>,
    pub blood_glucose: Option<f64>,
}

impl Vitals {
    /// Value of one vital kind (None for an unmeasured glucose).
    pub fn get(&self, kind: VitalKind) -> Option<f64> {
        match kind {
            VitalKind::HeartRate => Some(self.heart_rate),
            VitalKind::RespiratoryRate => Some(self.respiratory_rate),
            VitalKind::Spo2 => Some(self.spo2),
            VitalKind::SystolicBp => Some(self.systolic_bp),
            VitalKind::DiastolicBp => Some(self.diastolic_bp),
            VitalKind::Temperature => Some(self.temperature),
            VitalKind::BloodGlucose => self.blood_glucose,
        }
    }

    /// Returns a copy with one vital replaced.
    pub fn with(mut self, kind: VitalKind, value: f64) -> Self {
        match kind {
            VitalKind::HeartRate => self.heart_rate = value,
            VitalKind::RespiratoryRate => self.respiratory_rate = value,
            VitalKind::Spo2 => self.spo2 = value,
            VitalKind::SystolicBp => self.systolic_bp = value,
            VitalKind::DiastolicBp => self.diastolic_bp = value,
            VitalKind::Temperature => self.temperature = value,
            VitalKind::BloodGlucose => self.blood_glucose = Some(value),
        }
        self
    }

    /// Overlays the present values of `p`.
    pub fn overlay(self, p: &PartialVitals) -> Self {
        Vitals {
            heart_rate: p.heart_rate.unwrap_or(self.heart_rate),
            respiratory_rate: p.respiratory_rate.unwrap_or(self.respiratory_rate),
            spo2: p.spo2.unwrap_or(self.spo2),
            systolic_bp: p.systolic_bp.unwrap_or(self.systolic_bp),
            diastolic_bp: p.diastolic_bp.unwrap_or(self.diastolic_bp),
            temperature: p.temperature.unwrap_or(self.temperature),
            blood_glucose: p.blood_glucose.or(self.blood_glucose),
        }
    }
}

/// Level of consciousness reported by the patient (NEWS2 « Alert » or CVPU).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Consciousness {
    #[default]
    Alert,
    Confusion,
    Voice,
    Pain,
    Unresponsive,
}
