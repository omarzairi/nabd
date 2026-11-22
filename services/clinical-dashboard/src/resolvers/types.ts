import { canAccessPatient } from '../auth/policies.js';
import { monitoringFrequency, NEWS2_PARAMETER_OF } from '../domain/clinical.js';
import { DomainError } from '../domain/errors.js';
import type { News2Record, PatientRecord } from '../domain/model.js';
import type {
  AiAnomalyResolvers,
  AlertResolvers,
  InterventionResolvers,
  News2AssessmentResolvers,
} from '../generated/graphql.js';
import type { GraphQLContext } from './context.js';

/**
 * Nested patient resolution re-checks object-level access (BOLA): a path such as the publish mutation payload or a
 * nested alert must not disclose a patient the caller may not read (e.g. the orchestrator's service account).
 */
async function patientOf(patientId: string, context: GraphQLContext): Promise<PatientRecord> {
  if (!canAccessPatient(context.principal, patientId)) {
    throw new DomainError('FORBIDDEN', 'Accès refusé : dossier patient non autorisé pour ce compte.');
  }
  const patient = await context.loaders.patient.load(patientId);
  if (!patient) throw new DomainError('NOT_FOUND', 'Patient introuvable dans le tableau de bord.');
  return patient;
}

function pointsFor(type: string, news2: News2Record | null): number | null {
  const parameter = NEWS2_PARAMETER_OF[type as keyof typeof NEWS2_PARAMETER_OF];
  if (!parameter || !news2) return null;
  return news2.components.find((c) => c.parameter === parameter)?.points ?? null;
}

export const Alert: AlertResolvers<GraphQLContext> = {
  patient: (alert, _args, ctx) => patientOf(alert.patientId, ctx),
  evidence: (alert) =>
    alert.evidence.map((reading) => ({
      ...reading,
      deviceId: alert.deviceId,
      news2Points: pointsFor(reading.type, alert.news2),
    })),
  intervention: (alert, _args, ctx) => ctx.loaders.interventionByAlert.load(alert.id),
};

export const Intervention: InterventionResolvers<GraphQLContext> = {
  alert: (intervention, _args, ctx) => ctx.loaders.alert.load(intervention.alertId),
  patient: (intervention, _args, ctx) => patientOf(intervention.patientId, ctx),
};

export const News2Assessment: News2AssessmentResolvers<GraphQLContext> = {
  monitoringFrequency: (score) => monitoringFrequency(score.risk, score.total),
};

/** AI pre-alert (ruling R21): the read model stores no decisional flag because a pre-alert is never decisional. */
export const AiAnomaly: AiAnomalyResolvers<GraphQLContext> = {
  decisional: () => false,
};
