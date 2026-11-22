// Package platform holds the technical glue of the service: configuration from the environment, seed loading,
// JSON logs, OpenTelemetry and metrics.
package platform

import (
	"os"
	"strings"
	"time"
)

// Config is read from the environment variables of deploy/compose/compose.yaml (defaults for local runs).
type Config struct {
	GRPCPort        string
	HTTPPort        string
	DatabaseURL     string   // empty: in-memory store (local runs only)
	KafkaBootstrap  []string // empty: no publication (outbox kept)
	Issuer          string
	JWKSURL         string
	Audience        string
	DeviceClientIDs []string
	SeedDataPath    string
	LogLevel        string
	BatchInterval   time.Duration
	VitalsRetention time.Duration
	ShutdownTimeout time.Duration
	OTelDisabled    bool
	OTLPEndpointSet bool
	ServiceName     string
	ServiceVersion  string
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envDuration(key string, fallback time.Duration) time.Duration {
	if v, err := time.ParseDuration(os.Getenv(key)); err == nil && v > 0 {
		return v
	}
	return fallback
}

func list(v string) []string {
	var out []string
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// LoadConfig reads the configuration.
func LoadConfig() Config {
	return Config{
		GRPCPort:        env("GRPC_PORT", "9090"),
		HTTPPort:        env("HTTP_PORT", "8084"),
		DatabaseURL:     env("DATABASE_URL", ""),
		KafkaBootstrap:  list(env("KAFKA_BOOTSTRAP", "")),
		Issuer:          env("KEYCLOAK_ISSUER", "http://localhost:8000/auth/realms/nabd"),
		JWKSURL:         env("KEYCLOAK_JWKS_URL", "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs"),
		Audience:        env("KEYCLOAK_AUDIENCE", "nabd-api"),
		DeviceClientIDs: list(env("DEVICE_CLIENT_IDS", "svc-simulator")),
		SeedDataPath:    env("SEED_DATA_PATH", "/app/seed-data.yaml"),
		LogLevel:        env("LOG_LEVEL", "info"),
		BatchInterval:   envDuration("VITALS_BATCH_INTERVAL", 5*time.Second),
		VitalsRetention: envDuration("VITALS_RETENTION", 24*time.Hour),
		ShutdownTimeout: envDuration("SHUTDOWN_TIMEOUT", 10*time.Second),
		OTelDisabled:    strings.EqualFold(env("OTEL_SDK_DISABLED", "false"), "true"),
		OTLPEndpointSet: env("OTEL_EXPORTER_OTLP_ENDPOINT", "") != "",
		ServiceName:     env("OTEL_SERVICE_NAME", "telemetry"),
		ServiceVersion:  env("SERVICE_VERSION", "1.0.0"),
	}
}
