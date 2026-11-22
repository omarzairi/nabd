package config

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestLoad_ComposeEnvironment(t *testing.T) {
	cfg, err := load(env(map[string]string{
		"OTEL_SERVICE_NAME":      "care-orchestrator",
		"HTTP_PORT":              "8085",
		"TEMPORAL_ADDRESS":       "temporal:7233",
		"TEMPORAL_NAMESPACE":     "nabd",
		"TEMPORAL_TASK_QUEUE":    "emergency-care",
		"KAFKA_BOOTSTRAP":        "kafka:9092, kafka-2:9092",
		"COVERAGE_GRPC_ADDRESS":  "integration-hub:9082",
		"PORTAL_BASE_URL":        "http://patient-portal:8083/api/v1",
		"DASHBOARD_GRAPHQL_URL":  "http://clinical-dashboard:4000/graphql",
		"AI_COPILOT_URL":         "http://ai-copilot:8086",
		"ESCALATION_TIMEOUT":     "2m",
		"KEYCLOAK_CLIENT_ID":     "svc-orchestrator",
		"KEYCLOAK_CLIENT_SECRET": "s3cret",
		"KEYCLOAK_TOKEN_URL":     "http://keycloak:8080/auth/realms/nabd/protocol/openid-connect/token",
		"OTEL_SDK_DISABLED":      "true",
	}))
	require.NoError(t, err)

	assert.Equal(t, 8085, cfg.HTTPPort)
	assert.Equal(t, "temporal:7233", cfg.TemporalAddress)
	assert.Equal(t, "nabd", cfg.TemporalNamespace)
	assert.Equal(t, "emergency-care", cfg.TemporalTaskQueue)
	assert.Equal(t, []string{"kafka:9092", "kafka-2:9092"}, cfg.KafkaBootstrap)
	assert.Equal(t, "integration-hub:9082", cfg.CoverageGRPCAddress)
	assert.Equal(t, "http://patient-portal:8083/api/v1", cfg.PortalBaseURL)
	assert.Equal(t, 2*time.Minute, cfg.EscalationTimeout)
	assert.Equal(t, 10*time.Second, cfg.BriefingTimeout)
	assert.Equal(t, "svc-orchestrator", cfg.KeycloakClientID)
	assert.True(t, cfg.OTelDisabled)
}

func TestLoad_DefaultsForALocalRun(t *testing.T) {
	cfg, err := load(env(map[string]string{"KEYCLOAK_CLIENT_SECRET": "s3cret"}))
	require.NoError(t, err)

	assert.Equal(t, 8085, cfg.HTTPPort)
	assert.Equal(t, "localhost:7233", cfg.TemporalAddress)
	assert.Equal(t, "emergency-care", cfg.TemporalTaskQueue)
	assert.Equal(t, []string{"localhost:9092"}, cfg.KafkaBootstrap)
	assert.Zero(t, cfg.EscalationTimeout, "unset: the reference-data delay applies")
	assert.False(t, cfg.OTelDisabled)
}

func TestLoad_ReportsEveryInvalidValue(t *testing.T) {
	_, err := load(env(map[string]string{"HTTP_PORT": "http", "ESCALATION_TIMEOUT": "deux minutes"}))

	require.Error(t, err)
	assert.ErrorContains(t, err, "HTTP_PORT")
	assert.ErrorContains(t, err, "ESCALATION_TIMEOUT")
	assert.ErrorContains(t, err, "KEYCLOAK_CLIENT_SECRET")
}
