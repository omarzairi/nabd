import type { CareSheetRecord, ClosureReason, CoverageCheck } from '../../domain/model.js';
import { UpstreamUnavailableError, type BatchResult, type HubPort } from '../../application/ports.js';
import type { components } from '../../generated/hub-api.js';
import { batchCall, isUnavailableStatus, serviceFetch, type FetchFn } from '../http.js';
import type { TokenProvider } from '../service-token.js';

type Schemas = components['schemas'];
type EligibilityResponse = Schemas['FhirCoverageEligibilityResponse'];
type EligibilityRequest = Schemas['FhirCoverageEligibilityRequest'];
type EobBundle = Schemas['FhirExplanationOfBenefitBundle'];

const DATASOURCE = 'integration-hub';
const FHIR_JSON = 'application/fhir+json';
const CARE_SHEET_SYSTEM = 'https://nabd.tn/fhir/sid/cnam-numero-bs';
/** Establishment of the platform (seed `cnam.providers`): the dashboard checks rights for a hospital consultation. */
const HOSPITAL_PROVIDER = 'CNV-ETB-0001';

export interface HubSettings {
  /** `HUB_BASE_URL`, e.g. `http://integration-hub:8082`. */
  baseUrl: string;
  tokens: TokenProvider;
  timeoutMs: number;
  concurrency?: number;
  now?: () => Date;
  fetch?: FetchFn;
}

/** FHIR Money carries decimal TND (ruling R8); the dashboard works in integer millimes. */
export function toMillimes(value: number): number {
  return Math.round(value * 1000);
}

const codes = (concept: Schemas['FhirCodeableConcept'] | undefined): string[] =>
  (concept?.coding ?? []).map((c) => c.code ?? '').filter(Boolean);

/** SOAP `motifFermeture` (in the FHIR `disposition`) / `CARTE_EXPIREE` error → contract `ClosureReason`. */
function closureReasonOf(response: EligibilityResponse): ClosureReason {
  const errorCodes = (response.error ?? []).flatMap((e) => codes(e.code));
  if (errorCodes.includes('CARTE_EXPIREE')) return 'CARD_EXPIRED';
  const disposition = response.disposition ?? '';
  if (disposition.includes('COTISATIONS_INSUFFISANTES')) return 'INSUFFICIENT_CONTRIBUTIONS';
  if (disposition.includes('AFFILIATION_SUSPENDUE')) return 'AFFILIATION_SUSPENDED';
  if (disposition.includes('RADIATION')) return 'STRUCK_OFF';
  return 'OTHER';
}

/** Anti-corruption mapping of the canonical FHIR answer (mapping-cnam.md §3) to the dashboard `Coverage`. */
export function toCoverageCheck(response: EligibilityResponse): CoverageCheck {
  const insurance = response.insurance?.[0];
  const base = { checkedAt: response.created, closureReason: null, ceiling: null };
  if (response.outcome === 'error' || !insurance) return { ...base, status: 'UNKNOWN', fiscalYear: null };

  const fiscalYear = insurance.benefitPeriod?.start ? Number(insurance.benefitPeriod.start.slice(0, 4)) : null;
  if (!insurance.inforce) {
    return { ...base, status: 'CLOSED', fiscalYear, closureReason: closureReasonOf(response) };
  }
  const ceilingBenefit = (insurance.item ?? [])
    .flatMap((item) => item.benefit ?? [])
    .find((b) => codes(b.type).includes('benefit') && b.allowedMoney);
  const ceiling = ceilingBenefit?.allowedMoney
    ? (() => {
        const ceilingMillimes = toMillimes(ceilingBenefit.allowedMoney.value);
        const consumedMillimes = toMillimes(ceilingBenefit.usedMoney?.value ?? 0);
        return { ceilingMillimes, consumedMillimes, remainingMillimes: Math.max(0, ceilingMillimes - consumedMillimes) };
      })()
    : null;
  return { ...base, status: 'COVERED', fiscalYear, ceiling };
}

export function toCareSheets(bundle: EobBundle): CareSheetRecord[] {
  return (bundle.entry ?? []).map(({ resource }) => {
    const total = (code: string) =>
      BigInt(toMillimes(resource.total?.find((t) => codes(t.category).includes(code))?.amount.value ?? 0));
    return {
      number: resource.identifier?.find((i) => i.system === CARE_SHEET_SYSTEM)?.value ?? null,
      careDate: resource.created.slice(0, 10),
      totalMillimes: total('submitted'),
      cnamShareMillimes: total('benefit'),
    };
  });
}

/**
 * Adapter of the mediation hub REST/FHIR façade (`contracts/openapi/integration-hub.v1.yaml`, FHIR R5 JSON).
 * Business outcomes (rights closed, insured unknown) are answers, never errors; only a technical failure
 * (503 / timeout) is reported as unavailable.
 */
export class HubFhirAdapter implements HubPort {
  private readonly fetch: (request: Request) => Promise<Response>;
  private readonly concurrency: number;

  constructor(private readonly settings: HubSettings) {
    this.fetch = serviceFetch(settings.tokens, settings.timeoutMs, settings.fetch);
    this.concurrency = settings.concurrency ?? 4;
  }

  private async call(request: Request, operation: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetch(request);
    } catch (error) {
      throw new UpstreamUnavailableError(DATASOURCE, `integration-hub ${operation} injoignable`, { cause: error });
    }
    if (isUnavailableStatus(response.status)) {
      throw new UpstreamUnavailableError(DATASOURCE, `integration-hub ${operation} : HTTP ${response.status}`);
    }
    return response;
  }

  checkCoverages(patientIds: readonly string[]): Promise<BatchResult<CoverageCheck>> {
    const now = this.settings.now?.() ?? new Date();
    return batchCall(DATASOURCE, patientIds, this.concurrency, async (patientId) => {
      const body: EligibilityRequest = {
        resourceType: 'CoverageEligibilityRequest',
        status: 'active',
        purpose: ['validation', 'benefits'],
        patient: { reference: `Patient/${patientId}` },
        servicedDate: now.toISOString().slice(0, 10),
        created: now.toISOString(),
        provider: { identifier: { system: 'https://nabd.tn/fhir/sid/cnam-code-conventionnel', value: HOSPITAL_PROVIDER } },
        insurer: { display: 'CNAM' },
        item: [{ category: { coding: [{ system: 'https://nabd.tn/fhir/CodeSystem/cnam-type-prestation', code: 'CONSULTATION' }] } }],
      };
      const response = await this.call(
        new Request(`${this.settings.baseUrl}/fhir/CoverageEligibilityRequest/$check`, {
          method: 'POST',
          headers: { 'content-type': FHIR_JSON, accept: FHIR_JSON },
          body: JSON.stringify(body),
        }),
        'checkCoverageEligibility',
      );
      if (response.status === 404) {
        return { status: 'UNKNOWN', closureReason: null, fiscalYear: null, ceiling: null, checkedAt: now.toISOString() };
      }
      if (!response.ok) {
        throw new UpstreamUnavailableError(DATASOURCE, `integration-hub $check : HTTP ${response.status}`);
      }
      return toCoverageCheck((await response.json()) as EligibilityResponse);
    });
  }

  async searchCareSheets(patientId: string, from: string, to: string): Promise<CareSheetRecord[]> {
    const url = new URL(`${this.settings.baseUrl}/fhir/ExplanationOfBenefit`);
    url.search = new URLSearchParams({ patient: patientId, from, to }).toString();
    const response = await this.call(new Request(url, { headers: { accept: FHIR_JSON } }), 'searchExplanationOfBenefit');
    if (response.status === 404) return [];
    if (!response.ok) {
      throw new UpstreamUnavailableError(DATASOURCE, `integration-hub ExplanationOfBenefit : HTTP ${response.status}`);
    }
    return toCareSheets((await response.json()) as EobBundle);
  }
}
