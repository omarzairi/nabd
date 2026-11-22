import { assertPatientAccess, assertStaff } from '../auth/policies.js';
import type { QueryResolvers } from '../generated/graphql.js';
import type { GraphQLContext } from './context.js';

export const Query: QueryResolvers<GraphQLContext> = {
  /** 360° view. Object-level check first: a patient token never learns whether another patient exists. */
  patient: (_root, { id }, ctx) => {
    assertPatientAccess(ctx.principal, id);
    return ctx.loaders.patient.load(id);
  },

  patients: async (_root, { filter, first, after }, ctx) => {
    assertStaff(ctx.principal);
    const { connection, telemetryDegraded } = await ctx.services.directory.search(filter, first, after, ctx.loaders);
    if (telemetryDegraded) ctx.degraded.add('telemetry');
    return connection;
  },

  /** Patients may read their own history; clinicians every history. */
  careHistory: (_root, { patientId, groupBy, from, to }, ctx) => {
    assertPatientAccess(ctx.principal, patientId);
    return ctx.services.careHistory.history(patientId, groupBy, from, to);
  },

  interventions: (_root, { status }, ctx) => {
    assertStaff(ctx.principal);
    return ctx.services.repository.listInterventions(status ?? null);
  },

  intervention: (_root, { id }, ctx) => {
    assertStaff(ctx.principal);
    return ctx.loaders.intervention.load(id);
  },
};
