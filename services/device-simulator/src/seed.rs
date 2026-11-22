//! Reference data of the simulator, read from `contracts/seed/seed-data.yaml` (SEED_DATA_PATH): devices, patients'
//! monitoring baselines and the demonstration scenarios.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

use crate::scenario::motion::FallProfile;
use crate::scenario::{Consciousness, PartialVitals, Scenario, Spo2Scale, VitalKind, Vitals};

/// Errors loading the seed.
#[derive(Debug, thiserror::Error)]
pub enum SeedError {
    #[error("cannot read the seed data {path}: {source}")]
    Read { path: String, source: std::io::Error },
    #[error("invalid seed data: {0}")]
    Parse(String),
    #[error("seed data: {0}")]
    Inconsistent(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedFile {
    devices: Vec<RawDevice>,
    patients: Vec<RawPatient>,
    #[serde(default)]
    scenarios: Vec<RawScenario>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDevice {
    id: String,
    patient_id: String,
    model: String,
    firmware_version: String,
    sampling_interval_ms: u32,
    has_accelerometer: bool,
    capabilities: Vec<VitalKind>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPatient {
    id: String,
    monitoring: RawMonitoring,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMonitoring {
    device_id: String,
    #[serde(default)]
    spo2_scale: Spo2Scale,
    #[serde(default)]
    on_supplemental_oxygen: bool,
    baseline: PartialVitals,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTarget {
    heart_rate: Option<f64>,
    respiratory_rate: Option<f64>,
    spo2: Option<f64>,
    systolic_bp: Option<f64>,
    diastolic_bp: Option<f64>,
    temperature: Option<f64>,
    blood_glucose: Option<f64>,
    consciousness: Option<Consciousness>,
    on_supplemental_oxygen: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawExpected {
    news2_total: Option<u32>,
    alert_type: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawScenario {
    id: String,
    simulator_scenario: Scenario,
    patient_id: String,
    target: RawTarget,
    motion: Option<FallProfile>,
    expected: Option<RawExpected>,
}

/// The target of a (patient, scenario) pair of the seed.
#[derive(Clone, Debug, PartialEq)]
pub struct SeedTarget {
    pub id: String,
    pub vitals: PartialVitals,
    pub consciousness: Option<Consciousness>,
    pub on_supplemental_oxygen: Option<bool>,
    pub fall: Option<FallProfile>,
    pub expected_news2_total: Option<u32>,
    pub expected_alert_type: Option<String>,
}

/// One virtual wearable and the patient wearing it.
#[derive(Clone, Debug, PartialEq)]
pub struct DeviceSpec {
    pub device_id: String,
    pub patient_id: String,
    pub model: String,
    pub firmware_version: String,
    pub sampling_interval_ms: u32,
    pub has_accelerometer: bool,
    pub capabilities: Vec<VitalKind>,
    pub spo2_scale: Spo2Scale,
    pub on_supplemental_oxygen: bool,
    pub baseline: Vitals,
    pub targets: HashMap<Scenario, SeedTarget>,
}

/// Loads the devices of the seed file.
pub fn load(path: &Path) -> Result<Vec<DeviceSpec>, SeedError> {
    let raw = std::fs::read_to_string(path).map_err(|e| SeedError::Read { path: path.display().to_string(), source: e })?;
    parse(&raw)
}

/// Parses seed data.
pub fn parse(raw: &str) -> Result<Vec<DeviceSpec>, SeedError> {
    let seed: SeedFile = serde_saphyr::from_str(raw).map_err(|e| SeedError::Parse(e.to_string()))?;
    let mut specs = Vec::with_capacity(seed.devices.len());
    for d in seed.devices {
        let patient = seed
            .patients
            .iter()
            .find(|p| p.id == d.patient_id)
            .ok_or_else(|| SeedError::Inconsistent(format!("device {} worn by unknown patient {}", d.id, d.patient_id)))?;
        if patient.monitoring.device_id != d.id {
            return Err(SeedError::Inconsistent(format!("patient {} is not monitored by {}", patient.id, d.id)));
        }
        let b = patient.monitoring.baseline;
        let baseline = Vitals {
            heart_rate: b.heart_rate.ok_or_else(|| SeedError::Inconsistent(format!("{}: baseline heartRate", d.id)))?,
            respiratory_rate: b.respiratory_rate.unwrap_or(16.0),
            spo2: b.spo2.unwrap_or(97.0),
            systolic_bp: b.systolic_bp.unwrap_or(120.0),
            diastolic_bp: b.diastolic_bp.unwrap_or(80.0),
            temperature: b.temperature.unwrap_or(36.8),
            blood_glucose: b.blood_glucose.filter(|_| d.capabilities.contains(&VitalKind::BloodGlucose)),
        };
        let targets = seed
            .scenarios
            .iter()
            .filter(|s| s.patient_id == d.patient_id)
            .map(|s| {
                let t = &s.target;
                (
                    s.simulator_scenario,
                    SeedTarget {
                        id: s.id.clone(),
                        vitals: PartialVitals {
                            heart_rate: t.heart_rate,
                            respiratory_rate: t.respiratory_rate,
                            spo2: t.spo2,
                            systolic_bp: t.systolic_bp,
                            diastolic_bp: t.diastolic_bp,
                            temperature: t.temperature,
                            blood_glucose: t.blood_glucose,
                        },
                        consciousness: t.consciousness,
                        on_supplemental_oxygen: t.on_supplemental_oxygen,
                        fall: s.motion,
                        expected_news2_total: s.expected.as_ref().and_then(|e| e.news2_total),
                        expected_alert_type: s.expected.as_ref().and_then(|e| e.alert_type.clone()),
                    },
                )
            })
            .collect();
        specs.push(DeviceSpec {
            device_id: d.id,
            patient_id: d.patient_id,
            model: d.model,
            firmware_version: d.firmware_version,
            sampling_interval_ms: d.sampling_interval_ms,
            has_accelerometer: d.has_accelerometer,
            capabilities: d.capabilities,
            spo2_scale: patient.monitoring.spo2_scale,
            on_supplemental_oxygen: patient.monitoring.on_supplemental_oxygen,
            baseline,
            targets,
        });
    }
    Ok(specs)
}
