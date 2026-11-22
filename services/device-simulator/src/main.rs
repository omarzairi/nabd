//! device-simulator (S9): six virtual wearables streaming to telemetry, driven by an admin control API.
//!
//!     device-simulator                     run the service
//!     device-simulator healthcheck <url>   probe <url> (container health check: the distroless image has no curl)

use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use chrono::Utc;
use device_simulator::auth::Verifier;
use device_simulator::config::Config;
use device_simulator::control::{self, AppState};
use device_simulator::device::{self, SessionConfig};
use device_simulator::fleet::Fleet;
use device_simulator::scenario::profile::Profiles;
use device_simulator::token::{ClientCredentials, StaticToken, TokenSource};
use device_simulator::{observability, seed};
use tokio::sync::watch;

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() == 3 && args[1] == "healthcheck" {
        return healthcheck(&args[2]);
    }
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?
        .block_on(run(Config::from_env()))
}

fn healthcheck(url: &str) -> anyhow::Result<()> {
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    rt.block_on(async {
        let resp = reqwest::Client::builder().timeout(Duration::from_secs(2)).build()?.get(url).send().await?;
        anyhow::ensure!(resp.status().is_success(), "health check returned HTTP {}", resp.status());
        Ok(())
    })
}

async fn run(cfg: Config) -> anyhow::Result<()> {
    let telemetry = observability::init(&cfg.service_name, &cfg.log_level);
    let specs = seed::load(&cfg.seed_path).context("seed data")?;
    let profiles = Profiles::load_dir(&cfg.scenarios_dir).context("scenario profiles")?;
    let fleet = Arc::new(Fleet::new(specs, profiles, Utc::now()));
    tracing::info!(devices = fleet.devices.len(), telemetry = %cfg.telemetry_url, "device simulator starting");

    let (stop, shutdown) = watch::channel(false);
    let session = SessionConfig::new(cfg.telemetry_url.clone());
    let devices = match &cfg.static_token {
        Some(token) => spawn_devices(&fleet, Arc::new(StaticToken(token.clone())), &session, &shutdown),
        None => spawn_devices(
            &fleet,
            Arc::new(ClientCredentials::new(cfg.token_url.clone(), cfg.client_id.clone(), cfg.client_secret.clone())),
            &session,
            &shutdown,
        ),
    };

    let state = AppState {
        fleet: fleet.clone(),
        verifier: Arc::new(Verifier::new(cfg.jwks_url.clone(), cfg.issuer.clone(), cfg.audience.clone())),
        clock: Utc::now,
    };
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", cfg.http_port)).await.context("bind control API")?;
    tracing::info!(port = cfg.http_port, "control API listening");
    let mut http_shutdown = shutdown.clone();
    let server = axum::serve(listener, control::router(state)).with_graceful_shutdown(async move {
        let _ = http_shutdown.changed().await;
    });
    let server = tokio::spawn(async move { server.await });

    shutdown_signal().await;
    tracing::info!("shutdown requested");
    let _ = stop.send(true);
    let _ = tokio::time::timeout(Duration::from_secs(5), futures::future::join_all(devices)).await;
    let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
    tracing::info!("device simulator stopped");
    telemetry.shutdown();
    Ok(())
}

fn spawn_devices<T: TokenSource>(
    fleet: &Fleet,
    tokens: Arc<T>,
    session: &SessionConfig,
    shutdown: &watch::Receiver<bool>,
) -> Vec<tokio::task::JoinHandle<()>> {
    fleet
        .devices
        .iter()
        .map(|d| tokio::spawn(device::run(d.clone(), tokens.clone(), session.clone(), shutdown.clone())))
        .collect()
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}
