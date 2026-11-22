import type { components, paths } from './generated/hub';
import { createRestClient, expectData } from './http';
import { endpoints } from '@/config';

/** Typed client of the integration hub (REST/FHIR R5 + translation lab) — `/api/hub` behind the gateway. */
type Schemas = components['schemas'];
export type CoverageEligibilityResponse = Schemas['FhirCoverageEligibilityResponse'];
export type ExplanationOfBenefitBundle = Schemas['FhirExplanationOfBenefitBundle'];
export type TranslateRequest = Schemas['TranslateRequest'];
export type TranslateResponse = Schemas['TranslateResponse'];
export type MessageType = Schemas['MessageType'];
export type SourceContentType = Schemas['SourceContentType'];
export type IntegrationPattern = Schemas['IntegrationPattern'];
export type HealthStatus = Schemas['HealthStatus'];

export const PRESTATION_TYPES = [
  'CONSULTATION',
  'ACTE_MEDICAL',
  'PARAMEDICAL',
  'RADIOLOGIE',
  'BIOLOGIE',
  'DENTAIRE',
  'MEDICAMENT_V',
  'MEDICAMENT_E',
  'MEDICAMENT_I',
  'TRANSPORT_SANITAIRE',
] as const;
export type PrestationType = (typeof PRESTATION_TYPES)[number];

const PRESTATION_SYSTEM = 'https://nabd.tn/fhir/CodeSystem/cnam-type-prestation';
const PROVIDER_SYSTEM = 'https://nabd.tn/fhir/sid/cnam-code-conventionnel';
/** Convention code of the hospital in the reference data set (contracts/seed/seed-data.yaml). */
const HOSPITAL_PROVIDER_CODE = 'CNV-ETB-0001';

const fhir = { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' } as const;

const client = createRestClient<paths>(endpoints.hub);

export const hub = {
  /** FHIR `CoverageEligibilityRequest/$check` — translated by the hub into SOAP `verifierDroitsCNAM`. */
  async checkCoverage(patientId: string, prestation: PrestationType, now = new Date()): Promise<CoverageEligibilityResponse> {
    return expectData(
      await client.POST('/fhir/CoverageEligibilityRequest/$check', {
        headers: fhir,
        body: {
          resourceType: 'CoverageEligibilityRequest',
          status: 'active',
          purpose: ['validation', 'benefits'],
          patient: { reference: `Patient/${patientId}` },
          servicedDate: now.toISOString().slice(0, 10),
          created: now.toISOString(),
          provider: { identifier: { system: PROVIDER_SYSTEM, value: HOSPITAL_PROVIDER_CODE } },
          insurer: { display: 'CNAM' },
          item: [{ category: { coding: [{ system: PRESTATION_SYSTEM, code: prestation }] } }],
        },
      }),
    );
  },

  /** FHIR search `ExplanationOfBenefit?patient=` — the certified care history of the current fiscal year. */
  async careHistory(patientId: string): Promise<ExplanationOfBenefitBundle> {
    return expectData(
      await client.GET('/fhir/ExplanationOfBenefit', { headers: { Accept: fhir.Accept }, params: { query: { patient: patientId } } }),
    );
  },

  async translate(request: TranslateRequest): Promise<TranslateResponse> {
    return expectData(await client.POST('/translate', { body: request }));
  },

  async readiness(): Promise<HealthStatus> {
    return expectData(await client.GET('/health/ready'));
  },
};

// --- Reading a CoverageEligibilityResponse ------------------------------------------------------------------------

export interface CoverageSummary {
  /** `null` when the insurer could not answer (unknown insured person, upstream error). */
  inforce: boolean | null;
  disposition?: string;
  periodStart?: string;
  periodEnd?: string;
  /** Annual ceiling and consumption, in dinars (FHIR Money). Absent for the public pathway. */
  ceiling?: { allowed: number; used: number; remaining: number };
  /** Share paid by the CNAM for the requested prestation, in percent. */
  coveredPercent?: number;
  errorCode?: string;
}

/** Extracts what the patient needs to know from the FHIR response (contracts/fhir/mapping-cnam.md §3). */
export function summarizeCoverage(response: CoverageEligibilityResponse): CoverageSummary {
  const errorCode = response.error?.[0]?.code.coding?.[0]?.code ?? response.error?.[0]?.code.text;
  const insurance = response.insurance?.[0];
  if (!insurance || response.outcome === 'error') {
    return { inforce: null, disposition: response.disposition, errorCode };
  }
  const summary: CoverageSummary = {
    inforce: insurance.inforce,
    disposition: response.disposition,
    periodStart: insurance.benefitPeriod?.start,
    periodEnd: insurance.benefitPeriod?.end,
    errorCode,
  };
  for (const benefit of insurance.item?.[0]?.benefit ?? []) {
    const kind = benefit.type.coding?.[0]?.code;
    if (kind === 'benefit' && benefit.allowedMoney) {
      const allowed = benefit.allowedMoney.value;
      const used = benefit.usedMoney?.value ?? 0;
      summary.ceiling = { allowed, used, remaining: Math.max(0, allowed - used) };
    }
    if (kind === 'copay-percent' && benefit.allowedUnsignedInt !== undefined) {
      summary.coveredPercent = 100 - benefit.allowedUnsignedInt;
    }
  }
  return summary;
}
