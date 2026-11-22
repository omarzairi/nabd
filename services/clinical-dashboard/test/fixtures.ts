import type { AlertRecord, AnomalyRecord, InterventionRecord, PatientRecord } from '../src/domain/model.js';

export const PATIENT_IDS = [1, 2, 3, 4, 5, 6].map((n) => `0190a000-0000-7000-8000-00000000000${n}`) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
export const [AHMED, FATMA, MOHAMED, LEILA, YOUSSEF, SALMA] = PATIENT_IDS;

export function patientRecord(overrides: Partial<PatientRecord> & Pick<PatientRecord, 'id'>): PatientRecord {
  return {
    cnamIdentifier: '1987654399',
    givenName: 'Test',
    familyName: 'Patient',
    birthDate: '1970-01-01',
    sex: 'MALE',
    service: 'CARDIOLOGY',
    spo2Scale: 'SCALE_1',
    attendingPractitionerId: null,
    conditions: [],
    devices: [],
    coverageReference: { pathway: 'PUBLIC', activeApci: [] },
    ...overrides,
  };
}

export function alertRecord(overrides: Partial<AlertRecord> & Pick<AlertRecord, 'id' | 'patientId'>): AlertRecord {
  return {
    deviceId: 'NBD-DEV-0001',
    type: 'TACHYCARDIA',
    risk: 'MEDIUM',
    status: 'ACTIVE',
    message: 'Tachycardie persistante',
    news2: null,
    evidence: [],
    raisedAt: '2026-11-17T10:00:00Z',
    acknowledgedAt: null,
    acknowledgedBy: null,
    acknowledgementNote: null,
    ...overrides,
  };
}

export function anomalyRecord(overrides: Partial<AnomalyRecord> & Pick<AnomalyRecord, 'id' | 'patientId'>): AnomalyRecord {
  return {
    deviceId: 'NBD-DEV-0001',
    detector: 'half-space-trees/1',
    score: 0.82,
    severity: 'WATCH',
    vitalTypes: ['HEART_RATE', 'SPO2'],
    windowStart: '2026-11-17T09:55:00Z',
    windowEnd: '2026-11-17T10:00:00Z',
    explanation: 'Fréquence cardiaque inhabituellement élevée au repos.',
    detectedAt: '2026-11-17T10:00:05Z',
    ...overrides,
  };
}

export function interventionRecord(
  overrides: Partial<InterventionRecord> & Pick<InterventionRecord, 'id' | 'patientId'>,
): InterventionRecord {
  return {
    alertId: overrides.id,
    status: 'IN_PROGRESS',
    currentStep: 'TRIGGERED',
    steps: [],
    lastSequence: 1,
    closed: false,
    routingDecision: null,
    coverageStatus: null,
    billingStatus: null,
    ambulanceDispatchId: null,
    appointmentId: null,
    careSheetNumber: null,
    sheet: null,
    escalated: false,
    acknowledgedBy: null,
    acknowledgedAt: null,
    acknowledgementNote: null,
    falseAlarmReason: null,
    startedAt: '2026-11-17T10:20:31Z',
    completedAt: null,
    ...overrides,
  };
}
