import { actorName } from '../auth/principal.js';
import { assertOrchestrator } from '../auth/policies.js';
import type { MutationResolvers } from '../generated/graphql.js';
import type { GraphQLContext } from './context.js';

export const Mutation: MutationResolvers<GraphQLContext> = {
  /** `@auth(roles: [SERVICE])` (directive) + caller must be `svc-orchestrator`. */
  publishInterventionSheet: async (_root, { input }, ctx) => {
    assertOrchestrator(ctx.principal);
    const intervention = await ctx.services.commands.publishSheet({
      interventionId: input.interventionId,
      alertId: input.alertId,
      patientId: input.patientId,
      routingDecision: input.routingDecision,
      coverageStatus: input.coverageStatus,
      ambulanceDispatchId: input.ambulanceDispatchId ?? null,
      appointmentId: input.appointmentId ?? null,
      sheet: {
        summary: input.sheet.summary,
        source: input.sheet.source,
        model: input.sheet.model ?? null,
        findings: input.sheet.findings.map((f) => ({ statement: f.statement, sourceRef: f.sourceRef })),
        recommendations: [...input.sheet.recommendations],
        allergies: [...input.sheet.allergies],
        currentTreatments: [...input.sheet.currentTreatments],
        generatedAt: input.sheet.generatedAt,
      },
    });
    return { intervention };
  },

  /** `@auth(roles: [MEDECIN])`. */
  acknowledgeIntervention: async (_root, { id, note }, ctx) => ({
    intervention: await ctx.services.commands.acknowledge(actorName(ctx.principal), id, note),
  }),

  /** `@auth(roles: [MEDECIN])`. */
  markFalseAlarm: async (_root, { id, reason }, ctx) => ({
    intervention: await ctx.services.commands.markFalseAlarm(actorName(ctx.principal), id, reason),
  }),
};
