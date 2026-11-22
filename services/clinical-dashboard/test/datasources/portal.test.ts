import { describe, expect, it } from 'vitest';
import { UpstreamUnavailableError } from '../../src/application/ports.js';
import { PortalRestAdapter } from '../../src/datasources/portal/portal-adapter.js';
import { StaticTokenProvider } from '../../src/datasources/service-token.js';
import { SeedStaffDirectory } from '../../src/seed/seed-loader.js';
import { AHMED, FATMA } from '../fixtures.js';

const BASE = 'http://patient-portal:8083/api/v1';
const staff = new SeedStaffDirectory([
  { id: '0190a000-0000-7000-8001-000000000001', username: 'dr.belhadj', displayName: 'Dr Karim Belhadj' },
]);

const ahmedProfile = {
  id: AHMED,
  cnamIdentifier: '1987654301',
  givenName: 'Ahmed',
  familyName: 'Ben Salah',
  birthDate: '1959-03-14',
  sex: 'MALE',
  service: 'CARDIOLOGY',
  phone: '+21620000001',
  createdAt: '2026-11-17T09:00:00Z',
  updatedAt: '2026-11-17T09:00:00Z',
};

type Handler = (request: Request) => Response | Promise<Response>;

function portal(handler: Handler) {
  const requests: Request[] = [];
  const adapter = new PortalRestAdapter({
    baseUrl: BASE,
    tokens: new StaticTokenProvider('svc-dashboard-token'),
    staff,
    timeoutMs: 1_000,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return handler(request);
    },
  });
  return { adapter, requests };
}

describe('PortalRestAdapter (OpenAPI patient-portal.v1)', () => {
  it('reads the profiles of several patients with the service token; unknown patient → null', async () => {
    const { adapter, requests } = portal((request) =>
      request.url.endsWith(AHMED)
        ? Response.json(ahmedProfile)
        : Response.json({ type: 'about:blank', title: 'Introuvable', status: 404 }, { status: 404 }),
    );

    const [ahmed, fatma] = await adapter.getProfiles([AHMED, FATMA]);

    expect(ahmed).toEqual({
      id: AHMED,
      cnamIdentifier: '1987654301',
      givenName: 'Ahmed',
      familyName: 'Ben Salah',
      birthDate: '1959-03-14',
      sex: 'MALE',
      service: 'CARDIOLOGY',
    });
    expect(fatma).toBeNull();
    expect(requests.map((r) => r.url)).toEqual([`${BASE}/patients/${AHMED}`, `${BASE}/patients/${FATMA}`]);
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer svc-dashboard-token');
  });

  it('flattens the lines of the active prescriptions into the current treatment', async () => {
    const { adapter, requests } = portal(() =>
      Response.json({
        items: [
          {
            id: '0190a000-0000-7000-8004-000000000001',
            patientId: AHMED,
            prescriberId: '0190a000-0000-7000-8001-000000000001',
            issuedAt: '2026-10-28T14:05:00Z',
            status: 'ACTIVE',
            apciRelated: true,
            lines: [
              { lineNumber: 1, codePct: 'PCTF000001', brandName: 'BISONABD 5 mg', dci: 'Bisoprolol', atcCode: 'C07AB07', category: 'E', dosage: '1 comprimé le matin', quantity: 3, priorApprovalRequired: false },
              { lineNumber: 2, codePct: 'PCTF000002', brandName: 'FURONABD 40 mg', dci: 'Furosémide', category: 'V', dosage: '1 comprimé le matin', quantity: 3, priorApprovalRequired: false },
            ],
          },
        ],
        nextCursor: null,
      }),
    );

    const [treatment] = await adapter.getActiveTreatments([AHMED]);

    expect(new URL(requests[0]?.url ?? '').searchParams.get('status')).toBe('ACTIVE');
    expect(treatment).toEqual([
      { codePct: 'PCTF000001', brandName: 'BISONABD 5 mg', dci: 'Bisoprolol', atcCode: 'C07AB07', category: 'E', dosage: '1 comprimé le matin', prescribedAt: '2026-10-28T14:05:00Z', prescriber: 'Dr Karim Belhadj' },
      { codePct: 'PCTF000002', brandName: 'FURONABD 40 mg', dci: 'Furosémide', atcCode: null, category: 'V', dosage: '1 comprimé le matin', prescribedAt: '2026-10-28T14:05:00Z', prescriber: 'Dr Karim Belhadj' },
    ]);
  });

  it('lists the upcoming booked appointments', async () => {
    const { adapter, requests } = portal(() =>
      Response.json({
        items: [
          {
            id: '0190a000-0000-7000-8003-000000000001',
            patientId: AHMED,
            practitionerId: '0190a000-0000-7000-8001-000000000001',
            slotId: '0190a000-0000-7000-8002-000000000001',
            start: '2026-11-18T08:00:00Z',
            end: '2026-11-18T08:30:00Z',
            status: 'BOOKED',
            type: 'ROUTINE',
            mode: 'IN_PERSON',
            reason: 'Consultation de suivi — insuffisance cardiaque',
            createdAt: '2026-11-17T09:00:00Z',
            updatedAt: '2026-11-17T09:00:00Z',
          },
        ],
        nextCursor: null,
      }),
    );

    const [appointments] = await adapter.getUpcomingAppointments([{ patientId: AHMED, from: '2026-11-17T10:30:00Z', limit: 5 }]);

    const query = new URL(requests[0]?.url ?? '').searchParams;
    expect([query.get('status'), query.get('from'), query.get('limit')]).toEqual(['BOOKED', '2026-11-17T10:30:00Z', '5']);
    expect(appointments).toEqual([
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
  });

  it('reports a per-patient failure, and the whole portal as unavailable when every call fails', async () => {
    const partial = portal((request) =>
      request.url.endsWith(AHMED) ? Response.json(ahmedProfile) : new Response('boom', { status: 500 }),
    );
    const [ok, failed] = await partial.adapter.getProfiles([AHMED, FATMA]);
    expect(ok).toMatchObject({ id: AHMED });
    expect(failed).toBeInstanceOf(UpstreamUnavailableError);

    const down = portal(() => new Response('unavailable', { status: 503 }));
    await expect(down.adapter.getProfiles([AHMED, FATMA])).rejects.toBeInstanceOf(UpstreamUnavailableError);

    const unreachable = portal(() => {
      throw new TypeError('fetch failed');
    });
    await expect(unreachable.adapter.getActiveTreatments([AHMED])).rejects.toMatchObject({ datasource: 'patient-portal' });
  });
});
