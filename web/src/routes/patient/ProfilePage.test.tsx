import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { ProfilePage } from './ProfilePage';
import type { Patient } from '@/api/rest/portal';
import { PATIENT_ID, renderWithProviders } from '@/test/render';
import { GATEWAY, server } from '@/test/server';

const URL_PATIENT = `${GATEWAY}/api/portal/v1/patients/:patientId`;

const patient: Patient = {
  id: PATIENT_ID,
  cnamIdentifier: '1987654302',
  givenName: 'Fatma',
  familyName: 'Trabelsi',
  birthDate: '1954-06-02',
  sex: 'FEMALE',
  service: 'PNEUMOLOGY',
  phone: '+21620000002',
  email: 'fatma.trabelsi@nabd.example',
  address: { line: '4 avenue Habib Bourguiba', city: 'Sfax', postalCode: '3000', governorate: 'Sfax' },
  preferredLanguage: 'fr',
  createdAt: '2026-01-05T08:00:00Z',
  updatedAt: '2026-11-17T08:00:00Z',
};

describe('ProfilePage', () => {
  it('sends only the changed contact details as a merge patch guarded by If-Match', async () => {
    let patch: { contentType: string | null; ifMatch: string | null; body: unknown } | undefined;
    server.use(
      http.get(URL_PATIENT, () => HttpResponse.json(patient, { headers: { ETag: '"3"' } })),
      http.patch(URL_PATIENT, async ({ request }) => {
        patch = { contentType: request.headers.get('Content-Type'), ifMatch: request.headers.get('If-Match'), body: await request.json() };
        return HttpResponse.json({ ...patient, phone: '+21620000099' }, { headers: { ETag: '"4"' } });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />);

    const phone = await screen.findByLabelText('Téléphone');
    const save = screen.getByRole('button', { name: 'Enregistrer mes coordonnées' });
    expect(save).toBeDisabled();

    await user.clear(phone);
    await user.type(phone, '+21620000099');
    await user.click(save);

    await waitFor(() => expect(patch).toBeDefined());
    expect(patch?.contentType).toBe('application/merge-patch+json');
    expect(patch?.ifMatch).toBe('"3"');
    expect(patch?.body).toEqual({ phone: '+21620000099' });
    // The form restarts from the stored version, with its new ETag.
    await waitFor(() => expect(screen.getByLabelText('Téléphone')).toHaveValue('+21620000099'));
    expect(screen.getByRole('button', { name: 'Enregistrer mes coordonnées' })).toBeDisabled();
  });

  it('blocks an invalid phone number before any request', async () => {
    server.use(http.get(URL_PATIENT, () => HttpResponse.json(patient, { headers: { ETag: '"3"' } })));
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />);
    const phone = await screen.findByLabelText('Téléphone');
    await user.clear(phone);
    await user.type(phone, '20 000 002');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes coordonnées' }));
    expect(screen.getByText('Saisissez le numéro au format international (+216…).')).toBeInTheDocument();
    expect(phone).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains a 412 as a concurrent modification and offers to reload', async () => {
    server.use(
      http.get(URL_PATIENT, () => HttpResponse.json(patient, { headers: { ETag: '"3"' } })),
      http.patch(URL_PATIENT, () =>
        HttpResponse.json(
          { type: 'about:blank', title: 'Precondition Failed', status: 412, code: 'PRECONDITION_FAILED' },
          { status: 412, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<ProfilePage />);
    const city = await screen.findByLabelText('Ville');
    await user.clear(city);
    await user.type(city, 'Tunis');
    await user.click(screen.getByRole('button', { name: 'Enregistrer mes coordonnées' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('La fiche a été modifiée entre-temps');
    expect(alert).toHaveTextContent('Rechargez la fiche');
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  });
});
