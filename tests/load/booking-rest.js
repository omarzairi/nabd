// k6 load test — REST appointment booking through the gateway (S2 patient-portal, /api/portal/*).
// Concurrent patients race for the same free slots: 409 Conflict is a correct business answer, not a failure.
import http from 'k6/http';
import { check, fail } from 'k6';
import { Trend } from 'k6/metrics';
import { passwordToken } from './lib/auth.js';

const API = `${__ENV.GATEWAY_URL || 'http://api-gateway:9080'}/api/portal`;
const PATIENT_ID = __ENV.PATIENT_ID || '0190a000-0000-7000-8000-000000000001'; // Ahmed Ben Salah (seed)
const bookingDuration = new Trend('booking_duration', true);

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409));

export const options = {
  scenarios: {
    booking: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: Number(__ENV.BOOKING_VUS || 50) },
        { duration: '1m', target: Number(__ENV.BOOKING_VUS || 50) },
        { duration: '15s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:slots}': ['p(95)<300'],
    booking_duration: ['p(95)<500'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  const token =
    __ENV.PATIENT_TOKEN ||
    passwordToken(
      __ENV.KC_TEST_CLIENT || fail('set PATIENT_TOKEN or KC_TEST_CLIENT (see tests/README.md)'),
      __ENV.PATIENT_USERNAME || 'ahmed.bensalah',
      __ENV.PATIENT_PASSWORD || 'nabd-patient-2026',
    );
  const headers = { Authorization: `Bearer ${token}` };
  const res = http.get(`${API}/practitioners?limit=50`, { headers, tags: { name: 'practitioners' } });
  if (res.status !== 200) {
    fail(`practitioners: ${res.status}`);
  }
  return { token, practitionerIds: res.json('items').map((p) => p.id) };
}

function uuid() {
  // Idempotency-Key only needs to be unique per attempt.
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));
}

export default function (data) {
  const headers = { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' };
  const practitionerId = data.practitionerIds[Math.floor(Math.random() * data.practitionerIds.length)];

  const slots = http.get(`${API}/practitioners/${practitionerId}/slots?limit=50`, { headers, tags: { name: 'slots' } });
  check(slots, { 'slots listed': (r) => r.status === 200 });
  const free = (slots.json('items') || []).filter((slot) => String(slot.status).toLowerCase() === 'free');
  if (free.length === 0) {
    return;
  }
  const slot = free[Math.floor(Math.random() * free.length)];

  const res = http.post(
    `${API}/patients/${PATIENT_ID}/appointments`,
    JSON.stringify({ slotId: slot.id, reason: 'Test de charge k6' }),
    { headers: { ...headers, 'Idempotency-Key': uuid() }, tags: { name: 'book' } },
  );
  bookingDuration.add(res.timings.duration);
  check(res, { 'booked or slot already taken': (r) => r.status === 201 || r.status === 409 });
}
