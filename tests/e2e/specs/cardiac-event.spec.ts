import { expect, test } from '@playwright/test';
import {
  accounts,
  acknowledgeIntervention,
  expectBpmnStepHighlighted,
  openInterventionFor,
  signIn,
  triggerScenario,
} from '../support/nabd';

// Roadmap Task 11 Step 1: sensor event → alert → BPMN intervention → acknowledgement → CNAM care sheet.
test('cardiac event for Ahmed reaches dr.belhadj and ends with a care sheet number', async ({ browser }) => {
  const admin = await signIn(browser, accounts.admin);
  const clinician = await signIn(browser, accounts.drBelhadj);

  await triggerScenario(admin, 'Ahmed', 'CARDIAC_EVENT');

  // Intervention sheet visible with the active BPMN step highlighted within 10 s of the trigger.
  await openInterventionFor(clinician, 'Ahmed');
  await expectBpmnStepHighlighted(clinician);

  await acknowledgeIntervention(clinician);

  // The process runs to completion: CNAM rights check, care sheet submission, closure.
  const careSheet = clinician.locator('dt', { hasText: 'Feuille de soins' }).locator('xpath=following-sibling::dd[1]');
  await expect(careSheet).toHaveText(/\d+/, { timeout: 60_000 });
  await expect(clinician.getByText('Facturation acceptée')).toBeVisible();
});
