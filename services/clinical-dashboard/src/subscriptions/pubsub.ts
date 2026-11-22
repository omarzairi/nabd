import { SlidingBuffer } from '@repeaterjs/repeater';
import { createPubSub } from 'graphql-yoga';
import type { AlertRecord, AnomalyRecord, InterventionRecord, VitalsUpdateEvent } from '../domain/model.js';
import type { ChangeNotifier } from '../application/ports.js';

/**
 * In-process Publish-Subscribe channel between the projections (and the publish mutation) and the SSE
 * subscriptions. Single instance by design; several replicas would need a shared broker (e.g. Redis pub/sub).
 */
export type DashboardPubSub = ReturnType<typeof createDashboardPubSub>;

/** A slow SSE client keeps the latest 256 events instead of failing the stream (sliding buffer). */
export function createDashboardPubSub(eventTarget?: EventTarget) {
  return createPubSub<{
    'alert:raised': [alert: AlertRecord];
    'intervention:updated': [intervention: InterventionRecord];
    'vitals:updated': [patientId: string, update: VitalsUpdateEvent];
    'anomaly:detected': [anomaly: AnomalyRecord];
  }>({
    ...(eventTarget ? { eventTarget: eventTarget as never } : {}),
    repeaterBuffer: new SlidingBuffer(256),
  });
}

export class PubSubChangeNotifier implements ChangeNotifier {
  constructor(private readonly pubsub: DashboardPubSub) {}

  alertRaised(alert: AlertRecord): void {
    this.pubsub.publish('alert:raised', alert);
  }

  interventionUpdated(intervention: InterventionRecord): void {
    this.pubsub.publish('intervention:updated', intervention);
  }

  anomalyDetected(anomaly: AnomalyRecord): void {
    this.pubsub.publish('anomaly:detected', anomaly);
  }
}
