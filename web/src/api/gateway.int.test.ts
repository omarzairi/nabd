/**
 * Integration suite — needs the running platform (`docker compose --profile apps up`), so it is excluded from
 * the default local run (`.int.test.ts` suffix) and executed in the container phase with `npm run test:int`.
 *
 * It drives the real API clients of the web application through the gateway, once per protocol, with tokens
 * obtained from Keycloak through the dev-only `nabd-e2e` client (direct access grant).
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { createGraphQLClient } from '@/api/graphql/client';
import { PatientListQuery } from '@/api/graphql/documents/patients';
import { monitoring, toApiError } from '@/api/grpc/telemetry';
import { ApiError } from '@/api/problem';
import { hub, summarizeCoverage } from '@/api/rest/hub';
import { portal } from '@/api/rest/portal';
import { session } from '@/auth/session';
import { config } from '@/config';

const PATIENT_FATMA = '0190a000-0000-7000-8000-000000000002';

async function signIn(username: string, password: string): Promise<void> {
  const response = await fetch(`${config.oidcAuthority}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'nabd-e2e', username, password, scope: 'openid' }),
  });
  expect(response.status, 'Keycloak token endpoint').toBe(200);
  const { access_token: accessToken } = (await response.json()) as { access_token: string };
  session.bind(
    () => accessToken,
    () => {},
  );
}

describe('gateway — patient (REST, FHIR)', () => {
  beforeAll(() => signIn('fatma.trabelsi', 'nabd-patient-2026'));

  it('reads the patient with an ETag (REST)', async () => {
    const patient = await portal.getPatient(PATIENT_FATMA);
    expect(patient.value.familyName).toBe('Trabelsi');
    expect(patient.etag).not.toBe('');
  });

  it('refuses another patient’s record with a problem+json 403 or 404 (no BOLA)', async () => {
    const attempt = portal.getPatient('0190a000-0000-7000-8000-000000000001');
    await expect(attempt).rejects.toBeInstanceOf(ApiError);
    await expect(attempt).rejects.toMatchObject({ kind: 'http' });
  });

  it('checks CNAM coverage through the hub (FHIR → SOAP → FHIR)', async () => {
    const summary = summarizeCoverage(await hub.checkCoverage(PATIENT_FATMA, 'CONSULTATION'));
    expect(summary.inforce).toBe(true);
    expect(summary.coveredPercent).toBe(70);
  });
});

describe('gateway — physician (GraphQL, gRPC-Web)', () => {
  beforeAll(() => signIn('dr.chaabane', 'nabd-demo-2026'));

  it('lists patients with Relay pagination (GraphQL)', async () => {
    const client = createGraphQLClient();
    const result = await client.query(PatientListQuery, { first: 2 }).toPromise();
    expect(result.error).toBeUndefined();
    expect(result.data?.patients.edges).toHaveLength(2);
    expect(result.data?.patients.pageInfo.hasNextPage).toBe(true);
  });

  it('reads an aggregated vitals window (gRPC-Web unary)', async () => {
    try {
      const response = await monitoring.getVitalsWindow({ patientId: PATIENT_FATMA, window: { seconds: 300n, nanos: 0 } });
      expect(response.patientId).toBe(PATIENT_FATMA);
    } catch (error) {
      // No sample yet is acceptable; an unreachable or unauthenticated service is not.
      expect(toApiError(error).code).toBe('NOT_FOUND');
    }
  });

  it('receives live samples (gRPC-Web server streaming)', async () => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 20_000);
    let received = 0;
    try {
      for await (const sample of monitoring.watchVitals({ patientId: PATIENT_FATMA }, { signal: abort.signal })) {
        expect(sample.patientId).toBe(PATIENT_FATMA);
        received += 1;
        if (received === 2) break;
      }
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
    expect(received).toBe(2);
  }, 30_000);
});
