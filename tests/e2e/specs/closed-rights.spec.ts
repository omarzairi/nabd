import { expect, test } from '@playwright/test';
import { accounts, acknowledgeIntervention, openInterventionFor, signIn, triggerScenario } from '../support/nabd';

// Salma Jaziri's CNAM rights are closed in the seed: the emergency goes on, billing is flagged « à régulariser ».
test('closed CNAM rights for Salma keep the emergency going and flag billing to regularize', async ({ browser }) => {
  const admin = await signIn(browser, accounts.admin);
  const clinician = await signIn(browser, accounts.drDridi);

  await triggerScenario(admin, 'Salma', 'CARDIAC_EVENT');

  await openInterventionFor(clinician, 'Salma');
  await acknowledgeIntervention(clinician);

  // The billing state shows in the decision log and in the billing panel: any of them proves the flag.
  await expect(clinician.getByText('À régulariser').first()).toBeVisible({ timeout: 60_000 });
});
