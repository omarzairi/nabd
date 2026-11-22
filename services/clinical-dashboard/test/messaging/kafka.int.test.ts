/**
 * CONTAINER PHASE ONLY (`npm run test:int`): Kafka round trip through a real broker (apache/kafka-native, KRaft).
 * Not part of the default local run (no containers on the development machine).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Admin, Consumer, MessagesStreamModes, stringDeserializers } from '@platformatic/kafka';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KafkaEventConsumer, KafkaRecordSender } from '../../src/messaging/kafka.js';
import { MessageProcessor } from '../../src/messaging/message-processor.js';
import { EventSchemaValidator } from '../../src/messaging/schema-validator.js';
import { CONSUMER_GROUP } from '../../src/readmodel/events.js';
import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { ReadModelProjector } from '../../src/readmodel/projections.js';
import { waitFor } from '../support/sse.js';
import { AHMED } from '../fixtures.js';

const HOST_PORT = 39094;
const SCHEMAS_DIR = fileURLToPath(new URL('../../../../contracts/jsonschema/', import.meta.url));
const ALERTS = 'nabd.telemetry.alerts.v1';
const DLQ = `${ALERTS}.dlq.${CONSUMER_GROUP}`;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

let broker: StartedTestContainer;
const bootstrapBrokers = [`localhost:${HOST_PORT}`];

beforeAll(async () => {
  broker = await new GenericContainer('apache/kafka-native:4.4.0')
    .withExposedPorts({ container: 9094, host: HOST_PORT })
    .withEnvironment({
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_LISTENERS: 'INTERNAL://:9092,CONTROLLER://:9093,EXTERNAL://:9094',
      KAFKA_ADVERTISED_LISTENERS: `INTERNAL://localhost:9092,EXTERNAL://localhost:${HOST_PORT}`,
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'INTERNAL:PLAINTEXT,CONTROLLER:PLAINTEXT,EXTERNAL:PLAINTEXT',
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_INTER_BROKER_LISTENER_NAME: 'INTERNAL',
      KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
    })
    .withWaitStrategy(Wait.forLogMessage(/Kafka Server started/))
    .start();

  const admin = new Admin({ clientId: 'it-admin', bootstrapBrokers });
  await admin.createTopics({ topics: [ALERTS], partitions: 3, replicas: 1 });
  await admin.createTopics({ topics: [DLQ], partitions: 1, replicas: 1 });
  await admin.close();
}, 180_000);

afterAll(async () => {
  await broker?.stop();
});

describe('Kafka round trip (container phase)', () => {
  it('projects a valid alert once despite redelivery and dead-letters an invalid one', async () => {
    const repository = new InMemoryReadModelRepository();
    const raised: string[] = [];
    const projector = new ReadModelProjector(repository, {
      alertRaised: (alert) => void raised.push(alert.id),
      interventionUpdated: () => undefined,
      anomalyDetected: () => undefined,
    });
    const sender = new KafkaRecordSender({ bootstrapBrokers, clientId: 'it-dashboard' });
    const processor = new MessageProcessor({
      projector,
      validator: await EventSchemaValidator.load(SCHEMAS_DIR),
      deadLetters: sender,
      consumer: CONSUMER_GROUP,
      maxAttempts: 3,
      backoffMs: () => 10,
    });
    const consumer = new KafkaEventConsumer(
      { bootstrapBrokers, clientId: 'it-dashboard', groupId: CONSUMER_GROUP, topics: [ALERTS] },
      processor,
      silent,
    );
    await consumer.start();

    const headers = {
      ce_specversion: '1.0',
      ce_id: '0190a000-0000-7000-8009-000000000001',
      ce_source: '/nabd/telemetry',
      ce_type: 'tn.nabd.telemetry.alert.raised.v1',
      ce_time: '2026-11-17T10:20:30Z',
      ce_subject: AHMED,
      'content-type': 'application/json',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      correlationid: '0190a000-0000-7000-8005-000000000001',
    };
    const payload = readFileSync(`${SCHEMAS_DIR}examples/telemetry.alert.raised.v1.example.json`);
    await sender.send({ topic: ALERTS, key: AHMED, value: payload, headers });
    await sender.send({ topic: ALERTS, key: AHMED, value: payload, headers }); // redelivery (same ce_id)
    await sender.send({
      topic: ALERTS,
      key: AHMED,
      value: Buffer.from('{"alertId":"broken"}'),
      headers: { ...headers, ce_id: '0190a000-0000-7000-8009-0000000000ee' },
    });

    await waitFor(() => raised.length === 1, 30_000);
    expect((await repository.getAlerts(['0190a000-0000-7000-8005-000000000001']))[0]?.risk).toBe('HIGH');

    const dlqReader = new Consumer({ clientId: 'it-dlq', groupId: 'it-dlq', bootstrapBrokers, deserializers: stringDeserializers });
    const stream = await dlqReader.consume({ topics: [DLQ], mode: MessagesStreamModes.EARLIEST, autocommit: true });
    const [deadLetter] = await new Promise<Array<{ headers: Map<string, string> }>>((resolve) => {
      stream.once('data', (message) => resolve([message]));
    });
    expect(deadLetter?.headers.get('dlq_consumer')).toBe(CONSUMER_GROUP);
    expect(deadLetter?.headers.get('dlq_reason')).toMatch(/^SchemaValidationError/);
    expect(raised).toHaveLength(1);

    await stream.close();
    await dlqReader.close();
    await consumer.stop();
    await sender.close();
  });
});
