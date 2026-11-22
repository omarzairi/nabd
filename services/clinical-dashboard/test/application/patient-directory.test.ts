import { describe, expect, it } from 'vitest';
import { PatientDirectoryService } from '../../src/application/patient-directory.js';
import { DomainError } from '../../src/domain/errors.js';
import { createLoaders } from '../../src/loaders/loaders.js';
import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { FakeHub, FakePortal, FakeTelemetry } from '../support/fakes.js';
import { AHMED, FATMA, MOHAMED, patientRecord } from '../fixtures.js';

describe('PatientDirectoryService — bounded riskLevel fan-out', () => {
  it('refuses a riskLevel filter over more candidates than the cap, before calling telemetry', async () => {
    const repository = new InMemoryReadModelRepository();
    await repository.upsertPatients([AHMED, FATMA, MOHAMED].map((id) => patientRecord({ id })));
    const telemetry = new FakeTelemetry();
    const loaders = createLoaders({ repository, portal: new FakePortal(), telemetry, hub: new FakeHub(), now: () => new Date() });
    const directory = new PatientDirectoryService(repository, { maxRiskCandidates: 2 });

    await expect(directory.search({ riskLevel: 'HIGH' }, 10, null, loaders)).rejects.toMatchObject({
      code: 'BAD_USER_INPUT',
    } satisfies Partial<DomainError>);
    expect(telemetry.log.count('getVitalsSnapshots')).toBe(0);

    const unfiltered = await directory.search({}, 10, null, loaders);
    expect(unfiltered.connection.totalCount).toBe(3);
  });
});
