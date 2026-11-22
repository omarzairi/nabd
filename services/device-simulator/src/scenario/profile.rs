//! Scenario profiles (`scenarios/*.yaml`): onset duration, generic target used when the (patient, scenario)
//! pair is not in the seed, consciousness, oxygen and fall motion.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

use super::motion::FallProfile;
use super::{Consciousness, PartialVitals, Scenario};

/// One scenario profile.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScenarioProfile {
    pub scenario: Scenario,
    pub label: String,
    /// Duration of the progressive change towards the target.
    pub onset_seconds: f64,
    /// Generic target (absent fields keep the patient's baseline).
    #[serde(default)]
    pub generic_target: PartialVitals,
    #[serde(default)]
    pub consciousness: Consciousness,
    #[serde(default)]
    pub on_supplemental_oxygen: bool,
    /// Accelerometer fall (FALL scenario only).
    #[serde(default)]
    pub fall: Option<FallProfile>,
}

/// Errors loading the profiles.
#[derive(Debug, thiserror::Error)]
pub enum ProfileError {
    #[error("cannot read {path}: {source}")]
    Read { path: String, source: std::io::Error },
    #[error("invalid scenario profile {path}: {message}")]
    Parse { path: String, message: String },
    #[error("scenario profile missing for {0}")]
    Missing(&'static str),
}

/// The five scenario profiles.
#[derive(Clone, Debug)]
pub struct Profiles(HashMap<Scenario, ScenarioProfile>);

impl Profiles {
    /// Loads every `*.yaml` of a directory; all five scenarios must be defined.
    pub fn load_dir(dir: &Path) -> Result<Self, ProfileError> {
        let entries =
            std::fs::read_dir(dir).map_err(|e| ProfileError::Read { path: dir.display().to_string(), source: e })?;
        let mut map = HashMap::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("yaml") {
                continue;
            }
            let raw = std::fs::read_to_string(&path)
                .map_err(|e| ProfileError::Read { path: path.display().to_string(), source: e })?;
            let profile: ScenarioProfile = serde_saphyr::from_str(&raw)
                .map_err(|e| ProfileError::Parse { path: path.display().to_string(), message: e.to_string() })?;
            map.insert(profile.scenario, profile);
        }
        for s in Scenario::ALL {
            if !map.contains_key(&s) {
                return Err(ProfileError::Missing(s.as_str()));
            }
        }
        Ok(Self(map))
    }

    /// Profile of a scenario (all five are guaranteed by `load_dir`).
    pub fn get(&self, s: Scenario) -> &ScenarioProfile {
        &self.0[&s]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repository_profiles_define_the_five_scenarios() {
        let profiles = Profiles::load_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("scenarios")).unwrap();
        for s in Scenario::ALL {
            let p = profiles.get(s);
            assert_eq!(p.scenario, s);
            assert!((10.0..=60.0).contains(&p.onset_seconds), "{s:?}: onset « quelques dizaines de secondes »");
        }
        assert!(profiles.get(Scenario::Fall).fall.is_some());
        assert!(profiles.get(Scenario::Normal).generic_target == PartialVitals::default());
    }
}
