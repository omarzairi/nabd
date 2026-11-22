import { describe, expect, it } from 'vitest';
import { UpstreamUnavailableError } from '../../src/application/ports.js';
import { HubFhirAdapter, toCoverageCheck } from '../../src/datasources/hub/hub-adapter.js';
import { StaticTokenProvider } from '../../src/datasources/service-token.js';
import { FATMA, MOHAMED, SALMA } from '../fixtures.js';

const BASE = 'http://integration-hub:8082';

// Examples of contracts/openapi/integration-hub.v1.yaml (checkCoverageEligibility).
const openRights = {
  resourceType: 'CoverageEligibilityResponse',
  status: 'active',
  purpose: ['validation', 'benefits'],
  patient: { reference: `Patient/${FATMA}`, identifier: { system: 'https://nabd.tn/fhir/sid/cnam-identifiant-unique', value: '1987654302' } },
  created: '2026-11-17T09:15:02Z',
  insurer: { display: 'CNAM (simulation Nabd)' },
  outcome: 'complete',
  insurance: [
    {
      inforce: true,
      benefitPeriod: { start: '2026-01-01', end: '2026-12-31' },
      item: [
        {
          category: { coding: [{ system: 'https://nabd.tn/fhir/CodeSystem/cnam-type-prestation', code: 'CONSULTATION' }] },
          excluded: false,
          benefit: [
            { type: { coding: [{ code: 'benefit' }] }, allowedMoney: { value: 450.0, currency: 'TND' }, usedMoney: { value: 180.0, currency: 'TND' } },
            { type: { coding: [{ code: 'copay-percent' }] }, allowedUnsignedInt: 30 },
          ],
        },
      ],
    },
  ],
};

const closedRights = {
  ...openRights,
  patient: { reference: `Patient/${SALMA}` },
  created: '2026-11-17T09:15:05Z',
  disposition: 'Droits fermés : COTISATIONS_INSUFFISANTES',
  insurance: [{ inforce: false }],
};

describe('FHIR CoverageEligibilityResponse → Coverage (mapping-cnam.md §3)', () => {
  it('maps open rights with the annual ceiling in millimes', () => {
    expect(toCoverageCheck(openRights as never)).toEqual({
      status: 'COVERED',
      closureReason: null,
      fiscalYear: 2026,
      ceiling: { ceilingMillimes: 450_000, consumedMillimes: 180_000, remainingMillimes: 270_000 },
      checkedAt: '2026-11-17T09:15:02Z',
    });
  });

  it('maps closed rights (never an error: the emergency goes on)', () => {
    expect(toCoverageCheck(closedRights as never)).toMatchObject({
      status: 'CLOSED',
      closureReason: 'INSUFFICIENT_CONTRIBUTIONS',
      ceiling: null,
    });
    const expiredCard = {
      ...closedRights,
      disposition: 'Carte de soins expirée',
      error: [{ code: { coding: [{ code: 'CARTE_EXPIREE' }] } }],
    };
    expect(toCoverageCheck(expiredCard as never).closureReason).toBe('CARD_EXPIRED');
  });

  it('maps an unknown insured to UNKNOWN', () => {
    const unknown = { ...openRights, outcome: 'error', insurance: undefined, error: [{ code: { coding: [{ code: 'ASSURE_INCONNU' }] } }] };
    expect(toCoverageCheck(unknown as never)).toMatchObject({ status: 'UNKNOWN', closureReason: null, ceiling: null });
  });
});

describe('HubFhirAdapter (REST/FHIR of integration-hub)', () => {
  function hub(handler: (request: Request) => Response | Promise<Response>) {
    const requests: Array<{ request: Request; body: string }> = [];
    const adapter = new HubFhirAdapter({
      baseUrl: BASE,
      tokens: new StaticTokenProvider('svc-dashboard-token'),
      timeoutMs: 1_000,
      now: () => new Date('2026-11-17T10:30:00Z'),
      fetch: async (input, init) => {
        const request = new Request(input, init);
        requests.push({ request, body: await request.clone().text() });
        return handler(request);
      },
    });
    return { adapter, requests };
  }

  it('posts one $check per patient as FHIR JSON and maps the answers', async () => {
    const { adapter, requests } = hub(async (request) => {
      const body = (await request.json()) as { patient: { reference: string } };
      const answer = body.patient.reference.endsWith(SALMA) ? closedRights : openRights;
      return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/fhir+json' } });
    });

    const [fatma, salma] = await adapter.checkCoverages([FATMA, SALMA]);

    expect(fatma).toMatchObject({ status: 'COVERED' });
    expect(salma).toMatchObject({ status: 'CLOSED' });
    const first = requests[0];
    expect(first?.request.url).toBe(`${BASE}/fhir/CoverageEligibilityRequest/$check`);
    expect(first?.request.headers.get('content-type')).toContain('application/fhir+json');
    expect(first?.request.headers.get('authorization')).toBe('Bearer svc-dashboard-token');
    expect(JSON.parse(first?.body ?? '{}')).toMatchObject({
      resourceType: 'CoverageEligibilityRequest',
      status: 'active',
      purpose: ['validation', 'benefits'],
      patient: { reference: `Patient/${FATMA}` },
      servicedDate: '2026-11-17',
    });
  });

  it('reads an empty searchset without entry as no care sheet', async () => {
    const { adapter } = hub(() => Response.json({ resourceType: 'Bundle', type: 'searchset', total: 0 }));
    expect(await adapter.searchCareSheets(MOHAMED, '2026-01-01', '2026-11-17')).toEqual([]);
  });

  it('reports the hub unavailable on 503 (CNAM unreachable or circuit open)', async () => {
    const { adapter } = hub(() => new Response('{}', { status: 503, headers: { 'retry-after': '5' } }));
    await expect(adapter.checkCoverages([FATMA])).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it('reads the certified care sheets (ExplanationOfBenefit) with amounts in millimes', async () => {
    const { adapter, requests } = hub(() =>
      Response.json({
        resourceType: 'Bundle',
        type: 'searchset',
        total: 1,
        entry: [
          {
            resource: {
              resourceType: 'ExplanationOfBenefit',
              identifier: [{ system: 'https://nabd.tn/fhir/sid/cnam-numero-bs', value: 'BS-2026-000005' }],
              status: 'active',
              use: 'claim',
              patient: { reference: `Patient/${MOHAMED}` },
              created: '2026-03-20',
              insurer: { display: 'CNAM (simulation Nabd)' },
              outcome: 'complete',
              total: [
                { category: { coding: [{ code: 'submitted' }] }, amount: { value: 30.0, currency: 'TND' } },
                { category: { coding: [{ code: 'benefit' }] }, amount: { value: 22.5, currency: 'TND' } },
                { category: { coding: [{ code: 'copay' }] }, amount: { value: 7.5, currency: 'TND' } },
              ],
            },
          },
        ],
      }),
    );

    const sheets = await adapter.searchCareSheets(MOHAMED, '2026-01-01', '2026-11-17');

    const url = new URL(requests[0]?.request.url ?? '');
    expect(url.pathname).toBe('/fhir/ExplanationOfBenefit');
    expect([url.searchParams.get('patient'), url.searchParams.get('from'), url.searchParams.get('to')]).toEqual([
      MOHAMED,
      '2026-01-01',
      '2026-11-17',
    ]);
    expect(sheets).toEqual([
      { number: 'BS-2026-000005', careDate: '2026-03-20', totalMillimes: 30_000n, cnamShareMillimes: 22_500n },
    ]);
  });
});
