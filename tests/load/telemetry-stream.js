// k6 load test — 200 simulated home devices streaming vitals over gRPC (S4 telemetry, DeviceGateway/Connect)
// for 2 minutes, while one clinician-side subscriber measures ingest-to-alert latency (AlertService/SubscribeAlerts).
// Runs inside the compose network (native gRPC is not published on the host): see tests/README.md.
import grpc from 'k6/net/grpc';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { clearInterval, setInterval, setTimeout } from 'k6/timers';
import { clientCredentialsToken } from './lib/auth.js';

const TELEMETRY_ADDR = __ENV.TELEMETRY_GRPC_ADDR || 'telemetry:9090';
// buf export of contracts/proto (includes the buf/validate dependency), see tests/README.md.
const PROTO_DIR = __ENV.PROTO_DIR || './.proto';
const DEVICES = Number(__ENV.DEVICES || 200);
const STREAM_SECONDS = Number(__ENV.STREAM_SECONDS || 120);
const SAMPLE_INTERVAL_MS = Number(__ENV.SAMPLE_INTERVAL_MS || 1000);
// One device in ABNORMAL_EVERY streams a deteriorating patient so that NEWS2 raises alerts during the run.
const ABNORMAL_EVERY = Number(__ENV.ABNORMAL_EVERY || 20);
// Load-test fleet: NBD-DEV-1001.. (the demo simulator owns NBD-DEV-0001..0006).
const DEVICE_BASE = 1000;

const client = new grpc.Client();
client.load([PROTO_DIR], 'nabd/telemetry/v1/telemetry.proto');

const ingestToAck = new Trend('ingest_to_ack', true);
const ingestToAlert = new Trend('ingest_to_alert', true);
const samplesSent = new Counter('samples_sent');
const streamErrors = new Counter('stream_errors');
const alertsReceived = new Counter('alerts_received');

export const options = {
  setupTimeout: '30s',
  scenarios: {
    devices: {
      executor: 'per-vu-iterations',
      exec: 'device',
      vus: DEVICES,
      iterations: 1,
      maxDuration: `${STREAM_SECONDS + 30}s`,
    },
    alerts: {
      executor: 'per-vu-iterations',
      exec: 'alertWatcher',
      vus: 1,
      iterations: 1,
      maxDuration: `${STREAM_SECONDS + 30}s`,
    },
  },
  thresholds: {
    ingest_to_alert: ['p(95)<1000'],
    ingest_to_ack: ['p(95)<250'],
    alerts_received: ['count>0'],
    stream_errors: ['count==0'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  return {
    deviceToken: clientCredentialsToken(
      __ENV.DEVICE_CLIENT_ID || 'svc-simulator',
      __ENV.DEVICE_CLIENT_SECRET || __ENV.SVC_SIMULATOR_CLIENT_SECRET,
    ),
    alertToken: clientCredentialsToken(
      __ENV.ALERT_CLIENT_ID || 'svc-dashboard',
      __ENV.ALERT_CLIENT_SECRET || __ENV.SVC_DASHBOARD_CLIENT_SECRET,
    ),
  };
}

function pad(value, width) {
  return String(value).padStart(width, '0');
}

/** Synthetic UUIDv7-shaped patient id per load device (seed patients use ...-8000-00000000000N). */
function patientIdFor(deviceNumber) {
  return `0190a000-0000-7000-8000-00000001${pad(deviceNumber, 4)}`;
}

// LOINC and unit pairs required by the VitalSample CEL rule.
const VITALS = {
  heartRate: { type: 'VITAL_TYPE_HEART_RATE', loincCode: '8867-4', unit: '/min', normal: 72, abnormal: 148 },
  respiratoryRate: { type: 'VITAL_TYPE_RESPIRATORY_RATE', loincCode: '9279-1', unit: '/min', normal: 15, abnormal: 29 },
  spo2: { type: 'VITAL_TYPE_SPO2', loincCode: '59408-5', unit: '%', normal: 97, abnormal: 86 },
};

function jitter(value) {
  return Math.round((value + (Math.random() - 0.5) * 2) * 10) / 10;
}

export function device(data) {
  const deviceNumber = DEVICE_BASE + __VU;
  const deviceId = `NBD-DEV-${pad(deviceNumber, 4)}`;
  const patientId = patientIdFor(deviceNumber);
  const abnormal = __VU % ABNORMAL_EVERY === 0;
  const sentAt = {};
  let sequence = 0;

  client.connect(TELEMETRY_ADDR, { plaintext: true, timeout: '10s' });
  const stream = new grpc.Stream(client, 'nabd.telemetry.v1.DeviceGateway/Connect', {
    metadata: { authorization: `Bearer ${data.deviceToken}` },
  });

  stream.on('data', (message) => {
    if (message.ack) {
      const seq = String(message.ack.sequence);
      if (sentAt[seq] !== undefined) {
        ingestToAck.add(Date.now() - sentAt[seq]);
        delete sentAt[seq];
      }
    }
  });
  stream.on('error', (err) => {
    streamErrors.add(1);
    console.error(`${deviceId}: ${err.code} ${err.message}`);
  });
  stream.on('end', () => client.close());

  stream.write({
    hello: {
      deviceId,
      patientId,
      firmwareVersion: 'k6-load-1.0',
      capabilities: Object.values(VITALS).map((vital) => vital.type),
      samplingIntervalMs: SAMPLE_INTERVAL_MS,
    },
  });

  const ticker = setInterval(() => {
    for (const vital of Object.values(VITALS)) {
      sequence += 1;
      const now = Date.now();
      sentAt[String(sequence)] = now;
      stream.write({
        vital: {
          patientId,
          deviceId,
          effectiveAt: new Date(now).toISOString(),
          type: vital.type,
          loincCode: vital.loincCode,
          value: jitter(abnormal ? vital.abnormal : vital.normal),
          unit: vital.unit,
          onSupplementalOxygen: false,
          sequence,
        },
      });
      samplesSent.add(1);
    }
  }, SAMPLE_INTERVAL_MS);

  setTimeout(() => {
    clearInterval(ticker);
    check(sequence, { 'device streamed samples': (count) => count > 0 });
    stream.end();
  }, STREAM_SECONDS * 1000);
}

export function alertWatcher(data) {
  client.connect(TELEMETRY_ADDR, { plaintext: true, timeout: '10s' });
  const stream = new grpc.Stream(client, 'nabd.telemetry.v1.AlertService/SubscribeAlerts', {
    metadata: { authorization: `Bearer ${data.alertToken}` },
  });

  stream.on('data', (alert) => {
    // Only alerts raised for the load fleet, the demo simulator keeps running alongside.
    if (!/^NBD-DEV-1\d{3}$/.test(alert.deviceId || '')) {
      return;
    }
    alertsReceived.add(1);
    const evidence = (alert.evidence || []).map((sample) => Date.parse(sample.effectiveAt)).filter((t) => !isNaN(t));
    if (check(evidence, { 'alert carries vital evidence': (times) => times.length > 0 })) {
      // Latest evidence sample is the one that tipped the score: its timestamp is when the device sent it.
      ingestToAlert.add(Date.now() - Math.max(...evidence));
    }
  });
  stream.on('error', (err) => {
    streamErrors.add(1);
    console.error(`alert subscription: ${err.code} ${err.message}`);
  });
  stream.on('end', () => client.close());

  // Empty AlertFilter: every patient, every type, any risk.
  stream.write({});
  setTimeout(() => stream.end(), (STREAM_SECONDS + 5) * 1000);
}
