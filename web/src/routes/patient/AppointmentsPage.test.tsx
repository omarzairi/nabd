import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';

import { AppointmentsPage } from './AppointmentsPage';
import type { Appointment, Practitioner, Slot } from '@/api/rest/portal';
import { PATIENT_ID, renderWithProviders } from '@/test/render';
import { GATEWAY, server } from '@/test/server';

const PORTAL = `${GATEWAY}/api/portal/v1`;
const DOCTOR = '0190a000-0000-7000-8001-000000000002';
const inDays = (days: number, hour: number): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString();
};

const practitioner: Practitioner = {
  id: DOCTOR,
  title: 'Dr',
  givenName: 'Ines',
  familyName: 'Chaabane',
  role: 'PHYSICIAN',
  specialty: 'PNEUMOLOGY',
  acceptsTeleconsultation: true,
};

const slot = (id: string, days: number, hour: number): Slot => ({
  id,
  practitionerId: DOCTOR,
  start: inDays(days, hour),
  end: inDays(days, hour + 1),
  status: 'FREE',
  mode: 'IN_PERSON',
  emergencyReserved: false,
});
const SLOT_A = slot('0190a000-0000-7000-8002-00000000000a', 2, 9);
const SLOT_B = slot('0190a000-0000-7000-8002-00000000000b', 3, 10);

const existing: Appointment = {
  id: '0190a000-0000-7000-8003-000000000009',
  patientId: PATIENT_ID,
  practitionerId: DOCTOR,
  slotId: '0190a000-0000-7000-8002-000000000001',
  start: inDays(5, 8),
  end: inDays(5, 9),
  status: 'BOOKED',
  type: 'ROUTINE',
  mode: 'IN_PERSON',
  reason: 'Suivi BPCO',
  createdAt: '2026-11-01T08:00:00Z',
  updatedAt: '2026-11-01T08:00:00Z',
};

function mockPortal(appointments: Appointment[] = [existing]) {
  server.use(
    http.get(`${PORTAL}/practitioners`, () => HttpResponse.json({ items: [practitioner], nextCursor: null })),
    http.get(`${PORTAL}/practitioners/:id/slots`, ({ request }) => {
      expect(new URL(request.url).searchParams.get('status')).toBe('FREE');
      return HttpResponse.json({ items: [SLOT_A, SLOT_B], nextCursor: null });
    }),
    http.get(`${PORTAL}/patients/:patientId/appointments`, () => HttpResponse.json({ items: appointments, nextCursor: null })),
  );
}

const problem = (status: number, detail: string) =>
  HttpResponse.json(
    { type: 'https://nabd.tn/problems/conflict', title: 'Conflict', status, detail, code: 'SLOT_ALREADY_BOOKED' },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

describe('AppointmentsPage', () => {
  it('lists the upcoming appointments of the signed-in patient', async () => {
    mockPortal();
    renderWithProviders(<AppointmentsPage />);
    expect(await screen.findByText('Suivi BPCO')).toBeInTheDocument();
    expect(screen.getByText(/Dr Ines Chaabane, pneumologie/)).toBeInTheDocument();
    expect(screen.getByText('Confirmé')).toBeInTheDocument();
  });

  it('books a slot with an Idempotency-Key and refreshes the list', async () => {
    mockPortal([]);
    const created: { key: string | null; body: unknown; auth: string | null }[] = [];
    server.use(
      http.post(`${PORTAL}/patients/:patientId/appointments`, async ({ request, params }) => {
        expect(params.patientId).toBe(PATIENT_ID);
        created.push({ key: request.headers.get('Idempotency-Key'), body: await request.json(), auth: request.headers.get('Authorization') });
        return HttpResponse.json(
          { ...existing, id: '0190a000-0000-7000-8003-0000000000aa', slotId: SLOT_A.id, start: SLOT_A.start, end: SLOT_A.end, reason: 'Essoufflement' },
          { status: 201, headers: { Location: '/appointments/0190a000-0000-7000-8003-0000000000aa', ETag: '"1"' } },
        );
      }),
    );
    const user = userEvent.setup();
    const { token } = renderWithProviders(<AppointmentsPage />);

    expect(await screen.findByText('Aucun rendez-vous à venir')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Prendre un rendez-vous' }));

    const dialog = await screen.findByRole('dialog', { name: 'Prendre un rendez-vous' });
    const confirm = within(dialog).getByRole('button', { name: 'Prendre ce rendez-vous' });
    expect(confirm).toBeDisabled();

    const radios = await within(dialog).findAllByRole('radio');
    await user.click(radios[0] as HTMLElement);
    await user.type(within(dialog).getByLabelText('Motif de la consultation'), 'Essoufflement');
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(created).toHaveLength(1);
    expect(created[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(created[0]?.auth).toBe(`Bearer ${token}`);
    expect(created[0]?.body).toEqual({ slotId: SLOT_A.id, reason: 'Essoufflement', mode: 'IN_PERSON' });
  });

  it('requires a reason before sending anything', async () => {
    mockPortal([]);
    const user = userEvent.setup();
    renderWithProviders(<AppointmentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Prendre un rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    await user.click((await within(dialog).findAllByRole('radio'))[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Prendre ce rendez-vous' }));
    expect(within(dialog).getByText('Indiquez le motif de la consultation.')).toBeInTheDocument();
  });

  it('shows a 409 problem in French, reuses the key on retry and renews it for another slot', async () => {
    mockPortal([]);
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${PORTAL}/patients/:patientId/appointments`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return problem(409, 'Ce créneau vient d’être réservé par un autre patient.');
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<AppointmentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Prendre un rendez-vous' }));
    const dialog = await screen.findByRole('dialog');
    const radios = await within(dialog).findAllByRole('radio');
    await user.click(radios[0] as HTMLElement);
    await user.type(within(dialog).getByLabelText('Motif de la consultation'), 'Contrôle');
    const confirm = within(dialog).getByRole('button', { name: 'Prendre ce rendez-vous' });

    await user.click(confirm);
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Cette action entre en conflit avec l’état actuel');
    expect(alert).toHaveTextContent('Ce créneau vient d’être réservé par un autre patient.');
    expect(alert).toHaveTextContent('Code SLOT_ALREADY_BOOKED');

    // Same request again: same key, so the server can deduplicate.
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click(confirm);
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);

    // Another slot is another intent: new key.
    await waitFor(() => expect(confirm).toBeEnabled());
    await user.click((await within(dialog).findAllByRole('radio'))[1] as HTMLElement);
    await user.click(confirm);
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('cancels an appointment with the reason given', async () => {
    mockPortal();
    let cancelled: URL | undefined;
    server.use(
      http.delete(`${PORTAL}/appointments/:appointmentId`, ({ request }) => {
        cancelled = new URL(request.url);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<AppointmentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Annuler' }));
    const dialog = await screen.findByRole('dialog', { name: 'Annuler ce rendez-vous ?' });
    await user.type(within(dialog).getByLabelText('Motif de l’annulation (facultatif)'), 'Empêchement');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le rendez-vous' }));

    await waitFor(() => expect(cancelled).toBeDefined());
    expect(cancelled?.pathname).toBe(`/api/portal/v1/appointments/${existing.id}`);
    expect(cancelled?.searchParams.get('reason')).toBe('Empêchement');
  });

  it('moves an appointment using the current ETag as If-Match', async () => {
    mockPortal();
    let update: { ifMatch: string | null; body: unknown } | undefined;
    server.use(
      http.get(`${PORTAL}/appointments/:appointmentId`, () => HttpResponse.json(existing, { headers: { ETag: '"v7"' } })),
      http.put(`${PORTAL}/appointments/:appointmentId`, async ({ request }) => {
        update = { ifMatch: request.headers.get('If-Match'), body: await request.json() };
        return HttpResponse.json({ ...existing, slotId: SLOT_B.id, start: SLOT_B.start, end: SLOT_B.end }, { headers: { ETag: '"v8"' } });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<AppointmentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Déplacer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Déplacer le rendez-vous' });
    await user.click((await within(dialog).findAllByRole('radio'))[1] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Déplacer à ce créneau' }));

    await waitFor(() => expect(update).toBeDefined());
    expect(update?.ifMatch).toBe('"v7"');
    expect(update?.body).toEqual({ slotId: SLOT_B.id, reason: 'Suivi BPCO', mode: 'IN_PERSON' });
  });
});
