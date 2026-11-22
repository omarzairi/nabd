//! Access token of the simulator (service account `svc-simulator`): OAuth 2.0 client credentials against Keycloak,
//! cached until shortly before expiry. Tests use a static token.

use std::future::Future;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tokio::sync::Mutex;

/// Errors obtaining a token.
#[derive(Debug, thiserror::Error)]
pub enum TokenError {
    #[error("token request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("token endpoint answered HTTP {0}")]
    Status(u16),
}

/// Source of bearer tokens for the gRPC calls.
pub trait TokenSource: Send + Sync + 'static {
    /// Returns a valid access token.
    fn token(&self) -> impl Future<Output = Result<String, TokenError>> + Send;
}

/// A fixed token (tests, local runs against a telemetry with a test key).
#[derive(Clone, Debug)]
pub struct StaticToken(pub String);

impl TokenSource for StaticToken {
    async fn token(&self) -> Result<String, TokenError> {
        Ok(self.0.clone())
    }
}

/// Client-credentials grant with caching.
#[derive(Debug)]
pub struct ClientCredentials {
    http: reqwest::Client,
    token_url: String,
    client_id: String,
    client_secret: String,
    cache: Mutex<Option<(String, Instant)>>,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default = "default_expiry")]
    expires_in: u64,
}

fn default_expiry() -> u64 {
    60
}

/// Refresh margin before expiry.
const MARGIN: Duration = Duration::from_secs(30);

impl ClientCredentials {
    /// Creates the token source (KEYCLOAK_TOKEN_URL, KEYCLOAK_CLIENT_ID, KEYCLOAK_CLIENT_SECRET).
    pub fn new(token_url: String, client_id: String, client_secret: String) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().unwrap_or_default();
        Self { http, token_url, client_id, client_secret, cache: Mutex::new(None) }
    }
}

impl TokenSource for ClientCredentials {
    async fn token(&self) -> Result<String, TokenError> {
        let mut cache = self.cache.lock().await;
        if let Some((token, valid_until)) = cache.as_ref()
            && Instant::now() < *valid_until
        {
            return Ok(token.clone());
        }
        let response = self
            .http
            .post(&self.token_url)
            .form(&[
                ("grant_type", "client_credentials"),
                ("client_id", self.client_id.as_str()),
                ("client_secret", self.client_secret.as_str()),
            ])
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(TokenError::Status(response.status().as_u16()));
        }
        let body: TokenResponse = response.json().await?;
        let lifetime = Duration::from_secs(body.expires_in).saturating_sub(MARGIN).max(Duration::from_secs(1));
        *cache = Some((body.access_token.clone(), Instant::now() + lifetime));
        Ok(body.access_token)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use axum::routing::post;
    use axum::{Form, Json, Router};

    use super::*;

    async fn fake_keycloak(expires_in: u64) -> (String, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let app = Router::new().route(
            "/token",
            post(move |Form(form): Form<std::collections::HashMap<String, String>>| {
                let counter = counter.clone();
                async move {
                    assert_eq!(form["grant_type"], "client_credentials");
                    assert_eq!(form["client_id"], "svc-simulator");
                    let n = counter.fetch_add(1, Ordering::SeqCst);
                    Json(serde_json::json!({"access_token": format!("token-{n}"), "expires_in": expires_in, "token_type": "Bearer"}))
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/token", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (url, calls)
    }

    #[tokio::test]
    async fn token_is_cached_until_shortly_before_expiry() {
        let (url, calls) = fake_keycloak(300).await;
        let source = ClientCredentials::new(url, "svc-simulator".into(), "secret".into());
        assert_eq!(source.token().await.unwrap(), "token-0");
        assert_eq!(source.token().await.unwrap(), "token-0");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn short_lived_token_is_refreshed() {
        let (url, calls) = fake_keycloak(1).await;
        let source = ClientCredentials::new(url, "svc-simulator".into(), "secret".into());
        source.token().await.unwrap();
        tokio::time::sleep(Duration::from_millis(1100)).await;
        assert_eq!(source.token().await.unwrap(), "token-1");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn error_status_is_reported() {
        let source = ClientCredentials::new("http://127.0.0.1:9/token".into(), "svc-simulator".into(), "x".into());
        assert!(source.token().await.is_err());
    }
}
