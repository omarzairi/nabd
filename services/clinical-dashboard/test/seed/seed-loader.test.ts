import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { applySeed, loadSeedFile, SeedStaffDirectory } from '../../src/seed/seed-loader.js';
import { AHMED, FATMA, LEILA, SALMA } from '../fixtures.js';

export const SEED_PATH = fileURLToPath(new URL('../../../../contracts/seed/seed-data.yaml', import.meta.url));
const LOAD_DATE = new Date('2026-11-17T06:00:00Z');

describe('seed loader (contracts/seed/seed-data.yaml)', () => {
  it('builds the patient directory with conditions, devices, SpO2 scale and CNAM reference data', async () => {
    const seed = await loadSeedFile(SEED_PATH, LOAD_DATE);

    expect(seed.patients).toHaveLength(6);
    const ahmed = seed.patients.find((p) => p.id === AHMED);
    expect(ahmed).toMatchObject({
      cnamIdentifier: '1987654301',
      givenName: 'Ahmed',
      familyName: 'Ben Salah',
      birthDate: '1959-03-14',
      sex: 'MALE',
      service: 'CARDIOLOGY',
      spo2Scale: 'SCALE_1',
      attendingPractitionerId: '0190a000-0000-7000-8001-000000000001',
    });
    expect(ahmed?.conditions).toEqual([
      { icd10Code: 'I50.9', label: 'Insuffisance cardiaque', apci: true, apciCode: 7 },
      { icd10Code: 'I10', label: 'Hypertension artérielle essentielle', apci: false, apciCode: null },
    ]);
    expect(ahmed?.devices).toEqual([
      {
        id: 'NBD-DEV-0001',
        model: 'Nabd Band v2',
        firmwareVersion: '1.4.2',
        capabilities: ['HEART_RATE', 'RESPIRATORY_RATE', 'SPO2', 'SYSTOLIC_BP', 'DIASTOLIC_BP', 'TEMPERATURE'],
      },
    ]);
    expect(ahmed?.coverageReference.pathway).toBe('PUBLIC');
    expect(ahmed?.coverageReference.activeApci).toEqual([
      {
        decisionNumber: 'APCI-2025-0001',
        apciCode: 7,
        label: expect.any(String),
        icd10Code: 'I50.9',
        startDate: '2025-03-01',
        durationMonths: 36,
      },
    ]);

    expect(seed.patients.find((p) => p.id === FATMA)?.spo2Scale).toBe('SCALE_2');
    expect(seed.patients.find((p) => p.id === FATMA)?.coverageReference.pathway).toBe('PRIVATE');
    // An APCI request still under review (EN_COURS) grants nothing.
    expect(seed.patients.find((p) => p.id === LEILA)?.coverageReference).toEqual({ pathway: 'REIMBURSEMENT', activeApci: [] });
    expect(seed.patients.find((p) => p.id === SALMA)?.service).toBe('EMERGENCY');
  });

  it('names the staff for display and dates the seed appointments from the load date', async () => {
    const seed = await loadSeedFile(SEED_PATH, LOAD_DATE);
    const staff = new SeedStaffDirectory(seed.staff);

    expect(staff.get('0190a000-0000-7000-8001-000000000001')?.displayName).toBe('Dr Karim Belhadj');
    expect(staff.get('0190a000-0000-7000-8001-000000000004')?.username).toBe('inf.ayari');

    const first = seed.appointments.find((a) => a.id === '0190a000-0000-7000-8003-000000000001');
    expect(first).toMatchObject({
      patientId: AHMED,
      start: '2026-11-18T08:00:00.000Z',
      end: '2026-11-18T08:30:00.000Z',
      status: 'BOOKED',
      type: 'ROUTINE',
      mode: 'IN_PERSON',
    });
    expect(seed.appointments.find((a) => a.id === '0190a000-0000-7000-8003-000000000003')?.start).toBe(
      '2026-11-03T10:00:00.000Z',
    );
  });

  it('applies idempotently to the read model', async () => {
    const seed = await loadSeedFile(SEED_PATH, LOAD_DATE);
    const repo = new InMemoryReadModelRepository();
    await applySeed(repo, seed);
    await applySeed(repo, seed);

    expect(await repo.findPatients({})).toHaveLength(6);
    expect(await repo.listAppointmentsForPatient(AHMED)).toHaveLength(1);
  });
});
