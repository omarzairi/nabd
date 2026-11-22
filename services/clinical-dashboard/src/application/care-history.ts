import {
  aggregateCareHistory,
  resolveHistoryRange,
  type CareHistoryBucketRecord,
  type CareHistoryGranularity,
} from '../domain/care-history.js';
import { DomainError } from '../domain/errors.js';
import type { Clock, HubPort, ReadModelRepository } from './ports.js';

/**
 * Use case `Query.careHistory`: aggregation on demand of the read model (alerts, interventions, appointments) and of
 * the certified CNAM history (care sheets through the mediation hub). The care-sheet amounts are non-null fields of
 * the contract, so an unavailable hub fails the query with `UPSTREAM_UNAVAILABLE` rather than returning zeros.
 */
export class CareHistoryService {
  constructor(
    private readonly repository: ReadModelRepository,
    private readonly hub: HubPort,
    private readonly clock: Clock,
  ) {}

  async history(
    patientId: string,
    granularity: CareHistoryGranularity,
    from: string | null | undefined,
    to: string | null | undefined,
  ): Promise<CareHistoryBucketRecord[]> {
    const range = resolveHistoryRange(from, to, this.clock.now());
    const [patient] = await this.repository.getPatients([patientId]);
    if (!patient) throw new DomainError('NOT_FOUND', 'Patient introuvable.');

    const instants = { from: `${range.from}T00:00:00.000Z`, to: `${range.to}T23:59:59.999Z` };
    const [alerts, [interventions = []], appointments, careSheets] = await Promise.all([
      this.repository.listAlertsForPatient(patientId, instants),
      this.repository.listInterventionsForPatients([patientId], null),
      this.repository.listAppointmentsForPatient(patientId, instants),
      this.hub.searchCareSheets(patientId, range.from, range.to),
    ]);
    return aggregateCareHistory({ alerts, interventions, appointments, careSheets }, granularity, range);
  }
}
