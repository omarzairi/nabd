import { expect, test } from '@playwright/test';
import { accounts, signIn } from '../support/nabd';

// Patient portal (S2): Ahmed books a consultation in the first free slot of his cardiologist, then cancels it.
// The deployment is shared and persistent, and the seed only holds a few free slots (relative to its load date):
// the test gives its slot back so that the next run, or a demo, still finds one.
test('a patient books an appointment through the portal', async ({ browser }) => {
  const patient = await signIn(browser, accounts.ahmed);
  await patient.goto('/patient/rendez-vous');

  await patient.getByRole('button', { name: 'Prendre un rendez-vous' }).first().click();
  const dialog = patient.getByRole('dialog', { name: 'Prendre un rendez-vous' });

  await dialog.getByLabel('Praticien').selectOption({ label: 'Dr Karim Belhadj — Cardiologie' });
  // The free slots are a radio group, one radio per slot.
  await dialog.getByRole('group', { name: 'Créneau' }).getByRole('radio').first().check();
  const reason = `Contrôle tensionnel (test e2e ${Date.now()})`;
  await dialog.getByLabel('Motif de la consultation').fill(reason);
  await dialog.getByRole('button', { name: 'Prendre ce rendez-vous' }).click();

  await expect(patient.getByText(/Rendez-vous pris : /)).toBeVisible();
  const booked = patient.getByRole('listitem').filter({ hasText: reason });
  await expect(booked.getByText('Confirmé')).toBeVisible();

  await booked.getByRole('button', { name: 'Annuler' }).click();
  await patient
    .getByRole('dialog', { name: 'Annuler ce rendez-vous ?' })
    .getByRole('button', { name: 'Annuler le rendez-vous' })
    .click();
  await expect(patient.getByRole('listitem').filter({ hasText: reason }).getByText('Annulé')).toBeVisible();
});
