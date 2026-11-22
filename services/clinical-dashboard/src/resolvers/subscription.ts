import { filter, pipe } from 'graphql-yoga';
import { assertPatientAccess, assertStaff } from '../auth/policies.js';
import type { AlertRecord, AnomalyRecord, InterventionRecord, VitalsUpdateEvent } from '../domain/model.js';
import type { SubscriptionResolvers } from '../generated/graphql.js';
import { withResource } from '../subscriptions/iterators.js';
import type { GraphQLContext } from './context.js';

/** Each event is resolved with fresh DataLoaders (the subscription context lives as long as the stream). */
function fresh<T>(payload: T, _args: unknown, context: GraphQLContext): T {
  context.renewLoaders();
  return payload;
}

export const Subscription: SubscriptionResolvers<GraphQLContext> = {
  alertRaised: {
    subscribe: (_root, { patientId }, ctx) => {
      if (patientId) assertPatientAccess(ctx.principal, patientId);
      else assertStaff(ctx.principal);
      return pipe(
        ctx.services.pubsub.subscribe('alert:raised'),
        filter((alert: AlertRecord) => !patientId || alert.patientId === patientId),
      );
    },
    resolve: fresh,
  },

  interventionUpdated: {
    subscribe: (_root, { id }, ctx) => {
      assertStaff(ctx.principal);
      return pipe(
        ctx.services.pubsub.subscribe('intervention:updated'),
        filter((intervention: InterventionRecord) => !id || intervention.id === id),
      );
    },
    resolve: fresh,
  },

  vitalsUpdated: {
    subscribe: (_root, { patientId }, ctx) => {
      assertPatientAccess(ctx.principal, patientId);
      const { vitalsFeed, pubsub } = ctx.services;
      // The upstream stream is acquired when the client starts reading and released when it leaves.
      return withResource<VitalsUpdateEvent>(pubsub.subscribe('vitals:updated', patientId), () =>
        vitalsFeed.acquire(patientId),
      );
    },
    resolve: fresh,
  },

  anomalyDetected: {
    subscribe: (_root, { patientId }, ctx) => {
      if (patientId) assertPatientAccess(ctx.principal, patientId);
      else assertStaff(ctx.principal);
      return pipe(
        ctx.services.pubsub.subscribe('anomaly:detected'),
        filter((anomaly: AnomalyRecord) => !patientId || anomaly.patientId === patientId),
      );
    },
    resolve: fresh,
  },
};
