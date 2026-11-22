//! Firmware of one virtual wearable: a bidirectional `DeviceGateway/Connect` session to telemetry that streams
//! vitals, accelerometer samples and heartbeats, applies the server commands, and reconnects with exponential
//! backoff, re-sending the samples the server has not acknowledged yet (at-least-once delivery; telemetry drops
//! duplicates by sequence number).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use tokio::sync::{Notify, mpsc, watch};
use tokio::time::{Instant, MissedTickBehavior};
use tokio_stream::wrappers::ReceiverStream;
use tonic::Request;
use tonic::transport::Endpoint;

use crate::backoff::Backoff;
use crate::fleet::DeviceHandle;
use crate::proto::device_command::Command as ServerCommand;
use crate::proto::device_gateway_client::DeviceGatewayClient;
use crate::proto::device_message::Payload;
use crate::proto::server_message::Payload as ServerPayload;
use crate::proto::{
    CommandResult, ConsciousnessLevel, ConsciousnessReport, DeviceCommand, DeviceHello, DeviceMessage, Heartbeat,
    MotionSample, VitalSample, VitalType,
};
use crate::scenario::{Consciousness, VitalKind};
use crate::token::TokenSource;

/// Session parameters.
#[derive(Clone, Debug)]
pub struct SessionConfig {
    pub endpoint: String,
    pub connect_timeout: Duration,
    pub motion_period: Duration,
    pub heartbeat_period: Duration,
    pub consciousness_period: Duration,
    pub backoff_base: Duration,
    pub backoff_max: Duration,
    /// A session that lasted this long (or got an acknowledgement) resets the backoff.
    pub healthy_after: Duration,
    /// Maximum number of unacknowledged samples kept for re-sending.
    pub buffer_limit: usize,
    /// Capacity of the outbound gRPC message channel.
    pub channel_capacity: usize,
}

impl SessionConfig {
    /// Production defaults.
    pub fn new(endpoint: String) -> Self {
        Self {
            endpoint,
            connect_timeout: Duration::from_secs(5),
            motion_period: Duration::from_millis(crate::scenario::motion::MOTION_PERIOD_MS),
            heartbeat_period: Duration::from_secs(15),
            consciousness_period: Duration::from_secs(15 * 60),
            backoff_base: Duration::from_millis(500),
            backoff_max: Duration::from_secs(30),
            healthy_after: Duration::from_secs(10),
            buffer_limit: 2_000,
            channel_capacity: 1_024,
        }
    }
}

fn timestamp(t: DateTime<Utc>) -> prost_types::Timestamp {
    prost_types::Timestamp { seconds: t.timestamp(), nanos: t.timestamp_subsec_nanos() as i32 }
}

fn vital_type(kind: VitalKind) -> VitalType {
    match kind {
        VitalKind::HeartRate => VitalType::HeartRate,
        VitalKind::RespiratoryRate => VitalType::RespiratoryRate,
        VitalKind::Spo2 => VitalType::Spo2,
        VitalKind::SystolicBp => VitalType::SystolicBp,
        VitalKind::DiastolicBp => VitalType::DiastolicBp,
        VitalKind::Temperature => VitalType::Temperature,
        VitalKind::BloodGlucose => VitalType::BloodGlucose,
    }
}

fn consciousness_level(c: Consciousness) -> ConsciousnessLevel {
    match c {
        Consciousness::Alert => ConsciousnessLevel::Alert,
        Consciousness::Confusion => ConsciousnessLevel::Confusion,
        Consciousness::Voice => ConsciousnessLevel::Voice,
        Consciousness::Pain => ConsciousnessLevel::Pain,
        Consciousness::Unresponsive => ConsciousnessLevel::Unresponsive,
    }
}

/// Unacknowledged samples, in sequence order (bounded: the oldest are dropped when the server is gone too long).
#[derive(Debug, Default)]
struct Outbox {
    pending: VecDeque<(u64, DeviceMessage)>,
    next_seq: u64,
    limit: usize,
}

impl Outbox {
    fn next(&mut self) -> u64 {
        self.next_seq += 1;
        self.next_seq
    }

    fn push(&mut self, seq: u64, msg: &DeviceMessage) {
        if self.pending.len() >= self.limit {
            self.pending.pop_front();
        }
        self.pending.push_back((seq, msg.clone()));
    }

    fn ack(&mut self, seq: u64) {
        while self.pending.front().is_some_and(|(s, _)| *s <= seq) {
            self.pending.pop_front();
        }
    }
}

/// Sequence numbers are seeded from the clock (µs) so that they keep increasing across simulator restarts:
/// telemetry deduplicates on them.
fn initial_sequence() -> u64 {
    u64::try_from(Utc::now().timestamp_micros()).unwrap_or(1)
}

/// Runs the device until `shutdown` turns true.
pub async fn run<T: TokenSource>(
    handle: Arc<DeviceHandle>,
    tokens: Arc<T>,
    cfg: SessionConfig,
    mut shutdown: watch::Receiver<bool>,
) {
    let outbox =
        Arc::new(Mutex::new(Outbox { next_seq: initial_sequence(), limit: cfg.buffer_limit, ..Outbox::default() }));
    let seed = handle.spec.device_id.bytes().fold(0u64, |h, b| h.wrapping_mul(31).wrapping_add(u64::from(b)));
    let mut backoff = Backoff::new(cfg.backoff_base, cfg.backoff_max, seed ^ initial_sequence());
    let device_id = handle.spec.device_id.clone();
    loop {
        if *shutdown.borrow() {
            break;
        }
        let started = Instant::now();
        let healthy = Arc::new(AtomicBool::new(false));
        let outcome = session(&handle, tokens.as_ref(), &cfg, &outbox, &healthy, &mut shutdown).await;
        handle.set_connected(false);
        match outcome {
            Ok(true) => break, // shutdown
            Ok(false) => tracing::warn!(device_id = %device_id, "telemetry closed the device stream"),
            Err(e) => tracing::warn!(device_id = %device_id, error = %e, "device session failed"),
        }
        if healthy.load(Ordering::SeqCst) || started.elapsed() >= cfg.healthy_after {
            backoff.reset();
        }
        let delay = backoff.next_delay();
        tracing::info!(device_id = %device_id, retry_in_ms = delay.as_millis() as u64, "reconnecting to telemetry");
        tokio::select! {
            _ = tokio::time::sleep(delay) => {}
            _ = shutdown.changed() => break,
        }
    }
    tracing::info!(device_id = %device_id, "device stopped");
}

/// One session. Returns Ok(true) on shutdown, Ok(false) when the server ended the stream.
async fn session<T: TokenSource>(
    handle: &Arc<DeviceHandle>,
    tokens: &T,
    cfg: &SessionConfig,
    outbox: &Arc<Mutex<Outbox>>,
    healthy: &Arc<AtomicBool>,
    shutdown: &mut watch::Receiver<bool>,
) -> anyhow::Result<bool> {
    let token = tokens.token().await?;
    let channel = Endpoint::from_shared(cfg.endpoint.clone())?
        .connect_timeout(cfg.connect_timeout)
        .http2_keep_alive_interval(Duration::from_secs(20))
        .keep_alive_timeout(Duration::from_secs(10))
        .keep_alive_while_idle(true)
        .connect()
        .await?;
    let mut client = DeviceGatewayClient::new(channel);
    let (tx, rx) = mpsc::channel::<DeviceMessage>(cfg.channel_capacity);

    // Opening: hello, consciousness, then every sample the server has not acknowledged (in order).
    let now = Utc::now();
    let spec = &handle.spec;
    let hello = DeviceMessage {
        payload: Some(Payload::Hello(DeviceHello {
            device_id: spec.device_id.clone(),
            patient_id: spec.patient_id.clone(),
            firmware_version: spec.firmware_version.clone(),
            capabilities: spec.capabilities.iter().map(|k| vital_type(*k) as i32).collect(),
            sampling_interval_ms: handle.sampling_interval_ms(now),
        })),
    };
    let mut opening = vec![hello, consciousness_report(handle, now)];
    opening.extend(outbox.lock().unwrap_or_else(|e| e.into_inner()).pending.iter().map(|(_, m)| m.clone()));

    // The writer task sends the opening messages (any number: the channel is drained by the call being
    // established concurrently), then produces the measurements.
    let wake = Arc::new(Notify::new());
    let writer = tokio::spawn(writer(handle.clone(), tx.clone(), outbox.clone(), cfg.clone(), wake.clone(), opening));
    let _abort_writer = AbortOnDrop(writer);

    let mut request = Request::new(ReceiverStream::new(rx));
    request.metadata_mut().insert("authorization", format!("Bearer {token}").parse()?);
    let mut inbound = tokio::select! {
        response = client.connect(request) => response?.into_inner(),
        _ = shutdown.changed() => return Ok(true),
    };
    handle.set_connected(true);
    tracing::info!(device_id = %spec.device_id, "device connected to telemetry");

    loop {
        tokio::select! {
            message = inbound.message() => {
                let Some(message) = message? else { return Ok(false) };
                match message.payload {
                    Some(ServerPayload::Ack(ack)) => {
                        outbox.lock().unwrap_or_else(|e| e.into_inner()).ack(ack.sequence);
                        healthy.store(true, Ordering::SeqCst);
                    }
                    Some(ServerPayload::Command(cmd)) => {
                        for reply in apply_command(handle, cmd, Utc::now()) {
                            tx.send(reply).await?;
                        }
                        wake.notify_one();
                    }
                    None => {}
                }
            }
            _ = shutdown.changed() => return Ok(true),
        }
    }
}

struct AbortOnDrop(tokio::task::JoinHandle<()>);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

fn consciousness_report(handle: &DeviceHandle, now: DateTime<Utc>) -> DeviceMessage {
    DeviceMessage {
        payload: Some(Payload::Consciousness(ConsciousnessReport {
            patient_id: handle.spec.patient_id.clone(),
            device_id: handle.spec.device_id.clone(),
            effective_at: Some(timestamp(now)),
            level: consciousness_level(handle.consciousness()) as i32,
        })),
    }
}

/// Applies a server command and returns the messages to send back (CommandResult, consciousness report).
pub fn apply_command(handle: &DeviceHandle, cmd: DeviceCommand, now: DateTime<Utc>) -> Vec<DeviceMessage> {
    let mut out = Vec::new();
    let (applied, detail) = match cmd.command {
        Some(ServerCommand::IncreaseSamplingRate(inc)) => {
            let duration = inc
                .duration
                .map(|d| Duration::new(d.seconds.max(0) as u64, d.nanos.max(0) as u32))
                .unwrap_or(Duration::from_secs(1800));
            let until = now + chrono::Duration::from_std(duration).unwrap_or(chrono::Duration::minutes(30));
            handle.boost(inc.sampling_interval_ms.clamp(100, 60_000), until);
            tracing::info!(device_id = %handle.spec.device_id, interval_ms = inc.sampling_interval_ms, reason = %cmd.reason, "sampling rate increased");
            (true, String::new())
        }
        Some(ServerCommand::RestoreSamplingRate(_)) => {
            handle.restore_sampling();
            tracing::info!(device_id = %handle.spec.device_id, "nominal sampling rate restored");
            (true, String::new())
        }
        Some(ServerCommand::RequestConsciousnessCheck(_)) => {
            out.push(consciousness_report(handle, now));
            (true, String::new())
        }
        None => (false, "commande inconnue".to_string()),
    };
    out.push(DeviceMessage {
        payload: Some(Payload::CommandResult(CommandResult { command_id: cmd.command_id, applied, detail })),
    });
    out
}

/// Builds the vital samples of one tick (every capability, same effective time).
pub fn tick_messages(
    handle: &DeviceHandle,
    now: DateTime<Utc>,
    mut next_seq: impl FnMut() -> u64,
) -> Vec<(u64, DeviceMessage)> {
    let reading = handle.read_vitals(now);
    let spec = &handle.spec;
    spec.capabilities
        .iter()
        .filter_map(|kind| reading.vitals.get(*kind).map(|v| (*kind, v)))
        .map(|(kind, value)| {
            let seq = next_seq();
            let msg = DeviceMessage {
                payload: Some(Payload::Vital(VitalSample {
                    patient_id: spec.patient_id.clone(),
                    device_id: spec.device_id.clone(),
                    effective_at: Some(timestamp(now)),
                    r#type: vital_type(kind) as i32,
                    loinc_code: kind.loinc().to_string(),
                    value,
                    unit: kind.unit().to_string(),
                    on_supplemental_oxygen: reading.on_oxygen,
                    sequence: seq,
                })),
            };
            (seq, msg)
        })
        .collect()
}

async fn writer(
    handle: Arc<DeviceHandle>,
    tx: mpsc::Sender<DeviceMessage>,
    outbox: Arc<Mutex<Outbox>>,
    cfg: SessionConfig,
    wake: Arc<Notify>,
    opening: Vec<DeviceMessage>,
) {
    // Hello first, then consciousness and the unacknowledged backlog, in order.
    for msg in opening {
        if tx.send(msg).await.is_err() {
            return; // the session ended
        }
    }
    let spec = handle.spec.clone();
    let mut last_tick = Instant::now();
    let mut next_tick = Instant::now();
    let mut motion = tokio::time::interval(cfg.motion_period);
    motion.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut heartbeat = tokio::time::interval(cfg.heartbeat_period);
    let mut consciousness =
        tokio::time::interval_at(Instant::now() + cfg.consciousness_period, cfg.consciousness_period);
    let mut battery: f64 = 100.0;
    let push = |msgs: Vec<(u64, DeviceMessage)>| {
        let mut ob = outbox.lock().unwrap_or_else(|e| e.into_inner());
        for (seq, msg) in &msgs {
            ob.push(*seq, msg);
        }
        msgs.into_iter().map(|(_, m)| m).collect::<Vec<_>>()
    };
    loop {
        let msgs: Vec<DeviceMessage> = tokio::select! {
            _ = tokio::time::sleep_until(next_tick) => {
                let now = Utc::now();
                let ticks = tick_messages(&handle, now, || outbox.lock().unwrap_or_else(|e| e.into_inner()).next());
                last_tick = Instant::now();
                next_tick = last_tick + Duration::from_millis(u64::from(handle.sampling_interval_ms(now)));
                push(ticks)
            }
            _ = motion.tick(), if spec.has_accelerometer => {
                let now = Utc::now();
                let [ax, ay, az] = handle.read_motion(now);
                let seq = outbox.lock().unwrap_or_else(|e| e.into_inner()).next();
                let msg = DeviceMessage { payload: Some(Payload::Motion(MotionSample {
                    patient_id: spec.patient_id.clone(), device_id: spec.device_id.clone(), effective_at: Some(timestamp(now)),
                    ax_g: ax as f32, ay_g: ay as f32, az_g: az as f32, sequence: seq,
                })) };
                push(vec![(seq, msg)])
            }
            _ = heartbeat.tick() => {
                battery = (battery - 0.05).max(5.0);
                vec![DeviceMessage { payload: Some(Payload::Heartbeat(Heartbeat {
                    device_id: spec.device_id.clone(), sent_at: Some(timestamp(Utc::now())), battery_percent: battery as u32,
                })) }]
            }
            _ = consciousness.tick() => vec![consciousness_report(&handle, Utc::now())],
            _ = wake.notified() => {
                // A command changed the sampling period: the next tick follows the new period.
                let period = Duration::from_millis(u64::from(handle.sampling_interval_ms(Utc::now())));
                next_tick = (last_tick + period).max(Instant::now());
                Vec::new()
            }
        };
        for msg in msgs {
            if tx.send(msg).await.is_err() {
                return; // the session ended
            }
        }
    }
}
