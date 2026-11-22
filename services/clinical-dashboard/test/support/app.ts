import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CoverageCheck, News2Record, PatientRecord, VitalsSnapshot } from '../../src/domain/model.js';
import { createDashboard, type DashboardOptions } from '../../src/app.js';
import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { applySeed, loadSeedFile, SeedStaffDirectory } from '../../src/seed/seed-loader.js';
import { FakeHub, FakePortal, FakeTelemetry, RecordingPublisher } from './fakes.js';
import { testVerifier } from './tokens.js';
import { CountingEventTarget } from './sse.js';
import { AHMED, FATMA, LEILA, MOHAMED, SALMA, YOUSSEF } from '../fixtures.js';

export const SEED_PATH = fileURLToPath(new URL('../../../../contracts/seed/seed-data.yaml', import.meta.url));
export const SCHEMA_PATH = fileURLToPath(
  new URL('../../../../contracts/graphql/clinical-dashboard.graphql', import.meta.url),
);
export const SCHEMA_SDL = readFileSync(SCHEMA_PATH, 'utf8');
export const NOW = new Date('2026-11-17T10:30:00Z');

function news2(total: number, risk: News2Record['risk'], heartRate: number): News2Record {
  return {
    total,
    risk,
    spo2Scale: 'SCALE_1',
    components: [{ parameter: 'PULSE', value: heartRate, points: heartRate > 130 ? 3 : heartRate > 110 ? 2 : 0 }],
    redParameter: heartRate > 130 ? 'PULSE' : null,
    complete: true,
    computedAt: '2026-11-17T10:29:55Z',
  };
}

function snapshot(patientId: string, deviceId: string, heartRate: number, score: News2Record | null): VitalsSnapshot {
  return {
    patientId,
    observations: [
      {
        type: 'HEART_RATE',
        loincCode: '8867-4',
        value: heartRate,
        unit: '/min',
        effectiveAt: '2026-11-17T10:29:50Z',
        deviceId,
        news2Points: score?.components[0]?.points ?? null,
      },
    ],
    news2: score,
  };
}

const covered: CoverageCheck = {
  status: 'COVERED',
  closureReason: null,
  fiscalYear: 2026,
  ceiling: null,
  checkedAt: '2026-11-17T10:29:00Z',
};

export interface TestAppOptions extends Partial<DashboardOptions> {
  now?: Date;
}

/** In-process dashboard wired to the seeded in-memory read model and fake datasources. */
export async function createTestApp(options: TestAppOptions = {}) {
  const seed = await loadSeedFile(SEED_PATH, new Date('2026-11-17T06:00:00Z'));
  const repository = new InMemoryReadModelRepository();
  await applySeed(repository, seed);

  const portal = new FakePortal();
  for (const p of seed.patients) {
    portal.profiles.set(p.id, {
      id: p.id,
      cnamIdentifier: p.cnamIdentifier,
      givenName: p.givenName,
      familyName: p.familyName,
      birthDate: p.birthDate,
      sex: p.sex,
      service: p.service,
    });
  }
  portal.treatments.set(AHMED, [
    {
      codePct: 'PCTF000001',
      brandName: 'BISONABD 5 mg',
      dci: 'Bisoprolol',
      atcCode: 'C07AB07',
      category: 'E',
      dosage: '1 comprimé le matin',
      prescribedAt: '2026-10-28T14:05:00Z',
      prescriber: 'Dr Karim Belhadj',
    },
  ]);
  portal.appointments.set(AHMED, [
    {
      id: '0190a000-0000-7000-8003-000000000001',
      start: '2026-11-18T08:00:00Z',
      end: '2026-11-18T08:30:00Z',
      status: 'BOOKED',
      type: 'ROUTINE',
      mode: 'IN_PERSON',
      reason: 'Consultation de suivi — insuffisance cardiaque',
      practitioner: 'Dr Karim Belhadj',
    },
  ]);

  const telemetry = new FakeTelemetry();
  telemetry.snapshots.set(AHMED, snapshot(AHMED, 'NBD-DEV-0001', 132, news2(9, 'HIGH', 132)));
  telemetry.snapshots.set(FATMA, snapshot(FATMA, 'NBD-DEV-0002', 112, news2(8, 'HIGH', 112)));
  telemetry.snapshots.set(MOHAMED, snapshot(MOHAMED, 'NBD-DEV-0003', 72, news2(0, 'LOW', 72)));
  telemetry.snapshots.set(LEILA, snapshot(LEILA, 'NBD-DEV-0004', 125, news2(5, 'MEDIUM', 125)));
  telemetry.snapshots.set(YOUSSEF, snapshot(YOUSSEF, 'NBD-DEV-0005', 88, news2(0, 'LOW', 88)));
  telemetry.snapshots.set(SALMA, snapshot(SALMA, 'NBD-DEV-0006', 134, news2(9, 'HIGH', 134)));

  const hub = new FakeHub();
  for (const id of [AHMED, MOHAMED, LEILA, YOUSSEF]) hub.coverages.set(id, covered);
  hub.coverages.set(FATMA, {
    ...covered,
    ceiling: { ceilingMillimes: 450000, consumedMillimes: 180000, remainingMillimes: 270000 },
  });
  hub.coverages.set(SALMA, { ...covered, status: 'CLOSED', closureReason: 'INSUFFICIENT_CONTRIBUTIONS' });

  const publisher = new RecordingPublisher();
  const eventTarget = new CountingEventTarget();
  const now = options.now ?? NOW;
  const dashboard = createDashboard({
    repository,
    portal,
    telemetry,
    hub,
    publisher,
    staff: new SeedStaffDirectory(seed.staff),
    verifier: testVerifier,
    clock: { now: () => now },
    eventTarget,
    options: {
      schemaSdl: SCHEMA_SDL,
      production: options.production ?? false,
      maxDepth: options.maxDepth ?? 8,
      maxCost: options.maxCost ?? 5000,
      persistedDocuments: options.persistedDocuments ?? null,
      vitalsNews2RefreshMs: options.vitalsNews2RefreshMs ?? 60_000,
    },
  });

  async function gql<T = any>(
    query: string,
    { token, variables }: { token?: string; variables?: Record<string, unknown> } = {},
  ): Promise<{ status: number; body: { data?: T; errors?: Array<{ message: string; path?: string[]; extensions?: any }> } }> {
    const response = await dashboard.yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/graphql-response+json, application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    return { status: response.status, body: (await response.json()) as any };
  }

  const patient = (id: string): PatientRecord => {
    const found = seed.patients.find((p) => p.id === id);
    if (!found) throw new Error(`unknown seed patient ${id}`);
    return found;
  };

  return { ...dashboard, repository, portal, telemetry, hub, publisher, eventTarget, gql, patient, seed };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;
