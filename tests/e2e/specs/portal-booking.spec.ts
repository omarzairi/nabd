import { expect, test } from '@playwright/test';
import { accounts, signIn } from '../support/nabd';

// Patient portal (S2): Ahmed books a consultation from the first free slot of his practitioner.
test('a patient books an appointment through the portal', async ({ browser }) => {
  const patient = await signIn(browser, accounts.ahmed);
  await patient.goto('/patient/rendez-vous');

  await patient.getByRole('button', { name: 'Prendre un rendez-vous' }).first().click();
  const dialog = patient.getByRole('dialog', { name: 'Prendre un rendez-vous' });

  const practitioner = dialog.getByLabel('Praticien');
  await practitioner.selectOption({ index: 1 });
  const slot = dialog.getByLabel('Créneau');
  await expect(slot.locator('option').nth(1)).toBeAttached();
  await slot.selectOption({ index: 1 });
  await dialog.getByLabel('Motif de la consultation').fill('Contrôle tensionnel (test e2e)');
  await dialog.getByRole('button', { name: 'Prendre ce rendez-vous' }).click();

  await expect(patient.getByText(/Rendez-vous pris : /)).toBeVisible();
  await expect(patient.getByText('Aucun rendez-vous à venir')).toBeHidden();
});
