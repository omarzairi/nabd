import type { ClinicalService, PatientConnectionView, PatientRecord, RiskLevel, VitalsSnapshot } from '../domain/model.js';
import { DomainError } from '../domain/errors.js';
import { decodeCursor, encodeCursor, paginate, patientSortKey, validatePageSize } from '../domain/patients.js';
import type { Loaders } from '../loaders/loaders.js';
import type { ReadModelRepository } from './ports.js';

export interface PatientFilterInput {
  service?: ClinicalService | null | undefined;
  pathology?: string | null | undefined;
  riskLevel?: RiskLevel | null | undefined;
  search?: string | null | undefined;
}

/**
 * The riskLevel filter reads live telemetry for every candidate (one bounded fan-out): it is refused above this many
 * candidates so that one query cannot trigger an unbounded number of upstream calls (OWASP API4).
 */
export const DEFAULT_MAX_RISK_CANDIDATES = 200;

export interface DirectorySearchResult {
  connection: PatientConnectionView;
  /** True when the risk filter could not be evaluated for some patients (telemetry unavailable). */
  telemetryDegraded: boolean;
}

/**
 * Use case `Query.patients`: dynamic filtering + Relay cursor pagination.
 * service / pathology / search are evaluated by the read model; riskLevel is the current NEWS2 band, a live value
 * owned by the telemetry service — it is evaluated through the request's vitals DataLoader (one batched call for
 * all candidates, reused afterwards by the `news2` / `riskLevel` fields of the page).
 */
export class PatientDirectoryService {
  private readonly maxRiskCandidates: number;

  constructor(
    private readonly repository: ReadModelRepository,
    options: { maxRiskCandidates?: number } = {},
  ) {
    this.maxRiskCandidates = options.maxRiskCandidates ?? DEFAULT_MAX_RISK_CANDIDATES;
  }

  async search(
    filter: PatientFilterInput | null | undefined,
    first: number,
    after: string | null | undefined,
    loaders: Loaders,
  ): Promise<DirectorySearchResult> {
    validatePageSize(first);
    const candidates = await this.repository.findPatients({
      service: filter?.service,
      pathology: filter?.pathology,
      search: filter?.search,
    });
    for (const p of candidates) loaders.patient.prime(p.id, p);

    let ordered: PatientRecord[] = candidates;
    let telemetryDegraded = false;
    if (filter?.riskLevel && candidates.length > this.maxRiskCandidates) {
      throw new DomainError(
        'BAD_USER_INPUT',
        `Filtre de risque sur ${candidates.length} patients (maximum ${this.maxRiskCandidates}) : préciser service, pathologie ou recherche.`,
      );
    }
    if (filter?.riskLevel) {
      const snapshots = await Promise.all(
        candidates.map((p) => loaders.vitals.load(p.id).catch((error: unknown) => error as Error)),
      );
      telemetryDegraded = snapshots.some((s) => s instanceof Error);
      ordered = candidates.filter((_, i) => {
        const snapshot = snapshots[i];
        return !(snapshot instanceof Error) && (snapshot as VitalsSnapshot).news2?.risk === filter.riskLevel;
      });
    }

    let afterKey: string | null = null;
    if (after) {
      const [anchor] = await this.repository.getPatients([decodeCursor(after)]);
      if (!anchor) throw new DomainError('BAD_USER_INPUT', 'Curseur de pagination inconnu.');
      afterKey = patientSortKey(anchor);
    }

    const page = paginate(ordered, { first, afterKey });
    const edges = page.items.map((node) => ({ cursor: encodeCursor(node.id), node }));
    return {
      telemetryDegraded,
      connection: {
        edges,
        totalCount: page.totalCount,
        pageInfo: {
          hasNextPage: page.hasNextPage,
          hasPreviousPage: page.hasPreviousPage,
          startCursor: edges[0]?.cursor ?? null,
          endCursor: edges.at(-1)?.cursor ?? null,
        },
      },
    };
  }
}
