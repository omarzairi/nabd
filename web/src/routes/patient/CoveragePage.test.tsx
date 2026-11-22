import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { CoveragePage } from './CoveragePage';
import { PATIENT_ID, renderWithProviders } from '@/test/render';
import { GATEWAY, server } from '@/test/server';

const CHECK = `${GATEWAY}/api/hub/fhir/CoverageEligibilityRequest/:operation`;
const HISTORY = `${GATEWAY}/api/hub/fhir/ExplanationOfBenefit`;
const fhir = { headers: { 'Content-Type': 'application/fhir+json' } };

const openRights = {
  resourceType: 'CoverageEligibilityResponse',
  status: 'active',
  purpose: ['validation', 'benefits'],
  patient: { reference: `Patient/${PATIENT_ID}` },
  created: '2026-11-17T09:15:02Z',
  insurer: { display: 'CNAM (simulation Nabd)' },
  outcome: 'complete',
  insurance: [
    {
      inforce: true,
      benefitPeriod: { start: '2026-01-01', end: '2026-12-31' },
      item: [
        {
          excluded: false,
          benefit: [
            { type: { coding: [{ code: 'benefit' }] }, allowedMoney: { value: 450, currency: 'TND' }, usedMoney: { value: 180, currency: 'TND' } },
            { type: { coding: [{ code: 'copay-percent' }] }, allowedUnsignedInt: 30 },
          ],
        },
      ],
    },
  ],
};

const emptyHistory = { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] };

describe('CoveragePage', () => {
  it('asks the hub in FHIR for the signed-in patient and shows open rights, share and ceiling', async () => {
    const requests: { body: Record<string, unknown>; headers: Headers }[] = [];
    server.use(
      http.post(CHECK, async ({ request, params }) => {
        expect(params.operation).toBe('$check');
        requests.push({ body: (await request.json()) as Record<string, unknown>, headers: request.headers });
        return HttpResponse.json(openRights, fhir);
      }),
      http.get(HISTORY, ({ request }) => {
        expect(new URL(request.url).searchParams.get('patient')).toBe(PATIENT_ID);
        return HttpResponse.json(
          {
            resourceType: 'Bundle',
            type: 'searchset',
            total: 1,
            entry: [
              {
                resource: {
                  resourceType: 'ExplanationOfBenefit',
                  identifier: [{ value: 'BS-2026-000042' }],
                  status: 'active',
                  use: 'claim',
                  patient: { reference: `Patient/${PATIENT_ID}` },
                  created: '2026-09-12',
                  insurer: { display: 'CNAM' },
                  outcome: 'complete',
                  total: [
                    { category: { coding: [{ code: 'submitted' }] }, amount: { value: 45, currency: 'TND' } },
                    { category: { coding: [{ code: 'benefit' }] }, amount: { value: 31.5, currency: 'TND' } },
                  ],
                },
              },
            ],
          },
          fhir,
        );
      }),
    );

    const { token } = renderWithProviders(<CoveragePage />);

    expect(await screen.findByText('Droits ouverts')).toBeInTheDocument();
    expect(screen.getByText('70 %')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Plafond annuel' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByText(/Il vous reste 270,000/)).toBeInTheDocument();

    const [first] = requests;
    expect(first?.headers.get('Authorization')).toBe(`Bearer ${token}`);
    expect(first?.headers.get('Content-Type')).toContain('application/fhir+json');
    expect(first?.body).toMatchObject({
      resourceType: 'CoverageEligibilityRequest',
      status: 'active',
      patient: { reference: `Patient/${PATIENT_ID}` },
      item: [{ category: { coding: [{ code: 'CONSULTATION' }] } }],
    });

    const history = await screen.findByText('BS-2026-000042');
    const row = history.closest('li');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText('Part CNAM')).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText(/31,500/)).toBeInTheDocument();
  });

  it('checks again for another kind of care', async () => {
    const asked: string[] = [];
    server.use(
      http.post(CHECK, async ({ request }) => {
        const body = (await request.json()) as { item: { category: { coding: { code: string }[] } }[] };
        asked.push(body.item[0]?.category.coding[0]?.code ?? '');
        return HttpResponse.json(openRights, fhir);
      }),
      http.get(HISTORY, () => HttpResponse.json(emptyHistory, fhir)),
    );
    renderWithProviders(<CoveragePage />);
    await screen.findByText('Droits ouverts');

    await userEvent.selectOptions(screen.getByLabelText('Type de soin'), 'RADIOLOGIE');
    await screen.findByText('Droits ouverts');
    expect(asked).toEqual(['CONSULTATION', 'RADIOLOGIE']);
    expect(await screen.findByText('Aucun bulletin de soins liquidé cette année')).toBeInTheDocument();
  });

  it('explains closed rights without presenting them as an error', async () => {
    server.use(
      http.post(CHECK, () =>
        HttpResponse.json(
          { ...openRights, disposition: 'Droits fermés : COTISATIONS_INSUFFISANTES', insurance: [{ inforce: false }] },
          fhir,
        ),
      ),
      http.get(HISTORY, () => HttpResponse.json(emptyHistory, fhir)),
    );
    renderWithProviders(<CoveragePage />);

    expect(await screen.findByText('Droits fermés')).toBeInTheDocument();
    expect(screen.getByText(/Une urgence n’est jamais refusée/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders a FHIR OperationOutcome in French when the CNAM is unavailable', async () => {
    server.use(
      http.post(CHECK, () =>
        HttpResponse.json(
          { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'transient', diagnostics: 'Le service CNAM ne répond pas (disjoncteur ouvert).' }] },
          { status: 503, headers: { 'Content-Type': 'application/fhir+json', 'Retry-After': '20' } },
        ),
      ),
      http.get(HISTORY, () => HttpResponse.json(emptyHistory, fhir)),
    );
    renderWithProviders(<CoveragePage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Le service est momentanément indisponible');
    expect(alert).toHaveTextContent('Le service CNAM ne répond pas (disjoncteur ouvert).');
    expect(alert).toHaveTextContent('Nouvel essai possible dans 20 s.');
    expect(within(alert).getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});
