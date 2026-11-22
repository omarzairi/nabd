//! Validation of Keycloak access tokens for the control API (design spec §9: every service re-validates the JWT):
//! signature against the realm JWKS (KEYCLOAK_JWKS_URL), issuer, audience `nabd-api`, expiry; the `admin` realm
//! role is required by every route but the probes.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use jsonwebtoken::jwk::{JwkSet, PublicKeyUse};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};

/// Realm role required to drive the simulator.
pub const ADMIN_ROLE: &str = "admin";

const ALLOWED: [Algorithm; 8] = [
    Algorithm::RS256,
    Algorithm::RS384,
    Algorithm::RS512,
    Algorithm::PS256,
    Algorithm::PS384,
    Algorithm::PS512,
    Algorithm::ES256,
    Algorithm::ES384,
];

/// Authentication failures.
#[derive(Debug, thiserror::Error, PartialEq)]
pub enum AuthError {
    #[error("missing bearer token")]
    Missing,
    #[error("invalid token: {0}")]
    Invalid(String),
}

/// Authenticated caller.
#[derive(Clone, Debug, PartialEq)]
pub struct Principal {
    pub username: Option<String>,
    pub roles: Vec<String>,
}

impl Principal {
    /// True when the caller has the realm role.
    pub fn has_role(&self, role: &str) -> bool {
        self.roles.iter().any(|r| r == role)
    }
}

#[derive(Deserialize, Default)]
struct RealmAccess {
    #[serde(default)]
    roles: Vec<String>,
}

#[derive(Deserialize)]
struct Claims {
    #[serde(default)]
    preferred_username: Option<String>,
    #[serde(default)]
    realm_access: RealmAccess,
}

/// Token verifier with a JWKS cache refreshed on unknown key ids (rate-limited).
#[derive(Debug)]
pub struct Verifier {
    issuer: String,
    audience: String,
    jwks_url: Option<String>,
    http: reqwest::Client,
    keys: RwLock<HashMap<String, DecodingKey>>,
    last_fetch: Mutex<Option<Instant>>,
}

/// Minimum delay between two JWKS downloads.
const REFRESH_INTERVAL: Duration = Duration::from_secs(10);

fn index(set: &JwkSet) -> HashMap<String, DecodingKey> {
    set.keys
        .iter()
        .filter(|k| !matches!(k.common.public_key_use, Some(PublicKeyUse::Encryption)))
        .filter_map(|k| {
            let kid = k.common.key_id.clone().unwrap_or_default();
            DecodingKey::from_jwk(k).ok().map(|key| (kid, key))
        })
        .collect()
}

impl Verifier {
    /// Verifier downloading the keys from the realm JWKS endpoint (lazily: Keycloak may start after us).
    pub fn new(jwks_url: String, issuer: String, audience: String) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().unwrap_or_default();
        Self {
            issuer,
            audience,
            jwks_url: Some(jwks_url),
            http,
            keys: RwLock::new(HashMap::new()),
            last_fetch: Mutex::new(None),
        }
    }

    /// Verifier with a fixed key set (tests).
    pub fn with_keys(set: &JwkSet, issuer: String, audience: String) -> Self {
        Self {
            issuer,
            audience,
            jwks_url: None,
            http: reqwest::Client::new(),
            keys: RwLock::new(index(set)),
            last_fetch: Mutex::new(None),
        }
    }

    async fn refresh(&self) {
        let Some(url) = &self.jwks_url else { return };
        let mut last = self.last_fetch.lock().await;
        if last.is_some_and(|t| t.elapsed() < REFRESH_INTERVAL) {
            return;
        }
        *last = Some(Instant::now());
        match self.http.get(url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.json::<JwkSet>().await {
                Ok(set) => *self.keys.write().await = index(&set),
                Err(e) => tracing::warn!(error = %e, "invalid JWKS document"),
            },
            Ok(resp) => tracing::warn!(status = resp.status().as_u16(), "JWKS endpoint error"),
            Err(e) => tracing::warn!(error = %e, "JWKS endpoint unreachable"),
        }
    }

    async fn key(&self, kid: &str) -> Option<DecodingKey> {
        if let Some(k) = self.keys.read().await.get(kid) {
            return Some(k.clone());
        }
        self.refresh().await;
        self.keys.read().await.get(kid).cloned()
    }

    /// Verifies a raw token.
    pub async fn verify(&self, token: &str) -> Result<Principal, AuthError> {
        if token.is_empty() {
            return Err(AuthError::Missing);
        }
        let header = decode_header(token).map_err(|e| AuthError::Invalid(e.to_string()))?;
        if !ALLOWED.contains(&header.alg) {
            return Err(AuthError::Invalid(format!("algorithm {:?} not allowed", header.alg)));
        }
        let kid = header.kid.unwrap_or_default();
        let key = self.key(&kid).await.ok_or_else(|| AuthError::Invalid("unknown signing key".into()))?;
        let mut validation = Validation::new(header.alg);
        validation.set_issuer(&[self.issuer.as_str()]);
        validation.set_audience(&[self.audience.as_str()]);
        validation.leeway = 30;
        let data = decode::<Claims>(token, &key, &validation).map_err(|e| AuthError::Invalid(e.to_string()))?;
        Ok(Principal { username: data.claims.preferred_username, roles: data.claims.realm_access.roles })
    }
}

/// Extracts the token of an `Authorization: Bearer <token>` header value.
pub fn bearer(header: Option<&str>) -> &str {
    header
        .and_then(|h| h.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, t)| t.trim())
        .unwrap_or("")
}

#[cfg(test)]
pub mod testkeys {
    //! Test issuer: an RSA key generated at run time, its JWKS and signed tokens.

    use std::sync::OnceLock;

    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use jsonwebtoken::jwk::JwkSet;
    use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
    use rsa::pkcs1::EncodeRsaPrivateKey;
    use rsa::traits::PublicKeyParts;
    use rsa::{Generate, PrivateKey};

    pub const ISSUER: &str = "http://localhost:8000/auth/realms/nabd";
    pub const AUDIENCE: &str = "nabd-api";

    fn key() -> &'static PrivateKey {
        static KEY: OnceLock<PrivateKey> = OnceLock::new();
        KEY.get_or_init(PrivateKey::generate)
    }

    fn b64(bytes: &[u8]) -> String {
        let first = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len().saturating_sub(1));
        URL_SAFE_NO_PAD.encode(&bytes[first..])
    }

    /// JWKS of the test key (kid `test`).
    pub fn jwks() -> JwkSet {
        let public = key().to_public_key();
        serde_json::from_value(serde_json::json!({"keys": [{
            "kty": "RSA", "kid": "test", "use": "sig", "alg": "RS256",
            "n": b64(&public.n_bytes()), "e": b64(&public.e().to_be_bytes()),
        }]}))
        .expect("valid JWKS")
    }

    /// Signs claims with the test key (RS256, kid `test`).
    pub fn sign(claims: serde_json::Value) -> String {
        let der = key().to_pkcs1_der().expect("PKCS#1 DER");
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some("test".into());
        encode(&header, &claims, &EncodingKey::from_rsa_der(der.as_bytes())).expect("signed token")
    }

    /// A valid token with the given realm roles.
    pub fn token(username: &str, roles: &[&str]) -> String {
        let now = chrono::Utc::now().timestamp();
        sign(serde_json::json!({
            "iss": ISSUER, "aud": [AUDIENCE, "account"], "sub": "0190a000-0000-7000-8fff-000000000001",
            "exp": now + 300, "iat": now, "preferred_username": username, "realm_access": {"roles": roles},
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::testkeys::*;
    use super::*;

    fn verifier() -> Verifier {
        Verifier::with_keys(&jwks(), ISSUER.into(), AUDIENCE.into())
    }

    #[tokio::test]
    async fn valid_admin_token_is_accepted() {
        let p = verifier().verify(&token("admin.nabd", &["admin"])).await.unwrap();
        assert_eq!(p.username.as_deref(), Some("admin.nabd"));
        assert!(p.has_role(ADMIN_ROLE));
    }

    #[tokio::test]
    async fn invalid_tokens_are_rejected() {
        let now = chrono::Utc::now().timestamp();
        let v = verifier();
        let cases = [
            ("empty", String::new()),
            ("garbage", "a.b.c".to_string()),
            ("expired", sign(serde_json::json!({"iss": ISSUER, "aud": AUDIENCE, "exp": now - 3600}))),
            (
                "wrong issuer",
                sign(serde_json::json!({"iss": "http://evil/realms/nabd", "aud": AUDIENCE, "exp": now + 300})),
            ),
            ("wrong audience", sign(serde_json::json!({"iss": ISSUER, "aud": "account", "exp": now + 300}))),
            ("unsigned", "eyJhbGciOiJub25lIn0.eyJpc3MiOiJ4In0.".to_string()),
        ];
        for (name, t) in cases {
            assert!(v.verify(&t).await.is_err(), "{name} token accepted");
        }
    }

    #[tokio::test]
    async fn keys_are_downloaded_from_the_jwks_endpoint() {
        let set = serde_json::to_value(jwks()).unwrap();
        let app = axum::Router::new().route("/certs", axum::routing::get(move || async move { axum::Json(set) }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/certs", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let v = Verifier::new(url, ISSUER.into(), AUDIENCE.into());
        assert!(v.verify(&token("admin.nabd", &["admin"])).await.is_ok());
    }

    #[test]
    fn bearer_header_parsing() {
        assert_eq!(bearer(Some("Bearer abc")), "abc");
        assert_eq!(bearer(Some("bearer  abc ")), "abc");
        assert_eq!(bearer(Some("Basic abc")), "");
        assert_eq!(bearer(None), "");
    }
}
