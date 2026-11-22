import type { Scenario } from '@/api/rest/simulator';

/**
 * Fictitious reference data used by the administration tools (simulator presets, SOAP samples).
 * Mirrors `contracts/seed/seed-data.yaml` — the six demo patients and the six scripted scenarios.
 */
export interface DemoPatient {
  id: string;
  cnamIdentifier: string;
  name: string;
}

const patientId = (number: number): string => `0190a000-0000-7000-8000-00000000000${number}`;

export const DEMO_PATIENTS: readonly DemoPatient[] = [
  { id: patientId(1), cnamIdentifier: '1987654301', name: 'Ahmed Ben Salah' },
  { id: patientId(2), cnamIdentifier: '1987654302', name: 'Fatma Trabelsi' },
  { id: patientId(3), cnamIdentifier: '1987654303', name: 'Mohamed Gharbi' },
  { id: patientId(4), cnamIdentifier: '1987654304', name: 'Leila Mansouri' },
  { id: patientId(5), cnamIdentifier: '1987654305', name: 'Youssef Hammami' },
  { id: patientId(6), cnamIdentifier: '1987654306', name: 'Salma Jaziri' },
];

export const demoPatientName = (id: string): string => DEMO_PATIENTS.find((patient) => patient.id === id)?.name ?? id;

/** Scripted scenario of the seed (`scenarios[].id`); its label and expected outcome live in `fr.json`. */
export interface DemoScenario {
  id: 'infarctus' | 'detresse-respiratoire' | 'stable' | 'tachycardie' | 'chute' | 'droits-fermes';
  scenario: Scenario;
  patientId: string;
}

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  { id: 'infarctus', scenario: 'CARDIAC_EVENT', patientId: patientId(1) },
  { id: 'detresse-respiratoire', scenario: 'RESPIRATORY_DISTRESS', patientId: patientId(2) },
  { id: 'stable', scenario: 'NORMAL', patientId: patientId(3) },
  { id: 'tachycardie', scenario: 'TACHYCARDIA', patientId: patientId(4) },
  { id: 'chute', scenario: 'FALL', patientId: patientId(5) },
  { id: 'droits-fermes', scenario: 'CARDIAC_EVENT', patientId: patientId(6) },
];
