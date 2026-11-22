package platform

import (
	"fmt"
	"os"
	"time"

	"go.yaml.in/yaml/v3"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// seedFile is the subset of contracts/seed/seed-data.yaml used by telemetry.
type seedFile struct {
	Devices []struct {
		ID        string `yaml:"id"`
		PatientID string `yaml:"patientId"`
	} `yaml:"devices"`
	Patients []struct {
		ID         string `yaml:"id"`
		Monitoring struct {
			DeviceID             string `yaml:"deviceId"`
			Spo2Scale            string `yaml:"spo2Scale"`
			OnSupplementalOxygen bool   `yaml:"onSupplementalOxygen"`
		} `yaml:"monitoring"`
	} `yaml:"patients"`
	Clinical struct {
		AlertRules struct {
			PersistenceSamples  int     `yaml:"persistenceSamples"`
			HysteresisPercent   float64 `yaml:"hysteresisPercent"`
			TachycardiaAboveBpm float64 `yaml:"tachycardiaAboveBpm"`
			BradycardiaBelowBpm float64 `yaml:"bradycardiaBelowBpm"`
			Fall                struct {
				FreeFallBelowG      float64 `yaml:"freeFallBelowG"`
				FreeFallMinMs       int     `yaml:"freeFallMinMs"`
				ImpactAtLeastG      float64 `yaml:"impactAtLeastG"`
				ImmobilitySeconds   int     `yaml:"immobilitySeconds"`
				CancelWindowSeconds int     `yaml:"cancelWindowSeconds"`
			} `yaml:"fall"`
		} `yaml:"alertRules"`
	} `yaml:"clinical"`
}

// Seed is the reference data telemetry needs: device ↔ patient pairing, SpO2 scales, alert rule parameters.
type Seed struct {
	Profiles []domain.PatientProfile
}

// LoadSeed reads the seed file and applies its alert rules to cfg. The data are kept in memory (pairing table):
// telemetry stores no copy of the reference data, so loading is naturally idempotent.
func LoadSeed(path string, cfg *app.IngestConfig) (Seed, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return Seed{}, fmt.Errorf("seed data: %w", err)
	}
	var f seedFile
	if err := yaml.Unmarshal(raw, &f); err != nil {
		return Seed{}, fmt.Errorf("seed data: %w", err)
	}
	pairing := make(map[string]string, len(f.Devices))
	for _, d := range f.Devices {
		pairing[d.ID] = d.PatientID
	}
	var seed Seed
	for _, p := range f.Patients {
		m := p.Monitoring
		if m.DeviceID == "" {
			continue
		}
		if owner, ok := pairing[m.DeviceID]; !ok || owner != p.ID {
			return Seed{}, fmt.Errorf("seed data: device %s is not paired with patient %s", m.DeviceID, p.ID)
		}
		scale := domain.Spo2Scale1
		if m.Spo2Scale == "SCALE_2" {
			scale = domain.Spo2Scale2
		}
		seed.Profiles = append(seed.Profiles, domain.PatientProfile{PatientID: p.ID, DeviceID: m.DeviceID, Spo2Scale: scale,
			OnSupplementalOxygen: m.OnSupplementalOxygen})
	}

	r := f.Clinical.AlertRules
	if r.PersistenceSamples > 0 {
		cfg.Rules.PersistenceSamples = r.PersistenceSamples
	}
	if r.HysteresisPercent > 0 {
		cfg.Rules.HysteresisPercent = r.HysteresisPercent
	}
	if r.TachycardiaAboveBpm > 0 {
		cfg.Rules.TachycardiaAboveBpm = r.TachycardiaAboveBpm
	}
	if r.BradycardiaBelowBpm > 0 {
		cfg.Rules.BradycardiaBelowBpm = r.BradycardiaBelowBpm
	}
	if fall := r.Fall; fall.ImpactAtLeastG > 0 {
		cfg.Fall.FreeFallBelowG = fall.FreeFallBelowG
		cfg.Fall.FreeFallMin = time.Duration(fall.FreeFallMinMs) * time.Millisecond
		cfg.Fall.ImpactAtLeastG = fall.ImpactAtLeastG
		cfg.Fall.Immobility = time.Duration(fall.ImmobilitySeconds) * time.Second
		cfg.Fall.CancelWindow = time.Duration(fall.CancelWindowSeconds) * time.Second
	}
	return seed, nil
}
