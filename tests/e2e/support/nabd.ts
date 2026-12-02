import { expect, type Browser, type Page } from '@playwright/test';

/** Demo accounts imported with the `nabd` realm (platform/keycloak/nabd-realm.json). */
export const accounts = {
  admin: { username: 'admin.nabd', password: process.env.NABD_ADMIN_PASSWORD ?? 'nabd-admin-2026' },
  drBelhadj: { username: 'dr.belhadj', password: process.env.NABD_DEMO_PASSWORD ?? 'nabd-demo-2026' },
  drDridi: { username: 'dr.dridi', password: process.env.NABD_DEMO_PASSWORD ?? 'nabd-demo-2026' },
  ahmed: { username: 'ahmed.bensalah', password: process.env.NABD_PATIENT_PASSWORD ?? 'nabd-patient-2026' },
  salma: { username: 'salma.jaziri', password: process.env.NABD_PATIENT_PASSWORD ?? 'nabd-patient-2026' },
} as const;

export type Account = (typeof accounts)[keyof typeof accounts];

/** Opens a fresh browser context and signs in through the real Keycloak login form. */
export async function signIn(browser: Browser, account: Account): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Se connecter' }).first().click();
  // Keycloak 26 default login theme.
  await page.waitForURL(/\/auth\/realms\/nabd\//);
  await page.locator('#username').fill(account.username);
  await page.locator('#password').fill(account.password);
  await page.locator('#kc-login').click();
  // Keycloak first redirects to /connexion/retour?code=…, where the client still exchanges the code for tokens:
  // navigating away before that ends drops the session (seen on the cloud deployment, where the round trip is
  // slower). Signed in means the space's shell is rendered, with its sign-out button.
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'));
  await expect(page.getByRole('button', { name: 'Se déconnecter' }).first()).toBeVisible({ timeout: 30_000 });
  return page;
}

/** Admin console: starts a clinical scenario on a patient's virtual sensors (S9 device-simulator). */
export async function triggerScenario(page: Page, patientGivenName: string, scenario: string): Promise<void> {
  await page.goto('/admin/simulateur');
  const scenarioSelect = page.getByLabel(new RegExp(`Scénario pour ${patientGivenName}`));
  await scenarioSelect.selectOption(scenario);
  await page
    .getByRole('row')
    .filter({ has: scenarioSelect })
    .getByRole('button', { name: 'Déclencher' })
    .click();
  await expect(page.getByText(new RegExp(`lancé pour ${patientGivenName}`))).toBeVisible();
}

/**
 * Clinician space: waits for the intervention opened for the patient and opens its sheet.
 * The clock starts when the scenario is triggered, not when the alert is raised: the simulated vitals need about
 * three samples (5 s each) to cross the NEWS2 threshold, then the roadmap's "alert to intervention sheet" budget
 * of 10 s applies, plus the clinician's sign-in. Measured on the sandbox: alert to workflow start in 33 ms.
 */
export async function openInterventionFor(page: Page, patientGivenName: string): Promise<void> {
  await page.goto('/soignant/interventions');
  // A long-lived deployment also lists the patient's earlier interventions: only one still open can be acknowledged.
  const entry = page
    .getByRole('link', { name: new RegExp(patientGivenName) })
    .filter({ hasNotText: /Terminée|Fausse alerte|Échec technique/ })
    .first();
  await expect(entry).toBeVisible({ timeout: 30_000 });
  await entry.click();
  await expect(page.getByRole('heading', { name: new RegExp(`Intervention pour ${patientGivenName}`) })).toBeVisible();
}

/** The BPMN viewer exposes the active step through its accessible name (see BpmnProcess.tsx). */
export async function expectBpmnStepHighlighted(page: Page): Promise<void> {
  await expect(page.getByRole('img', { name: /Diagramme BPMN du processus d’urgence\. Étape en cours : .+/ })).toBeVisible({
    timeout: 10_000,
  });
}

export async function acknowledgeIntervention(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Acquitter l’intervention' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Acquitter l’intervention' }).click();
  await expect(page.getByText('Intervention acquittée')).toBeVisible();
}
