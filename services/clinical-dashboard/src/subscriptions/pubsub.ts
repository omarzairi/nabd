import { createPubSub } from 'graphql-yoga';
import type { AlertRecord, InterventionRecord, VitalsUpdateEvent } from '../domain/model.js';
import type { ChangeNotifier } from '../application/ports.js';

/**
 * In-process Publish-Subscribe channel between the projections (and the publish mutation) and the SSE
 * subscriptions. Single instance by design; several replicas would need a shared broker (e.g. Redis pub/sub).
 */
export type DashboardPubSub = ReturnType<typeof createDashboardPubSub>;

export function createDashboardPubSub() {
  return createPubSub<{
    'alert:raised': [alert: AlertRecord];
    'intervention:updated': [intervention: InterventionRecord];
    'vitals:updated': [patientId: string, update: VitalsUpdateEvent];
  }>();
}

export class PubSubChangeNotifier implements ChangeNotifier {
  constructor(private readonly pubsub: DashboardPubSub) {}

  alertRaised(alert: AlertRecord): void {
    this.pubsub.publish('alert:raised', alert);
  }

  interventionUpdated(intervention: InterventionRecord): void {
    this.pubsub.publish('intervention:updated', intervention);
  }
}
