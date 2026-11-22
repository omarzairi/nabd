//! Device session against an in-process fake telemetry `DeviceGateway` server.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use chrono::Utc;
use device_simulator::device::{self, SessionConfig};
use device_simulator::fleet::DeviceHandle;
use device_simulator::proto::device_command::Command;
use device_simulator::proto::device_gateway_server::{DeviceGateway, DeviceGatewayServer};
use device_simulator::proto::device_message::Payload;
use device_simulator::proto::server_message::Payload as ServerPayload;
use device_simulator::proto::{
    Ack, DeviceCommand, DeviceMessage, IncreaseSamplingRate, RequestConsciousnessCheck, ServerMessage,
};
use device_simulator::scenario::profile::Profiles;
use device_simulator::scenario::{Spo2Scale, VitalKind, Vitals};
use device_simulator::seed::DeviceSpec;
use device_simulator::token::StaticToken;
use tokio::sync::{mpsc, watch};
use tokio_stream::StreamExt;
use tokio_stream::wrappers::{ReceiverStream, TcpListenerStream};
use tonic::{Request, Response, Status, Streaming};

#[derive(Debug, Clone)]
enum Event {
    Connected { session: usize, authorization: Option<String> },
    Message { session: usize, message: DeviceMessage },
}

/// How the fake server behaves in a session.
#[derive(Clone, Copy)]
enum Script {
    /// Acknowledge the first tick, then close the stream after `close_after` vital samples.
    AckFirstTickThenClose { close_after: usize },
    /// Acknowledge every vital and send the commands once.
    AckAndCommand,
}

struct Fake {
    sessions: AtomicUsize,
    scripts: Vec<Script>,
    events: mpsc::UnboundedSender<Event>,
}

#[tonic::async_trait]
impl DeviceGateway for Fake {
    type ConnectStream = ReceiverStream<Result<ServerMessage, Status>>;

    async fn connect(
        &self,
        request: Request<Streaming<DeviceMessage>>,
    ) -> Result<Response<Self::ConnectStream>, Status> {
        let session = self.sessions.fetch_add(1, Ordering::SeqCst);
        let authorization = request.metadata().get("authorization").and_then(|v| v.to_str().ok()).map(String::from);
        let _ = self.events.send(Event::Connected { session, authorization });
        let script = self.scripts.get(session).copied().unwrap_or(Script::AckAndCommand);
        let events = self.events.clone();
        let (tx, rx) = mpsc::channel(64);
        let mut inbound = request.into_inner();
        tokio::spawn(async move {
            let mut vitals = 0usize;
            let mut commanded = false;
            while let Some(Ok(message)) = inbound.next().await {
                let _ = events.send(Event::Message { session, message: message.clone() });
                let Some(Payload::Vital(v)) = message.payload else { continue };
                vitals += 1;
                match script {
                    Script::AckFirstTickThenClose { close_after } => {
                        if vitals == 2 {
                            let _ = tx.send(Ok(ack(v.sequence))).await;
                        }
                        if vitals >= close_after {
                            return; // dropping tx ends the stream: the device must reconnect
                        }
                    }
                    Script::AckAndCommand => {
                        let _ = tx.send(Ok(ack(v.sequence))).await;
                        if !commanded {
                            commanded = true;
                            let _ = tx
                                .send(Ok(command(Command::IncreaseSamplingRate(IncreaseSamplingRate {
                                    sampling_interval_ms: 150,
                                    duration: Some(prost_types::Duration { seconds: 60, nanos: 0 }),
                                }))))
                                .await;
                            let _ = tx
                                .send(Ok(command(Command::RequestConsciousnessCheck(RequestConsciousnessCheck {
                                    timeout: Some(prost_types::Duration { seconds: 60, nanos: 0 }),
                                }))))
                                .await;
                        }
                    }
                }
            }
        });
        Ok(Response::new(ReceiverStream::new(rx)))
    }
}

fn ack(sequence: u64) -> ServerMessage {
    ServerMessage { payload: Some(ServerPayload::Ack(Ack { sequence, received_at: None })) }
}

fn command(c: Command) -> ServerMessage {
    ServerMessage {
        payload: Some(ServerPayload::Command(DeviceCommand {
            command_id: "0190a000-0000-7000-800b-000000000001".into(),
            issued_at: None,
            trigger_risk: 3,
            reason: "NEWS2 = 5 (risque moyen) : surveillance rapprochée".into(),
            command: Some(c),
        })),
    }
}

async fn start_fake(scripts: Vec<Script>) -> (String, mpsc::UnboundedReceiver<Event>) {
    let (events, rx) = mpsc::unbounded_channel();
    let fake = Arc::new(Fake { sessions: AtomicUsize::new(0), scripts, events });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        tonic::transport::Server::builder()
            .add_service(DeviceGatewayServer::from_arc(fake))
            .serve_with_incoming(TcpListenerStream::new(listener))
            .await
            .unwrap();
    });
    (url, rx)
}

fn device() -> Arc<DeviceHandle> {
    let spec = DeviceSpec {
        device_id: "NBD-DEV-0001".into(),
        patient_id: "0190a000-0000-7000-8000-000000000001".into(),
        model: "Nabd Band v2".into(),
        firmware_version: "1.4.2".into(),
        sampling_interval_ms: 200,
        has_accelerometer: false,
        capabilities: vec![VitalKind::HeartRate, VitalKind::Spo2],
        spo2_scale: Spo2Scale::Scale1,
        on_supplemental_oxygen: false,
        baseline: Vitals {
            heart_rate: 74.0,
            respiratory_rate: 16.0,
            spo2: 97.0,
            systolic_bp: 132.0,
            diastolic_bp: 82.0,
            temperature: 36.8,
            blood_glucose: None,
        },
        targets: HashMap::new(),
    };
    let profiles = Profiles::load_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("scenarios")).unwrap();
    Arc::new(DeviceHandle::new(spec, &profiles, Utc::now(), 1))
}

fn config(url: String) -> SessionConfig {
    SessionConfig {
        backoff_base: Duration::from_millis(20),
        backoff_max: Duration::from_millis(200),
        connect_timeout: Duration::from_secs(2),
        ..SessionConfig::new(url)
    }
}

/// Collects events until `done` returns true (or fails after 10 s).
async fn collect(rx: &mut mpsc::UnboundedReceiver<Event>, mut done: impl FnMut(&[Event]) -> bool) -> Vec<Event> {
    let mut events = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while !done(&events) {
        match tokio::time::timeout_at(deadline, rx.recv()).await {
            Ok(Some(e)) => events.push(e),
            _ => panic!("timeout; events so far: {events:#?}"),
        }
    }
    events
}

fn messages(events: &[Event], session: usize) -> Vec<DeviceMessage> {
    events
        .iter()
        .filter_map(|e| match e {
            Event::Message { session: s, message } if *s == session => Some(message.clone()),
            _ => None,
        })
        .collect()
}

fn vital_sequences(msgs: &[DeviceMessage]) -> Vec<u64> {
    msgs.iter()
        .filter_map(|m| match &m.payload {
            Some(Payload::Vital(v)) => Some(v.sequence),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn device_sends_hello_vitals_and_applies_server_commands() {
    let (url, mut rx) = start_fake(vec![Script::AckAndCommand]).await;
    let handle = device();
    let (stop, shutdown) = watch::channel(false);
    let task =
        tokio::spawn(device::run(handle.clone(), Arc::new(StaticToken("test-token".into())), config(url), shutdown));

    let events = collect(&mut rx, |ev| {
        messages(ev, 0).iter().filter(|m| matches!(m.payload, Some(Payload::CommandResult(_)))).count() >= 2
    })
    .await;
    assert!(matches!(&events[0], Event::Connected { session: 0, authorization: Some(a) } if a == "Bearer test-token"));
    let msgs = messages(&events, 0);
    let Some(Payload::Hello(hello)) = &msgs[0].payload else {
        panic!("first message must be DeviceHello: {:?}", msgs[0])
    };
    assert_eq!(
        (hello.device_id.as_str(), hello.sampling_interval_ms, hello.capabilities.len()),
        ("NBD-DEV-0001", 200, 2)
    );
    let results: Vec<_> = msgs
        .iter()
        .filter_map(|m| match &m.payload {
            Some(Payload::CommandResult(r)) => Some(r.clone()),
            _ => None,
        })
        .collect();
    assert!(results.iter().all(|r| r.applied && r.command_id == "0190a000-0000-7000-800b-000000000001"));
    let reports = msgs.iter().filter(|m| matches!(m.payload, Some(Payload::Consciousness(_)))).count();
    assert!(reports >= 2, "a consciousness report at start and one on request ({reports})");
    assert_eq!(handle.device_view().sampling_interval_ms, 150, "IncreaseSamplingRate applied");
    assert!(handle.device_view().connected);
    let seqs = vital_sequences(&msgs);
    assert!(seqs.windows(2).all(|w| w[1] > w[0]), "sequences strictly increase: {seqs:?}");

    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(5), task).await.unwrap().unwrap();
    assert!(!handle.device_view().connected);
}

#[tokio::test]
async fn device_reconnects_with_backoff_and_resends_unacknowledged_samples() {
    let (url, mut rx) = start_fake(vec![Script::AckFirstTickThenClose { close_after: 6 }, Script::AckAndCommand]).await;
    let handle = device();
    let (stop, shutdown) = watch::channel(false);
    let task =
        tokio::spawn(device::run(handle.clone(), Arc::new(StaticToken("test-token".into())), config(url), shutdown));

    let events = collect(&mut rx, |ev| vital_sequences(&messages(ev, 1)).len() >= 8).await;
    let first = vital_sequences(&messages(&events, 0));
    let second = messages(&events, 1);
    assert!(matches!(second[0].payload, Some(Payload::Hello(_))), "a new session starts with DeviceHello");
    let acked = first[1]; // the fake server acknowledged the first tick (two samples)
    let resent: Vec<u64> = vital_sequences(&second).into_iter().take_while(|s| first.contains(s)).collect();
    let unacked: Vec<u64> = first.iter().copied().filter(|s| *s > acked).collect();
    assert!(!unacked.is_empty());
    assert_eq!(
        &resent[..unacked.len().min(resent.len())],
        &unacked[..unacked.len().min(resent.len())],
        "unacknowledged samples are re-sent first, in order"
    );
    assert!(resent.len() >= unacked.len(), "every unacknowledged sample is re-sent: {resent:?} vs {unacked:?}");
    assert!(resent.iter().all(|s| *s > acked), "acknowledged samples are never re-sent");

    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(5), task).await.unwrap().unwrap();
}

/// Review fix 3: a backlog larger than the outbound channel must neither block the reconnection nor the shutdown.
#[tokio::test]
async fn reconnect_with_a_backlog_larger_than_the_channel_does_not_deadlock() {
    let (url, mut rx) =
        start_fake(vec![Script::AckFirstTickThenClose { close_after: 20 }, Script::AckAndCommand]).await;
    let handle = device();
    let (stop, shutdown) = watch::channel(false);
    let cfg = SessionConfig { channel_capacity: 4, ..config(url) };
    let task = tokio::spawn(device::run(handle.clone(), Arc::new(StaticToken("test-token".into())), cfg, shutdown));

    // 18 unacknowledged samples are re-sent through a 4-message channel, then new ticks follow.
    let events = collect(&mut rx, |ev| vital_sequences(&messages(ev, 1)).len() >= 24).await;
    let first = vital_sequences(&messages(&events, 0));
    let second = vital_sequences(&messages(&events, 1));
    let unacked: Vec<u64> = first.iter().copied().filter(|s| *s > first[1]).collect();
    assert!(unacked.len() > 4, "the backlog must exceed the channel capacity");
    assert_eq!(&second[..unacked.len()], &unacked[..], "the whole backlog is re-sent, in order");

    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(5), task).await.expect("shutdown must not hang").unwrap();
}
