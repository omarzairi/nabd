//! The fleet of virtual wearables: per-device scenario state shared by the gRPC sessions and the control API.

use std::sync::{Arc, Mutex, MutexGuard};

use chrono::{DateTime, Utc};
use serde::Serialize;

use crate::scenario::motion::{self, FallProfile};
use crate::scenario::prng::Prng;
use crate::scenario::profile::Profiles;
use crate::scenario::vitals::Trajectory;
use crate::scenario::{Consciousness, Scenario, VitalKind, Vitals};
use crate::seed::DeviceSpec;

/// What the patient's body does now.
#[derive(Clone, Debug)]
struct Active {
    scenario: Scenario,
    started_at: DateTime<Utc>,
    trajectory: Trajectory,
    fall: Option<FallProfile>,
    consciousness: Consciousness,
    on_oxygen: bool,
}

/// Mutable state of one device.
#[derive(Debug)]
pub struct DeviceState {
    active: Active,
    rng: Prng,
    pub connected: bool,
    pub sampling_interval_ms: u32,
    /// End of an IncreaseSamplingRate period (None = nominal period).
    pub boost_until: Option<DateTime<Utc>>,
    pub last_sample_at: Option<DateTime<Utc>>,
}

/// One virtual wearable.
#[derive(Debug)]
pub struct DeviceHandle {
    pub spec: DeviceSpec,
    state: Mutex<DeviceState>,
}

/// Scenario in progress (contract `ScenarioState`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioView {
    pub patient_id: String,
    pub device_id: String,
    pub scenario: Scenario,
    pub started_at: DateTime<Utc>,
}

/// A device as listed by the control API (contract `Device`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceView {
    pub device_id: String,
    pub patient_id: String,
    pub model: String,
    pub firmware_version: String,
    pub capabilities: Vec<VitalKind>,
    pub connected: bool,
    pub sampling_interval_ms: u32,
    pub active_scenario: Scenario,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_sample_at: Option<DateTime<Utc>>,
}

/// Measurement of one tick.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reading {
    pub vitals: Vitals,
    pub on_oxygen: bool,
}

fn elapsed_s(since: DateTime<Utc>, now: DateTime<Utc>) -> f64 {
    (now - since).num_milliseconds().max(0) as f64 / 1000.0
}

impl DeviceHandle {
    /// A device at its NORMAL scenario since `now`.
    pub fn new(spec: DeviceSpec, profiles: &Profiles, now: DateTime<Utc>, seed: u64) -> Self {
        let active = resolve(&spec, profiles, Scenario::Normal, spec.baseline, now);
        let state = DeviceState {
            active,
            rng: Prng::new(seed),
            connected: false,
            sampling_interval_ms: spec.sampling_interval_ms,
            boost_until: None,
            last_sample_at: None,
        };
        Self { spec, state: Mutex::new(state) }
    }

    /// Locks the state (a poisoned lock is recovered: the state stays usable).
    pub fn state(&self) -> MutexGuard<'_, DeviceState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Switches scenario. Idempotent: requesting the scenario in progress does not restart it.
    pub fn start_scenario(&self, scenario: Scenario, profiles: &Profiles, now: DateTime<Utc>) -> ScenarioView {
        let mut st = self.state();
        if st.active.scenario != scenario {
            // Continuity: the new trajectory starts from where the body is now.
            let current = st.active.trajectory.exact(elapsed_s(st.active.started_at, now));
            st.active = resolve(&self.spec, profiles, scenario, current, now);
        }
        self.view(&st)
    }

    fn view(&self, st: &DeviceState) -> ScenarioView {
        ScenarioView {
            patient_id: self.spec.patient_id.clone(),
            device_id: self.spec.device_id.clone(),
            scenario: st.active.scenario,
            started_at: st.active.started_at,
        }
    }

    /// Current scenario.
    pub fn scenario(&self) -> ScenarioView {
        let st = self.state();
        self.view(&st)
    }

    /// Device listing.
    pub fn device_view(&self) -> DeviceView {
        let st = self.state();
        DeviceView {
            device_id: self.spec.device_id.clone(),
            patient_id: self.spec.patient_id.clone(),
            model: self.spec.model.clone(),
            firmware_version: self.spec.firmware_version.clone(),
            capabilities: self.spec.capabilities.clone(),
            connected: st.connected,
            sampling_interval_ms: st.sampling_interval_ms,
            active_scenario: st.active.scenario,
            last_sample_at: st.last_sample_at,
        }
    }

    /// Measures the vitals at `now` (rounded, jittered once the target is reached).
    pub fn read_vitals(&self, now: DateTime<Utc>) -> Reading {
        let mut st = self.state();
        let elapsed = elapsed_s(st.active.started_at, now);
        let trajectory = st.active.trajectory;
        let vitals = trajectory.sample(elapsed, self.spec.spo2_scale, &mut st.rng);
        st.last_sample_at = Some(now);
        Reading { vitals, on_oxygen: st.active.on_oxygen }
    }

    /// Accelerometer sample at `now`, in g.
    pub fn read_motion(&self, now: DateTime<Utc>) -> [f64; 3] {
        let mut st = self.state();
        let elapsed = elapsed_s(st.active.started_at, now);
        let fall = st.active.fall;
        motion::acceleration(fall.as_ref(), elapsed, &mut st.rng)
    }

    /// Level of consciousness the patient reports.
    pub fn consciousness(&self) -> Consciousness {
        self.state().active.consciousness
    }

    /// Applies IncreaseSamplingRate.
    pub fn boost(&self, interval_ms: u32, until: DateTime<Utc>) {
        let mut st = self.state();
        st.sampling_interval_ms = interval_ms;
        st.boost_until = Some(until);
    }

    /// Applies RestoreSamplingRate (or the end of a boost).
    pub fn restore_sampling(&self) {
        let mut st = self.state();
        st.sampling_interval_ms = self.spec.sampling_interval_ms;
        st.boost_until = None;
    }

    /// Current sampling period, reverting to the nominal one when a boost expired.
    pub fn sampling_interval_ms(&self, now: DateTime<Utc>) -> u32 {
        let mut st = self.state();
        if st.boost_until.is_some_and(|until| now >= until) {
            st.sampling_interval_ms = self.spec.sampling_interval_ms;
            st.boost_until = None;
        }
        st.sampling_interval_ms
    }

    /// Records the gRPC stream state.
    pub fn set_connected(&self, connected: bool) {
        self.state().connected = connected;
    }
}

/// Resolves the target of a scenario: the seed target when the (patient, scenario) pair exists, otherwise the
/// generic profile; absent values keep the baseline.
fn resolve(spec: &DeviceSpec, profiles: &Profiles, scenario: Scenario, from: Vitals, now: DateTime<Utc>) -> Active {
    let profile = profiles.get(scenario);
    let seed = spec.targets.get(&scenario);
    let target = match seed {
        Some(t) => spec.baseline.overlay(&t.vitals),
        None if scenario == Scenario::Normal => spec.baseline,
        None => spec.baseline.overlay(&profile.generic_target),
    };
    Active {
        scenario,
        started_at: now,
        trajectory: Trajectory { from, target, onset_s: profile.onset_seconds },
        fall: seed.and_then(|t| t.fall).or(profile.fall),
        consciousness: seed.and_then(|t| t.consciousness).unwrap_or(profile.consciousness),
        on_oxygen: seed
            .and_then(|t| t.on_supplemental_oxygen)
            .unwrap_or(profile.on_supplemental_oxygen || spec.on_supplemental_oxygen),
    }
}

/// Every simulated device.
#[derive(Debug)]
pub struct Fleet {
    pub devices: Vec<Arc<DeviceHandle>>,
    pub profiles: Profiles,
}

impl Fleet {
    /// Builds the fleet at NORMAL.
    pub fn new(specs: Vec<DeviceSpec>, profiles: Profiles, now: DateTime<Utc>) -> Self {
        let devices = specs
            .into_iter()
            .enumerate()
            .map(|(i, spec)| Arc::new(DeviceHandle::new(spec, &profiles, now, 0x5EED + i as u64)))
            .collect();
        Self { devices, profiles }
    }

    /// Device of a patient.
    pub fn by_patient(&self, patient_id: &str) -> Option<&Arc<DeviceHandle>> {
        self.devices.iter().find(|d| d.spec.patient_id == patient_id)
    }

    /// True when every device has its stream open.
    pub fn all_connected(&self) -> bool {
        !self.devices.is_empty() && self.devices.iter().all(|d| d.state().connected)
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use chrono::{Duration, TimeZone};

    use super::*;
    use crate::scenario::Spo2Scale;
    use crate::scenario::bands;

    fn fleet() -> Fleet {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let specs = crate::seed::load(&root.join("../../contracts/seed/seed-data.yaml")).unwrap();
        let profiles = Profiles::load_dir(&root.join("scenarios")).unwrap();
        Fleet::new(specs, profiles, t0())
    }

    fn t0() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 17, 10, 0, 0).unwrap()
    }

    /// Independent NEWS2 oracle (RCP chart 1) for the contract expectations.
    fn news2(v: &Vitals, scale: Spo2Scale, oxygen: bool) -> u32 {
        let rr = match v.respiratory_rate {
            r if r <= 8.0 => 3,
            r if r <= 11.0 => 1,
            r if r <= 20.0 => 0,
            r if r <= 24.0 => 2,
            _ => 3,
        };
        let spo2 = match scale {
            Spo2Scale::Scale1 => match v.spo2 {
                s if s <= 91.0 => 3,
                s if s <= 93.0 => 2,
                s if s <= 95.0 => 1,
                _ => 0,
            },
            Spo2Scale::Scale2 => match v.spo2 {
                s if s <= 83.0 => 3,
                s if s <= 85.0 => 2,
                s if s <= 87.0 => 1,
                s if s <= 92.0 || !oxygen => 0,
                s if s <= 94.0 => 1,
                s if s <= 96.0 => 2,
                _ => 3,
            },
        };
        let o2 = if oxygen { 2 } else { 0 };
        let sbp = match v.systolic_bp {
            s if s <= 90.0 => 3,
            s if s <= 100.0 => 2,
            s if s <= 110.0 => 1,
            s if s <= 219.0 => 0,
            _ => 3,
        };
        let pulse = match v.heart_rate {
            p if p <= 40.0 => 3,
            p if p <= 50.0 => 1,
            p if p <= 90.0 => 0,
            p if p <= 110.0 => 1,
            p if p <= 130.0 => 2,
            _ => 3,
        };
        let temp = match v.temperature {
            t if t <= 35.0 => 3,
            t if t <= 36.0 => 1,
            t if t <= 38.0 => 0,
            t if t <= 39.0 => 1,
            _ => 2,
        };
        rr + spo2 + o2 + sbp + pulse + temp
    }

    #[test]
    fn seed_scenarios_reproduce_their_expected_news2_and_alert_conditions() {
        let fleet = fleet();
        let mut checked = 0;
        for device in &fleet.devices {
            for (scenario, target) in device.spec.targets.clone() {
                device.start_scenario(Scenario::Normal, &fleet.profiles, t0());
                let start = t0() + Duration::seconds(1);
                device.start_scenario(scenario, &fleet.profiles, start);
                for i in 0..200 {
                    let r = device.read_vitals(start + Duration::seconds(21 + i));
                    if let Some(expected) = target.expected_news2_total {
                        assert_eq!(
                            news2(&r.vitals, device.spec.spo2_scale, r.on_oxygen),
                            expected,
                            "{}: held vitals {:?}",
                            target.id,
                            r.vitals
                        );
                    }
                    let v = r.vitals;
                    match target.expected_alert_type.as_deref() {
                        Some("SUSPECTED_CARDIAC_EVENT") => {
                            assert!(v.heart_rate > 100.0 && v.systolic_bp <= 100.0 && v.spo2 <= 95.0)
                        }
                        Some("RESPIRATORY_DISTRESS") => assert!(v.respiratory_rate >= 25.0 && v.systolic_bp > 100.0),
                        Some("TACHYCARDIA") => {
                            assert!(v.heart_rate > 100.0 && v.respiratory_rate < 25.0 && v.systolic_bp > 100.0)
                        }
                        _ => assert!(
                            v.heart_rate >= 60.0 && v.heart_rate <= 100.0 && v.respiratory_rate < 25.0,
                            "{}: {v:?}",
                            target.id
                        ),
                    }
                }
                checked += 1;
            }
        }
        assert_eq!(checked, 6, "the six seed scenarios");
    }

    #[test]
    fn every_scenario_stays_physiologically_plausible_for_every_patient() {
        let fleet = fleet();
        for device in &fleet.devices {
            for scenario in Scenario::ALL {
                device.start_scenario(Scenario::Normal, &fleet.profiles, t0());
                device.start_scenario(scenario, &fleet.profiles, t0() + Duration::seconds(1));
                for i in 0..120 {
                    let v = device.read_vitals(t0() + Duration::milliseconds(1000 + 500 * i)).vitals;
                    let ok = (30.0..=200.0).contains(&v.heart_rate)
                        && (6.0..=45.0).contains(&v.respiratory_rate)
                        && (70.0..=100.0).contains(&v.spo2)
                        && (70.0..=220.0).contains(&v.systolic_bp)
                        && (40.0..=130.0).contains(&v.diastolic_bp)
                        && v.systolic_bp - v.diastolic_bp >= 20.0
                        && (34.0..=41.0).contains(&v.temperature)
                        && v.blood_glucose.is_none_or(|g| (60.0..=300.0).contains(&g));
                    assert!(ok, "{} {scenario:?}: implausible {v:?}", device.spec.device_id);
                    for kind in [VitalKind::HeartRate, VitalKind::Temperature] {
                        let x = v.get(kind).unwrap();
                        assert_eq!(x, bands::round(kind, x));
                    }
                }
            }
        }
    }

    #[test]
    fn start_scenario_is_idempotent_and_continuous() {
        let fleet = fleet();
        let device = fleet.by_patient("0190a000-0000-7000-8000-000000000001").unwrap();
        let first = device.start_scenario(Scenario::CardiacEvent, &fleet.profiles, t0() + Duration::seconds(5));
        let again = device.start_scenario(Scenario::CardiacEvent, &fleet.profiles, t0() + Duration::seconds(30));
        assert_eq!(first, again, "requesting the scenario in progress must not restart it");
        // Halfway through the onset, NORMAL starts from the current values, not from the baseline.
        device.start_scenario(Scenario::Normal, &fleet.profiles, t0() + Duration::seconds(15));
        let hr = device.read_vitals(t0() + Duration::seconds(15)).vitals.heart_rate;
        assert!((100.0..=106.0).contains(&hr), "continuity: HR {hr} should be about 103");
        assert!(fleet.by_patient("unknown").is_none());
    }

    #[test]
    fn sampling_boost_expires() {
        let fleet = fleet();
        let device = &fleet.devices[0];
        assert_eq!(device.sampling_interval_ms(t0()), 5000);
        device.boost(1000, t0() + Duration::minutes(30));
        assert_eq!(device.sampling_interval_ms(t0() + Duration::minutes(29)), 1000);
        assert_eq!(device.sampling_interval_ms(t0() + Duration::minutes(31)), 5000);
        device.boost(2000, t0() + Duration::minutes(30));
        device.restore_sampling();
        assert_eq!(device.sampling_interval_ms(t0()), 5000);
    }
}
