// k6 load test — REST appointment booking on S2 patient-portal (contracts/openapi/patient-portal.v1.yaml).
// Concurrent patients race for the same free slots: 409 Conflict is a correct business answer, not a failure.
// Default target: the portal inside the compose network, so the campaign measures the service and not the edge
// limiter (gateway `limit-count` is a per-client protection); PORTAL_BASE_URL points it elsewhere (tests/README.md).
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { passwordToken } from './lib/auth.js';

const API = __ENV.PORTAL_BASE_URL || 'http://patient-portal:8083/api/v1';
const PATIENT_ID = __ENV.PATIENT_ID || '0190a000-0000-7000-8000-000000000001'; // Ahmed Ben Salah (seed)
const SLOT_WINDOW_DAYS = 7; // the portal accepts at most 31 days per slots query
const THINK_TIME_SECONDS = Number(__ENV.THINK_TIME_SECONDS || 1);
const bookingDuration = new Trend('booking_duration', true);

// Only the booking may answer 409 (slot taken by another VU); any other 4xx/5xx counts in http_req_failed.
const BOOKED_OR_TAKEN = http.expectedStatuses({ min: 200, max: 299 }, 409);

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
      __ENV.KC_TEST_CLIENT || fail('set PATIENT_TOKEN or KC_TEST_CLIENT=nabd-e2e (see tests/README.md)'),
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

/** RFC 3339 UTC without milliseconds, as in the contract examples (`2026-11-18T00:00:00Z`). */
function utc(date) {
  return `${date.toISOString().slice(0, 19)}Z`;
}

export default function (data) {
  const headers = { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' };
  const practitionerId = data.practitionerIds[Math.floor(Math.random() * data.practitionerIds.length)];
  const now = new Date();
  const from = utc(now);
  const to = utc(new Date(now.getTime() + SLOT_WINDOW_DAYS * 24 * 3600 * 1000));

  const slots = http.get(
    `${API}/practitioners/${practitionerId}/slots?from=${from}&to=${to}&status=FREE&limit=50`,
    { headers, tags: { name: 'slots' } },
  );
  check(slots, { 'slots listed': (r) => r.status === 200 });
  const free = (slots.status === 200 ? slots.json('items') || [] : []).filter(
    (slot) => String(slot.status).toUpperCase() === 'FREE' && !slot.emergencyReserved,
  );
  if (free.length > 0) {
    const slot = free[Math.floor(Math.random() * free.length)];
    const res = http.post(
      `${API}/patients/${PATIENT_ID}/appointments`,
      JSON.stringify({ slotId: slot.id, reason: 'Test de charge k6' }),
      {
        headers: { ...headers, 'Idempotency-Key': uuid() },
        tags: { name: 'book' },
        responseCallback: BOOKED_OR_TAKEN,
      },
    );
    bookingDuration.add(res.timings.duration);
    check(res, { 'booked or slot already taken': (r) => r.status === 201 || r.status === 409 });
  }
  // Think time: a patient does not hammer the API in a tight loop; keeps the scenario a capacity measure.
  sleep(THINK_TIME_SECONDS);
}
