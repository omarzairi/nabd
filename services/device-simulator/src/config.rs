//! Configuration from the environment of `deploy/compose/compose.yaml` (defaults for local runs).

use std::path::PathBuf;

/// Service configuration.
#[derive(Clone, Debug)]
pub struct Config {
    pub http_port: u16,
    pub telemetry_url: String,
    pub token_url: String,
    pub client_id: String,
    pub client_secret: String,
    /// Static token for local runs without Keycloak (never set in compose).
    pub static_token: Option<String>,
    pub issuer: String,
    pub jwks_url: String,
    pub audience: String,
    pub seed_path: PathBuf,
    pub scenarios_dir: PathBuf,
    pub log_level: String,
    pub service_name: String,
}

fn env(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.to_string())
}

impl Config {
    /// Reads the configuration.
    pub fn from_env() -> Self {
        Self {
            http_port: env("HTTP_PORT", "8088").parse().unwrap_or(8088),
            telemetry_url: env("TELEMETRY_GRPC_URL", "http://localhost:9090"),
            token_url: env(
                "KEYCLOAK_TOKEN_URL",
                "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token",
            ),
            client_id: env("KEYCLOAK_CLIENT_ID", "svc-simulator"),
            client_secret: env("KEYCLOAK_CLIENT_SECRET", ""),
            static_token: std::env::var("SIMULATOR_STATIC_TOKEN").ok().filter(|t| !t.is_empty()),
            issuer: env("KEYCLOAK_ISSUER", "http://localhost:8000/auth/realms/nabd"),
            jwks_url: env("KEYCLOAK_JWKS_URL", "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs"),
            audience: env("KEYCLOAK_AUDIENCE", "nabd-api"),
            seed_path: PathBuf::from(env("SEED_DATA_PATH", "/app/seed-data.yaml")),
            scenarios_dir: PathBuf::from(env("SCENARIOS_DIR", "/app/scenarios")),
            log_level: env("LOG_LEVEL", "info"),
            service_name: env("OTEL_SERVICE_NAME", "device-simulator"),
        }
    }
}
