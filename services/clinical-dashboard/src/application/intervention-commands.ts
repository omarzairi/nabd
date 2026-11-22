import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors.js';
import {
  applySheetPublished,
  isClosed,
  recordAcknowledgement,
  recordFalseAlarm,
  type SheetPublication,
} from '../domain/intervention.js';
import type { InterventionRecord } from '../domain/model.js';
import { correlationId } from '../observability/context.js';
import type { ChangeNotifier, Clock, CommandPublisher, ReadModelRepository } from './ports.js';

type WarnLogger = { warn(details: Record<string, unknown>, message: string): void };

/**
 * Request id (x-correlation-id, reused by a client retry) completing the command idempotency key. The HTTP server
 * always sets one; outside a request context a fresh UUID is used — never a constant, which would make two distinct
 * commands of one physician on one intervention share a `ce_id` and the second be dropped as a duplicate.
 */
const requestKey = (interventionId: string, command: string, actor: string) =>
  `${interventionId}|${command}|${actor}|${correlationId() ?? randomUUID()}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 1000;

function requireUuid(value: string, field: string): void {
  if (!UUID.test(value)) throw new DomainError('BAD_USER_INPUT', `« ${field} » doit être un UUID.`);
}

/**
 * Command side of the dashboard (CQRS): physicians' decisions are not applied here but sent to the orchestrator as
 * commands on `nabd.care.commands.v1` (converted into Temporal signals). The read model only keeps a local trace;
 * the authoritative state comes back through `intervention.*` events.
 */
export class InterventionCommands {
  constructor(
    private readonly repository: ReadModelRepository,
    private readonly publisher: CommandPublisher,
    private readonly notifier: ChangeNotifier,
    private readonly clock: Clock,
    private readonly logger?: WarnLogger,
  ) {}

  /** The command is out: the local trace is best-effort (the orchestrator's events bring the state back anyway). */
  private async trace(intervention: InterventionRecord, change: (current: InterventionRecord) => InterventionRecord) {
    try {
      return await this.update(intervention.id, change);
    } catch (error) {
      this.logger?.warn({ err: error, interventionId: intervention.id }, 'local trace of a published command not recorded');
      return change(intervention);
    }
  }

  private async openIntervention(id: string): Promise<InterventionRecord> {
    const [intervention] = await this.repository.getInterventions([id]);
    if (!intervention) throw new DomainError('NOT_FOUND', 'Intervention introuvable.');
    if (isClosed(intervention)) {
      throw new DomainError('CONFLICT', 'Intervention déjà close : aucune commande n’est plus acceptée.');
    }
    return intervention;
  }

  private async update(id: string, change: (current: InterventionRecord) => InterventionRecord) {
    const updated = await this.repository.transaction(async (tx) => {
      const current = await tx.getIntervention(id);
      if (!current) throw new DomainError('NOT_FOUND', 'Intervention introuvable.');
      const next = change(current);
      await tx.saveIntervention(next);
      return next;
    });
    this.notifier.interventionUpdated(updated);
    return updated;
  }

  /** `Mutation.acknowledgeIntervention` → command `intervention.acknowledge`. */
  async acknowledge(actor: string, interventionId: string, note: string | null | undefined): Promise<InterventionRecord> {
    const text = note?.trim() ? note.trim() : null;
    if (text && text.length > MAX_TEXT) {
      throw new DomainError('BAD_USER_INPUT', `La note est limitée à ${MAX_TEXT} caractères.`);
    }
    const intervention = await this.openIntervention(interventionId);
    const at = this.clock.now().toISOString();
    await this.publisher.publish({
      type: 'tn.nabd.care.intervention.acknowledge.v1',
      idempotencyKey: requestKey(intervention.id, 'acknowledge', actor),
      patientId: intervention.patientId,
      correlationId: intervention.alertId,
      data: {
        interventionId: intervention.id,
        patientId: intervention.patientId,
        acknowledgedBy: actor,
        ...(text ? { note: text } : {}),
        acknowledgedAt: at,
      },
    });
    return this.trace(intervention, (current) => recordAcknowledgement(current, { by: actor, note: text, at }));
  }

  /** `Mutation.markFalseAlarm` → command `intervention.false-alarm` (the saga runs the compensations). */
  async markFalseAlarm(actor: string, interventionId: string, reason: string): Promise<InterventionRecord> {
    const text = reason.trim();
    if (!text) throw new DomainError('BAD_USER_INPUT', 'Le motif de la fausse alerte est obligatoire.');
    if (text.length > MAX_TEXT) throw new DomainError('BAD_USER_INPUT', `Le motif est limité à ${MAX_TEXT} caractères.`);
    const intervention = await this.openIntervention(interventionId);
    await this.publisher.publish({
      type: 'tn.nabd.care.intervention.false-alarm.v1',
      idempotencyKey: requestKey(intervention.id, 'false-alarm', actor),
      patientId: intervention.patientId,
      correlationId: intervention.alertId,
      data: {
        interventionId: intervention.id,
        patientId: intervention.patientId,
        declaredBy: actor,
        reason: text,
        declaredAt: this.clock.now().toISOString(),
      },
    });
    return this.trace(intervention, (current) => recordFalseAlarm(current, text));
  }

  /** `Mutation.publishInterventionSheet` (orchestrator only): idempotent on interventionId. */
  async publishSheet(publication: SheetPublication): Promise<InterventionRecord> {
    requireUuid(publication.interventionId, 'interventionId');
    requireUuid(publication.alertId, 'alertId');
    requireUuid(publication.patientId, 'patientId');
    if (!publication.sheet.summary.trim()) throw new DomainError('BAD_USER_INPUT', 'La synthèse de la fiche est vide.');
    const [patient] = await this.repository.getPatients([publication.patientId]);
    if (!patient) throw new DomainError('NOT_FOUND', 'Patient inconnu du tableau de bord.');
    const [alert] = await this.repository.getAlerts([publication.alertId]);
    if (alert && alert.patientId !== publication.patientId) {
      throw new DomainError('CONFLICT', 'Cette alerte concerne un autre patient.');
    }

    const publishedAt = this.clock.now().toISOString();
    const { intervention, changed } = await this.repository.transaction(async (tx) => {
      const current = await tx.getIntervention(publication.interventionId);
      if (current && current.patientId !== publication.patientId) {
        throw new DomainError('CONFLICT', 'Cette intervention concerne un autre patient.');
      }
      if (current && current.alertId !== publication.alertId) {
        throw new DomainError('CONFLICT', 'Cette intervention a été déclenchée par une autre alerte.');
      }
      const projected = applySheetPublished(current, publication, publishedAt);
      if (projected.changed) await tx.saveIntervention(projected.intervention);
      return projected;
    });
    if (changed) this.notifier.interventionUpdated(intervention);
    return intervention;
  }
}
