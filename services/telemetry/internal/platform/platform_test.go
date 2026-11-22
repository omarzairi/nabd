package platform_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/platform"
)

const seedPath = "../../../../contracts/seed/seed-data.yaml"

func TestSeedPairsTheSixDevicesAndAppliesTheAlertRules(t *testing.T) {
	cfg := app.DefaultIngestConfig()
	cfg.Rules.PersistenceSamples = 99 // must be overridden by the seed
	seed, err := platform.LoadSeed(seedPath, &cfg)
	if err != nil {
		t.Fatal(err)
	}
	if len(seed.Profiles) != 6 {
		t.Fatalf("got %d profiles, want 6", len(seed.Profiles))
	}
	byDevice := map[string]domain.PatientProfile{}
	for _, p := range seed.Profiles {
		byDevice[p.DeviceID] = p
	}
	if p := byDevice["NBD-DEV-0002"]; p.PatientID != "0190a000-0000-7000-8000-000000000002" || p.Spo2Scale != domain.Spo2Scale2 {
		t.Errorf("Fatma Trabelsi (BPCO) must be on SpO2 scale 2: %+v", p)
	}
	if p := byDevice["NBD-DEV-0001"]; p.Spo2Scale != domain.Spo2Scale1 {
		t.Errorf("profile 1 = %+v", p)
	}
	if cfg.Rules.PersistenceSamples != 3 || cfg.Rules.HysteresisPercent != 5 || cfg.Rules.TachycardiaAboveBpm != 100 {
		t.Errorf("rules = %+v", cfg.Rules)
	}
	if cfg.Fall.ImpactAtLeastG != 3.5 || cfg.Fall.Immobility != 30*time.Second || cfg.Fall.FreeFallMin != 100*time.Millisecond {
		t.Errorf("fall = %+v", cfg.Fall)
	}
}

func TestSeedRejectsAnInconsistentPairing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "seed.yaml")
	data := "devices:\n  - {id: NBD-DEV-0001, patientId: 0190a000-0000-7000-8000-000000000002}\n" +
		"patients:\n  - id: 0190a000-0000-7000-8000-000000000001\n    monitoring: {deviceId: NBD-DEV-0001, spo2Scale: SCALE_1}\n"
	if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := app.DefaultIngestConfig()
	if _, err := platform.LoadSeed(path, &cfg); err == nil {
		t.Error("a device paired with another patient must be rejected")
	}
}

func TestLogLinesFollowThePlatformConvention(t *testing.T) {
	var buf bytes.Buffer
	log := platform.NewLogger(&buf, "telemetry", "info")
	log.InfoContext(context.Background(), "alert raised", "correlation_id", "0190a000-0000-7000-8005-000000000001")
	log.Info("device session opened")
	log.Debug("hidden")
	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("got %d lines: %s", len(lines), buf.String())
	}
	for _, line := range lines {
		var rec map[string]any
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatal(err)
		}
		for _, k := range []string{"timestamp", "level", "service", "trace_id", "span_id", "correlation_id", "message"} {
			if _, ok := rec[k]; !ok {
				t.Errorf("missing %q in %s", k, line)
			}
		}
		if rec["service"] != "telemetry" {
			t.Errorf("service = %v", rec["service"])
		}
	}
	var first map[string]any
	_ = json.Unmarshal([]byte(lines[0]), &first)
	if first["correlation_id"] != "0190a000-0000-7000-8005-000000000001" {
		t.Errorf("correlation_id = %v", first["correlation_id"])
	}
}
