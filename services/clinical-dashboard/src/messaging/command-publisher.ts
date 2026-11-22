import { v7 as uuidv7 } from 'uuid';
import type { CareCommand, Clock, CommandPublisher } from '../application/ports.js';
import { currentTraceparent } from '../observability/trace.js';
import { encodeCommand } from './cloudevents.js';
import type { RecordSender } from './kafka-types.js';
import type { EventSchemaValidator } from './schema-validator.js';

/**
 * Publishes physicians' commands on `nabd.care.commands.v1` as binary-mode CloudEvents (key = patientId, UUIDv7
 * `ce_id`, `correlationid` = alertId, `traceparent` of the current request). The payload is checked against its
 * JSON Schema first: the dashboard never emits an event that breaks the contract.
 */
export class KafkaCommandPublisher implements CommandPublisher {
  constructor(
    private readonly sender: RecordSender,
    private readonly validator: EventSchemaValidator,
    private readonly clock: Clock,
  ) {}

  async publish(command: CareCommand): Promise<void> {
    const validation = this.validator.validate(command.type, command.data);
    if (!validation.valid) {
      throw new Error(`Commande ${command.type} non conforme au contrat : ${validation.errors}`);
    }
    await this.sender.send(
      encodeCommand(command, { id: uuidv7(), time: this.clock.now(), traceparent: currentTraceparent() }),
    );
  }
}
