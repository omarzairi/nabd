import { beforeEach, describe, expect, it } from 'vitest';
import type { ReadModelRepository } from '../../src/application/ports.js';
import { AHMED, FATMA, MOHAMED, alertRecord, anomalyRecord, interventionRecord, patientRecord } from '../fixtures.js';

/**
 * Behavioural contract of every `ReadModelRepository` adapter. Run against the in-memory adapter in the default
 * suite and against PostgreSQL in the container phase (`postgres-repository.int.test.ts`).
 */
export function repositoryContract(name: string, create: () => Promise<ReadModelRepository>): void {
  describe(`ReadModelRepository contract — ${name}`, () => {
    let repo: ReadModelRepository;

    beforeEach(async () => {
      repo = await create();
      await repo.upsertPatients([
        patientRecord({
          id: AHMED,
          givenName: 'Ahmed',
          familyName: 'Ben Salah',
          service: 'CARDIOLOGY',
          conditions: [
            { icd10Code: 'I50.9', label: 'Insuffisance cardiaque', apci: true, apciCode: 7 },
            { icd10Code: 'I10', label: 'Hypertension artérielle essentielle', apci: false, apciCode: null },
          ],
        }),
        patientRecord({
          id: FATMA,
          givenName: 'Fatma',
          familyName: 'Trabelsi',
          sex: 'FEMALE',
          service: 'PNEUMOLOGY',
          conditions: [{ icd10Code: 'J44.9', label: 'Bronchopneumopathie chronique obstructive (BPCO)', apci: true, apciCode: 11 }],
        }),
        patientRecord({
          id: MOHAMED,
          givenName: 'Mohamed',
          familyName: 'Gharbi',
          service: 'ENDOCRINOLOGY',
          conditions: [{ icd10Code: 'E11.9', label: 'Diabète sucré de type 2', apci: true, apciCode: 1 }],
        }),
      ]);
    });

    it('upserts the directory idempotently and returns patients in key order', async () => {
      await repo.upsertPatients([patientRecord({ id: AHMED, givenName: 'Ahmed', familyName: 'Ben Salah' })]);
      const [fatma, unknown, ahmed] = await repo.getPatients([FATMA, '0190a000-0000-7000-8000-0000000000ff', AHMED]);
      expect(fatma?.familyName).toBe('Trabelsi');
      expect(unknown).toBeNull();
      expect(ahmed?.conditions).toEqual([]);
    });

    it('orders the directory by family name, given name and id', async () => {
      const all = await repo.findPatients({});
      expect(all.map((p) => p.familyName)).toEqual(['Ben Salah', 'Gharbi', 'Trabelsi']);
    });

    it('filters by service, pathology (ICD-10 prefix or label, accent-insensitive) and name', async () => {
      expect((await repo.findPatients({ service: 'PNEUMOLOGY' })).map((p) => p.id)).toEqual([FATMA]);
      expect((await repo.findPatients({ pathology: 'i50' })).map((p) => p.id)).toEqual([AHMED]);
      expect((await repo.findPatients({ pathology: 'diabete' })).map((p) => p.id)).toEqual([MOHAMED]);
      expect((await repo.findPatients({ pathology: 'BPCO' })).map((p) => p.id)).toEqual([FATMA]);
      expect((await repo.findPatients({ search: 'ben sal' })).map((p) => p.id)).toEqual([AHMED]);
      expect(await repo.findPatients({ service: 'CARDIOLOGY', pathology: 'J44' })).toEqual([]);
    });

    it('lists the alerts of several patients in one call, newest first, filtered and limited', async () => {
      await repo.transaction(async (tx) => {
        await tx.saveAlert(alertRecord({ id: 'a1', patientId: AHMED, raisedAt: '2026-11-17T08:00:00Z' }));
        await tx.saveAlert(alertRecord({ id: 'a2', patientId: AHMED, raisedAt: '2026-11-17T09:00:00Z', status: 'ACKNOWLEDGED' }));
        await tx.saveAlert(alertRecord({ id: 'a3', patientId: AHMED, raisedAt: '2026-11-17T10:00:00Z' }));
        await tx.saveAlert(alertRecord({ id: 'f1', patientId: FATMA, raisedAt: '2026-11-17T07:00:00Z' }));
      });

      const [ahmed, fatma, mohamed] = await repo.listAlertsForPatients([AHMED, FATMA, MOHAMED], { status: null, first: 2 });
      expect(ahmed?.map((a) => a.id)).toEqual(['a3', 'a2']);
      expect(fatma?.map((a) => a.id)).toEqual(['f1']);
      expect(mohamed).toEqual([]);

      const [active] = await repo.listAlertsForPatients([AHMED], { status: 'ACTIVE', first: 10 });
      expect(active?.map((a) => a.id)).toEqual(['a3', 'a1']);

      const ranged = await repo.listAlertsForPatient(AHMED, { from: '2026-11-17T08:30:00Z', to: '2026-11-17T12:00:00Z' });
      expect(ranged.map((a) => a.id)).toEqual(['a3', 'a2']);
    });

    it('lists the AI pre-alerts of several patients in one call, newest first and limited (R21)', async () => {
      await repo.transaction(async (tx) => {
        await tx.saveAnomaly(anomalyRecord({ id: 'n1', patientId: AHMED, detectedAt: '2026-11-17T08:00:00Z' }));
        await tx.saveAnomaly(anomalyRecord({ id: 'n2', patientId: AHMED, detectedAt: '2026-11-17T10:00:00Z' }));
        await tx.saveAnomaly(anomalyRecord({ id: 'n3', patientId: AHMED, detectedAt: '2026-11-17T09:00:00Z' }));
        await tx.saveAnomaly(anomalyRecord({ id: 'm1', patientId: FATMA, detectedAt: '2026-11-17T07:00:00Z' }));
      });

      const [ahmed, fatma, mohamed] = await repo.listAnomaliesForPatients([AHMED, FATMA, MOHAMED], { first: 2 });
      expect(ahmed?.map((a) => a.id)).toEqual(['n2', 'n3']);
      expect(fatma).toEqual([anomalyRecord({ id: 'm1', patientId: FATMA, detectedAt: '2026-11-17T07:00:00Z' })]);
      expect(mohamed).toEqual([]);

      const [none] = await repo.listAnomaliesForPatients([AHMED], { first: 0 });
      expect(none).toEqual([]);
      expect(await repo.transaction((tx) => tx.getAnomaly('n1'))).toMatchObject({ id: 'n1', patientId: AHMED });
      expect(await repo.transaction((tx) => tx.getAnomaly('unknown'))).toBeNull();
    });

    it('finds interventions by id, by alert and by status', async () => {
      await repo.transaction(async (tx) => {
        await tx.saveIntervention(interventionRecord({ id: 'i1', patientId: AHMED, startedAt: '2026-11-17T08:00:00Z' }));
        await tx.saveIntervention(
          interventionRecord({ id: 'i2', alertId: 'alert-2', patientId: FATMA, status: 'COMPLETED', startedAt: '2026-11-17T09:00:00Z' }),
        );
      });

      expect((await repo.getInterventions(['i2', 'nope'])).map((i) => i?.id ?? null)).toEqual(['i2', null]);
      expect((await repo.getInterventionsByAlertIds(['alert-2', 'i1'])).map((i) => i?.id)).toEqual(['i2', 'i1']);
      expect((await repo.listInterventions(null)).map((i) => i.id)).toEqual(['i2', 'i1']);
      expect((await repo.listInterventions('COMPLETED')).map((i) => i.id)).toEqual(['i2']);
      const [ahmed, fatma] = await repo.listInterventionsForPatients([AHMED, FATMA], null);
      expect(ahmed?.map((i) => i.id)).toEqual(['i1']);
      expect(fatma?.map((i) => i.id)).toEqual(['i2']);
    });

    it('records each ce_id once and rolls the whole transaction back on failure', async () => {
      expect(await repo.transaction((tx) => tx.markProcessed('e1', 'type', '2026-11-17T10:00:00Z'))).toBe(true);
      expect(await repo.transaction((tx) => tx.markProcessed('e1', 'type', '2026-11-17T10:00:01Z'))).toBe(false);

      await expect(
        repo.transaction(async (tx) => {
          await tx.markProcessed('e2', 'type', '2026-11-17T10:00:00Z');
          await tx.saveAlert(alertRecord({ id: 'rolled-back', patientId: AHMED }));
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');

      expect(await repo.getAlerts(['rolled-back'])).toEqual([null]);
      expect(await repo.transaction((tx) => tx.markProcessed('e2', 'type', '2026-11-17T10:00:02Z'))).toBe(true);
    });

    it('keeps the projected appointment when the seed is re-applied, and lists appointments in a range', async () => {
      const appointment = {
        id: 'ap1',
        patientId: AHMED,
        practitionerId: null,
        start: '2026-11-18T08:00:00Z',
        end: '2026-11-18T08:30:00Z',
        status: 'BOOKED' as const,
        type: 'ROUTINE' as const,
        mode: 'IN_PERSON' as const,
        reason: 'Suivi',
        interventionId: null,
      };
      await repo.insertAppointmentsIfAbsent([appointment]);
      await repo.transaction((tx) => tx.saveAppointment({ ...appointment, status: 'CANCELLED' }));
      await repo.insertAppointmentsIfAbsent([appointment]);

      const listed = await repo.listAppointmentsForPatient(AHMED, { from: '2026-11-18T00:00:00Z', to: '2026-11-18T23:59:59Z' });
      expect(listed.map((a) => [a.id, a.status])).toEqual([['ap1', 'CANCELLED']]);
      expect(await repo.listAppointmentsForPatient(AHMED, { from: '2026-11-19T00:00:00Z', to: '2026-11-20T00:00:00Z' })).toEqual([]);
    });
  });
}
