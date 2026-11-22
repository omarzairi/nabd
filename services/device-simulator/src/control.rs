//! Control API (axum) exactly as `contracts/openapi/device-simulator.v1.yaml`: list devices and scenarios, start a
//! scenario for a patient (admin role), liveness and readiness probes. Errors are RFC 9457 problems.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::auth::{ADMIN_ROLE, AuthError, Verifier, bearer};
use crate::fleet::{DeviceView, Fleet, ScenarioView};
use crate::scenario::Scenario;

/// Shared state of the handlers.
#[derive(Clone)]
pub struct AppState {
    pub fleet: Arc<Fleet>,
    pub verifier: Arc<Verifier>,
    pub clock: fn() -> DateTime<Utc>,
}

/// RFC 9457 problem (`code` and `traceId` are Nabd extensions).
#[derive(Debug, Serialize)]
pub struct Problem {
    #[serde(rename = "type")]
    kind: String,
    title: &'static str,
    status: u16,
    detail: String,
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    instance: Option<String>,
}

impl Problem {
    fn new(status: StatusCode, slug: &str, title: &'static str, code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            kind: format!("https://nabd.tn/problems/{slug}"),
            title,
            status: status.as_u16(),
            detail: detail.into(),
            code,
            instance: None,
        }
    }

    fn unauthenticated() -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
            "Authentification requise",
            "UNAUTHENTICATED",
            "Le jeton d'accès est absent, expiré ou invalide.",
        )
    }

    fn forbidden() -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "forbidden",
            "Accès refusé",
            "FORBIDDEN",
            "Le rôle admin est requis pour piloter le simulateur.",
        )
    }

    fn validation(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "validation-error", "Requête invalide", "VALIDATION_ERROR", detail)
    }

    fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "not-found",
            "Ressource introuvable",
            "NOT_FOUND",
            "Aucun capteur n'est simulé pour ce patient.",
        )
    }

    fn not_ready() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "not-ready",
            "Service non prêt",
            "NOT_READY",
            "Le service de télémétrie est injoignable.",
        )
    }
}

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut resp = (status, Json(self)).into_response();
        resp.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/problem+json"));
        resp
    }
}

#[derive(Serialize)]
struct Items<T> {
    items: Vec<T>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ScenarioRequest {
    scenario: Scenario,
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    checks: Option<serde_json::Value>,
}

/// Builds the router.
pub fn router(state: AppState) -> Router {
    let protected = Router::new()
        .route("/devices", get(list_devices))
        .route("/scenarios", get(list_scenarios))
        .route("/scenarios/{patient_id}", post(start_scenario))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_admin));
    Router::new()
        .route("/health/live", get(|| async { Json(Health { status: "UP", checks: None }) }))
        .route("/health/ready", get(ready))
        .merge(protected)
        .with_state(state)
}

/// Every route but the probes requires a valid token with the `admin` realm role.
async fn require_admin(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let header = request.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
    match state.verifier.verify(bearer(header)).await {
        Ok(p) if p.has_role(ADMIN_ROLE) => next.run(request).await,
        Ok(_) => Problem::forbidden().into_response(),
        Err(AuthError::Missing | AuthError::Invalid(_)) => Problem::unauthenticated().into_response(),
    }
}

async fn ready(State(state): State<AppState>) -> Response {
    if state.fleet.all_connected() {
        Json(Health { status: "UP", checks: Some(serde_json::json!({"telemetry": "UP"})) }).into_response()
    } else {
        Problem::not_ready().into_response()
    }
}

async fn list_devices(State(state): State<AppState>) -> Json<Items<DeviceView>> {
    Json(Items { items: state.fleet.devices.iter().map(|d| d.device_view()).collect() })
}

async fn list_scenarios(State(state): State<AppState>) -> Json<Items<ScenarioView>> {
    Json(Items { items: state.fleet.devices.iter().map(|d| d.scenario()).collect() })
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

async fn start_scenario(State(state): State<AppState>, Path(patient_id): Path<String>, body: Bytes) -> Response {
    if !is_uuid(&patient_id) {
        return Problem::validation("patientId doit être un UUID.").into_response();
    }
    let Ok(request) = serde_json::from_slice::<ScenarioRequest>(&body) else {
        return Problem::validation(
            "Le scénario doit valoir CARDIAC_EVENT, RESPIRATORY_DISTRESS, TACHYCARDIA, FALL ou NORMAL.",
        )
        .into_response();
    };
    let Some(device) = state.fleet.by_patient(&patient_id) else {
        return Problem::not_found().into_response();
    };
    let view = device.start_scenario(request.scenario, &state.fleet.profiles, (state.clock)());
    tracing::info!(device_id = %view.device_id, scenario = view.scenario.as_str(), "scenario started");
    Json(view).into_response()
}

#[cfg(test)]
mod tests {
    use std::path::Path as FsPath;

    use axum::body::Body;
    use axum::http::Method;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    use super::*;
    use crate::auth::testkeys;
    use crate::scenario::profile::Profiles;

    const P1: &str = "0190a000-0000-7000-8000-000000000001";

    fn state() -> AppState {
        let root = FsPath::new(env!("CARGO_MANIFEST_DIR"));
        let specs = crate::seed::load(&root.join("../../contracts/seed/seed-data.yaml")).unwrap();
        let profiles = Profiles::load_dir(&root.join("scenarios")).unwrap();
        AppState {
            fleet: Arc::new(Fleet::new(specs, profiles, Utc::now())),
            verifier: Arc::new(Verifier::with_keys(
                &testkeys::jwks(),
                testkeys::ISSUER.into(),
                testkeys::AUDIENCE.into(),
            )),
            clock: Utc::now,
        }
    }

    async fn call(
        app: &Router,
        method: Method,
        uri: &str,
        token: Option<&str>,
        body: Option<&str>,
    ) -> (StatusCode, String, serde_json::Value) {
        let mut req = axum::http::Request::builder().method(method).uri(uri);
        if let Some(t) = token {
            req = req.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        let req = req
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.unwrap_or("").to_string()))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let ctype = resp.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        (status, ctype, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
    }

    #[tokio::test]
    async fn probes_need_no_token_and_readiness_follows_the_streams() {
        let st = state();
        let app = router(st.clone());
        let (status, _, body) = call(&app, Method::GET, "/health/live", None, None).await;
        assert_eq!((status, body["status"].as_str()), (StatusCode::OK, Some("UP")));
        let (status, ctype, body) = call(&app, Method::GET, "/health/ready", None, None).await;
        assert_eq!(
            (status, ctype.as_str(), body["code"].as_str()),
            (StatusCode::SERVICE_UNAVAILABLE, "application/problem+json", Some("NOT_READY"))
        );
        for d in &st.fleet.devices {
            d.set_connected(true);
        }
        let (status, _, body) = call(&app, Method::GET, "/health/ready", None, None).await;
        assert_eq!((status, body["checks"]["telemetry"].as_str()), (StatusCode::OK, Some("UP")));
    }

    #[tokio::test]
    async fn the_admin_role_is_required() {
        let app = router(state());
        let (status, ctype, body) = call(&app, Method::GET, "/devices", None, None).await;
        assert_eq!(
            (status, ctype.as_str(), body["code"].as_str()),
            (StatusCode::UNAUTHORIZED, "application/problem+json", Some("UNAUTHENTICATED"))
        );
        let doctor = testkeys::token("dr.belhadj", &["medecin"]);
        let (status, _, body) =
            call(&app, Method::POST, &format!("/scenarios/{P1}"), Some(&doctor), Some(r#"{"scenario":"FALL"}"#)).await;
        assert_eq!((status, body["code"].as_str()), (StatusCode::FORBIDDEN, Some("FORBIDDEN")));
        assert_eq!(body["type"], "https://nabd.tn/problems/forbidden");
    }

    #[tokio::test]
    async fn devices_and_scenarios_are_listed() {
        let app = router(state());
        let admin = testkeys::token("admin.nabd", &["admin"]);
        let (status, _, body) = call(&app, Method::GET, "/devices", Some(&admin), None).await;
        assert_eq!(status, StatusCode::OK);
        let items = body["items"].as_array().unwrap();
        assert_eq!(items.len(), 6);
        let d1 = &items[0];
        assert_eq!(d1["deviceId"], "NBD-DEV-0001");
        assert_eq!(d1["patientId"], P1);
        assert_eq!(d1["model"], "Nabd Band v2");
        assert_eq!(d1["firmwareVersion"], "1.4.2");
        assert_eq!(d1["connected"], false);
        assert_eq!(d1["samplingIntervalMs"], 5000);
        assert_eq!(d1["activeScenario"], "NORMAL");
        assert_eq!(d1["capabilities"][0], "HEART_RATE");
        assert!(items[2]["capabilities"].as_array().unwrap().iter().any(|c| c == "BLOOD_GLUCOSE"));
        let (status, _, body) = call(&app, Method::GET, "/scenarios", Some(&admin), None).await;
        assert_eq!(status, StatusCode::OK);
        assert!(
            body["items"].as_array().unwrap().iter().all(|s| s["scenario"] == "NORMAL" && s["startedAt"].is_string())
        );
    }

    #[tokio::test]
    async fn start_scenario_is_idempotent() {
        let app = router(state());
        let admin = testkeys::token("admin.nabd", &["admin"]);
        let uri = format!("/scenarios/{P1}");
        let (status, _, first) =
            call(&app, Method::POST, &uri, Some(&admin), Some(r#"{"scenario":"CARDIAC_EVENT"}"#)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            (first["patientId"].as_str(), first["deviceId"].as_str(), first["scenario"].as_str()),
            (Some(P1), Some("NBD-DEV-0001"), Some("CARDIAC_EVENT"))
        );
        let (status, _, again) =
            call(&app, Method::POST, &uri, Some(&admin), Some(r#"{"scenario":"CARDIAC_EVENT"}"#)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(first["startedAt"], again["startedAt"], "the scenario in progress is not restarted");
        let (_, _, list) = call(&app, Method::GET, "/scenarios", Some(&admin), None).await;
        let p1 = list["items"].as_array().unwrap().iter().find(|s| s["patientId"] == P1).unwrap().clone();
        assert_eq!(p1["scenario"], "CARDIAC_EVENT");
    }

    #[tokio::test]
    async fn invalid_requests_are_problems() {
        let app = router(state());
        let admin = testkeys::token("admin.nabd", &["admin"]);
        let uri = format!("/scenarios/{P1}");
        for body in [r#"{"scenario":"STROKE"}"#, r#"{"scenario":"FALL","extra":1}"#, r#"{}"#, "not json"] {
            let (status, ctype, problem) = call(&app, Method::POST, &uri, Some(&admin), Some(body)).await;
            assert_eq!(
                (status, ctype.as_str(), problem["code"].as_str()),
                (StatusCode::BAD_REQUEST, "application/problem+json", Some("VALIDATION_ERROR")),
                "{body}"
            );
        }
        let (status, _, problem) = call(
            &app,
            Method::POST,
            "/scenarios/0190a000-0000-7000-8000-000000000099",
            Some(&admin),
            Some(r#"{"scenario":"FALL"}"#),
        )
        .await;
        assert_eq!((status, problem["code"].as_str()), (StatusCode::NOT_FOUND, Some("NOT_FOUND")));
        let (status, _, _) =
            call(&app, Method::POST, "/scenarios/not-a-uuid", Some(&admin), Some(r#"{"scenario":"FALL"}"#)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
}
