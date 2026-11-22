// Package config reads the service configuration from the environment. The variable names are
// those of the `care-orchestrator` block of deploy/compose/compose.yaml; every variable has a
// default suited to a local run against services published on localhost.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is the runtime configuration.
type Config struct {
	ServiceName string // OTEL_SERVICE_NAME
	HTTPPort    int    // HTTP_PORT

	TemporalAddress   string // TEMPORAL_ADDRESS
	TemporalNamespace string // TEMPORAL_NAMESPACE
	TemporalTaskQueue string // TEMPORAL_TASK_QUEUE

	KafkaBootstrap []string // KAFKA_BOOTSTRAP (comma-separated)

	CoverageGRPCAddress string // COVERAGE_GRPC_ADDRESS
	PortalBaseURL       string // PORTAL_BASE_URL
	DashboardGraphQLURL string // DASHBOARD_GRAPHQL_URL
	AICopilotURL        string // AI_COPILOT_URL

	// EscalationTimeout overrides the reference-data delay when ESCALATION_TIMEOUT is set (0 = use
	// the reference data).
	EscalationTimeout time.Duration
	BriefingTimeout   time.Duration // AI_BRIEFING_TIMEOUT
	// AlertMaxAge is the oldest alert (raisedAt) that still starts a process (ALERT_MAX_AGE).
	AlertMaxAge time.Duration

	KeycloakTokenURL     string // KEYCLOAK_TOKEN_URL
	KeycloakClientID     string // KEYCLOAK_CLIENT_ID
	KeycloakClientSecret string // KEYCLOAK_CLIENT_SECRET (never logged)

	SeedDataPath  string // SEED_DATA_PATH
	PseudonymSalt string // PSEUDONYM_SALT (never logged)
	LogLevel      string // LOG_LEVEL
	OTelDisabled  bool   // OTEL_SDK_DISABLED
}

// Load reads and validates the configuration.
func Load() (Config, error) {
	return load(os.Getenv)
}

func load(getenv func(string) string) (Config, error) {
	get := func(key, fallback string) string {
		if value := strings.TrimSpace(getenv(key)); value != "" {
			return value
		}
		return fallback
	}
	var errs []error
	duration := func(key string, fallback time.Duration) time.Duration {
		raw := strings.TrimSpace(getenv(key))
		if raw == "" {
			return fallback
		}
		value, err := time.ParseDuration(raw)
		if err != nil || value <= 0 {
			errs = append(errs, fmt.Errorf("%s: positive duration expected (e.g. 2m), got %q", key, raw))
			return fallback
		}
		return value
	}

	cfg := Config{
		ServiceName:          get("OTEL_SERVICE_NAME", "care-orchestrator"),
		TemporalAddress:      get("TEMPORAL_ADDRESS", "localhost:7233"),
		TemporalNamespace:    get("TEMPORAL_NAMESPACE", "nabd"),
		TemporalTaskQueue:    get("TEMPORAL_TASK_QUEUE", "emergency-care"),
		CoverageGRPCAddress:  get("COVERAGE_GRPC_ADDRESS", "localhost:9082"),
		PortalBaseURL:        get("PORTAL_BASE_URL", "http://localhost:8083/api/v1"),
		DashboardGraphQLURL:  get("DASHBOARD_GRAPHQL_URL", "http://localhost:4000/graphql"),
		AICopilotURL:         get("AI_COPILOT_URL", "http://localhost:8086"),
		EscalationTimeout:    duration("ESCALATION_TIMEOUT", 0),
		BriefingTimeout:      duration("AI_BRIEFING_TIMEOUT", 10*time.Second),
		AlertMaxAge:          duration("ALERT_MAX_AGE", 24*time.Hour),
		KeycloakTokenURL:     get("KEYCLOAK_TOKEN_URL", "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token"),
		KeycloakClientID:     get("KEYCLOAK_CLIENT_ID", "svc-orchestrator"),
		KeycloakClientSecret: getenv("KEYCLOAK_CLIENT_SECRET"),
		SeedDataPath:         get("SEED_DATA_PATH", "/app/seed/seed-data.yaml"),
		PseudonymSalt:        get("PSEUDONYM_SALT", "nabd-dev-pseudonym-salt"),
		LogLevel:             get("LOG_LEVEL", "info"),
		OTelDisabled:         strings.EqualFold(get("OTEL_SDK_DISABLED", "false"), "true"),
	}

	port, err := strconv.Atoi(get("HTTP_PORT", "8085"))
	if err != nil || port < 1 || port > 65535 {
		errs = append(errs, fmt.Errorf("HTTP_PORT: TCP port expected, got %q", getenv("HTTP_PORT")))
	}
	cfg.HTTPPort = port

	for _, broker := range strings.Split(get("KAFKA_BOOTSTRAP", "localhost:9092"), ",") {
		if broker = strings.TrimSpace(broker); broker != "" {
			cfg.KafkaBootstrap = append(cfg.KafkaBootstrap, broker)
		}
	}
	if cfg.KeycloakClientSecret == "" {
		errs = append(errs, errors.New("KEYCLOAK_CLIENT_SECRET: required (client-credentials secret of svc-orchestrator)"))
	}
	return cfg, errors.Join(errs...)
}
