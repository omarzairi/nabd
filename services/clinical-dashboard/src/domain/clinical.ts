import type { News2Parameter, RiskLevel, VitalType } from './model.js';

/** Age in completed years at `on` (UTC calendar). */
export function ageOn(birthDate: string, on: Date): number {
  const [year, month, day] = birthDate.split('-').map(Number) as [number, number, number];
  let age = on.getUTCFullYear() - year;
  const beforeBirthday = on.getUTCMonth() + 1 < month || (on.getUTCMonth() + 1 === month && on.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

/**
 * Minimum monitoring frequency recommended by the RCP for a NEWS2 band (NEWS2 2017, chart 4; seed `riskBands`).
 */
export function monitoringFrequency(risk: RiskLevel, total: number): string {
  switch (risk) {
    case 'HIGH':
      return 'continue';
    case 'MEDIUM':
    case 'LOW_MEDIUM':
      return 'toutes les heures';
    case 'LOW':
      return total === 0 ? 'toutes les 12 heures' : 'toutes les 4 à 6 heures';
  }
}

/** NEWS2 parameter scored from each vital sign (diastolic pressure and glucose are not part of NEWS2). */
export const NEWS2_PARAMETER_OF: Readonly<Partial<Record<VitalType, News2Parameter>>> = {
  HEART_RATE: 'PULSE',
  RESPIRATORY_RATE: 'RESPIRATORY_RATE',
  SPO2: 'SPO2',
  SYSTOLIC_BP: 'SYSTOLIC_BP',
  TEMPERATURE: 'TEMPERATURE',
};

/** A device is considered online when it sent data within this delay. */
export const DEVICE_ONLINE_WINDOW_MS = 2 * 60_000;
