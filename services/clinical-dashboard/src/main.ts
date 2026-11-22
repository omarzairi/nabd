import { createGrpcTransport } from '@connectrpc/connect-node';
import pg from 'pg';
import { createDashboard } from './app.js';
import { JoseTokenVerifier } from './auth/jwt.js';
import { loadConfig } from './config.js';
import { systemClock, type CareCommand, type CommandPublisher, type ReadModelRepository } from './application/ports.js';
import { HubFhirAdapter } from './datasources/hub/hub-adapter.js';
import { PortalRestAdapter } from './datasources/portal/portal-adapter.js';
import { ClientCredentialsTokenProvider, StaticTokenProvider, type TokenProvider } from './datasources/service-token.js';
import { TelemetryGrpcAdapter } from './datasources/telemetry/telemetry-adapter.js';
import { loadPersistedDocuments } from './http/persisted-documents.js';
import { createHttpServer, type ReadinessCheck } from './http/server.js';
import { KafkaCommandPublisher } from './messaging/command-publisher.js';
import { jitteredBackoff, MessageProcessor } from './messaging/message-processor.js';
import { EventSchemaValidator } from './messaging/schema-validator.js';
import { createLogger, type Logger } from './observability/logger.js';
import { shutdownTelemetry } from './observability/otel.js';
import { CONSUMED_TOPICS, CONSUMER_GROUP } from './readmodel/events.js';
import { InMemoryReadModelRepository } from './readmodel/memory-repository.js';
import { migrate } from './readmodel/postgres/migrations.js';
import { PostgresReadModelRepository } from './readmodel/postgres/postgres-repository.js';
import { loadSchemaSdl } from './schema/build-schema.js';
import { applySeed, loadSeedFile, SeedStaffDirectory } from './seed/seed-loader.js';

/** Local runs without Kafka: commands are only logged (the orchestrator will not receive them). */
class LoggingCommandPublisher implements CommandPublisher {
  constructor(private readonly logger: Logger) {}
  async publish(command: CareCommand): Promise<void> {
    this.logger.warn({ ce_type: command.type, correlationId: command.correlationId }, 'Kafka not configured: command not published');
  }
}

async function retry<T>(what: string, logger: Logger, task: () => Promise<T>, attempts = 30, delayMs = 2_000): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= attempts) throw error;
      logger.warn({ err: error, attempt }, `${what} failed, retrying`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, serviceName: config.serviceName });
  let ready = false;

  // --- Contracts and reference data ------------------------------------------------------------------------------
  const schemaSdl = await loadSchemaSdl(config.schemaPath);
  const seed = await loadSeedFile(config.seedDataPath);
  const validator = await EventSchemaValidator.load(config.eventSchemasPath);
  const persistedDocuments = config.persistedDocumentsPath
    ? await loadPersistedDocuments(config.persistedDocumentsPath)
    : null;

  // --- Read model (PostgreSQL, or in memory for a local run) ----------------------------------------------------
  const pool = config.databaseUrl
    ? new pg.Pool({
        connectionString: config.databaseUrl,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 10_000,
        application_name: config.serviceName,
      })
    : null;
  pool?.on('error', (error) => logger.error({ err: error }, 'idle PostgreSQL client error'));
  if (pool) await retry('database migration', logger, () => migrate(pool));
  else logger.warn('DATABASE_URL not set: in-memory read model');
  const repository: ReadModelRepository = pool ? new PostgresReadModelRepository(pool) : new InMemoryReadModelRepository();
  await retry('seed loading', logger, () => applySeed(repository, seed));
  const staff = new SeedStaffDirectory(seed.staff);

  // --- Datasources (svc-dashboard identity) ---------------------------------------------------------------------
  const tokens: TokenProvider = config.keycloak.clientSecret
    ? new ClientCredentialsTokenProvider({
        tokenUrl: config.keycloak.tokenUrl,
        clientId: config.keycloak.clientId,
        clientSecret: config.keycloak.clientSecret,
      })
    : new StaticTokenProvider(null);
  if (!config.keycloak.clientSecret) logger.warn('KEYCLOAK_CLIENT_SECRET not set: upstream calls without service token');
  const portal = new PortalRestAdapter({ baseUrl: config.portalBaseUrl, tokens, staff, timeoutMs: config.upstreamTimeoutMs });
  const hub = new HubFhirAdapter({ baseUrl: config.hubBaseUrl, tokens, timeoutMs: config.upstreamTimeoutMs });
  const telemetry = new TelemetryGrpcAdapter({
    transport: createGrpcTransport({ baseUrl: config.telemetryGrpcUrl }),
    tokens,
    timeoutMs: config.upstreamTimeoutMs,
    windowSeconds: config.vitalsWindowSeconds,
  });

  // --- Kafka (loaded lazily: local runs without a broker never load the client) ---------------------------------
  const kafka = config.kafkaBootstrap.length > 0 ? await import('./messaging/kafka.js') : null;
  const sender = kafka
    ? new kafka.KafkaRecordSender({ bootstrapBrokers: config.kafkaBootstrap, clientId: config.kafkaClientId })
    : null;
  const publisher: CommandPublisher = sender
    ? new KafkaCommandPublisher(sender, validator, systemClock)
    : new LoggingCommandPublisher(logger);
  if (!sender) logger.warn('KAFKA_BOOTSTRAP not set: no event projection, commands are not published');

  // --- Application -------------------------------------------------------------------------------------------------
  const dashboard = createDashboard({
    repository,
    portal,
    telemetry,
    hub,
    publisher,
    staff,
    verifier: JoseTokenVerifier.fromJwksUrl(config.keycloak.jwksUrl, config.keycloak.issuer, config.keycloak.audience, logger),
    clock: systemClock,
    logger,
    options: {
      schemaSdl,
      production: config.production,
      maxDepth: config.maxDepth,
      maxCost: config.maxCost,
      persistedDocuments,
      vitalsNews2RefreshMs: config.vitalsNews2RefreshMs,
    },
  });

  const consumer =
    kafka && sender
      ? new kafka.KafkaEventConsumer(
          { bootstrapBrokers: config.kafkaBootstrap, clientId: config.kafkaClientId, groupId: CONSUMER_GROUP, topics: CONSUMED_TOPICS },
          new MessageProcessor({
            projector: dashboard.projector,
            validator,
            deadLetters: sender,
            consumer: CONSUMER_GROUP,
            maxAttempts: config.kafkaMaxAttempts,
            backoffMs: jitteredBackoff(200, 5_000),
            logger,
          }),
          logger,
        )
      : null;

  const readiness: ReadinessCheck[] = [
    { name: 'startup', check: async () => ready },
    { name: 'readModel', check: async () => (await repository.ping(), true) },
    ...(consumer ? [{ name: 'kafka', check: async () => consumer.isRunning() }] : []),
  ];
  const server = createHttpServer({ yoga: dashboard.yoga, readiness, logger });
  await new Promise<void>((resolve) => server.listen(config.port, resolve));
  if (consumer) await retry('kafka consumer start', logger, () => consumer.start());
  ready = true;
  logger.info({ port: config.port, production: config.production }, 'clinical-dashboard ready');

  // --- Graceful shutdown -------------------------------------------------------------------------------------------
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    ready = false;
    logger.info({ signal }, 'shutting down');
    setTimeout(() => process.exit(1), config.shutdownGraceMs + 5_000).unref();
    await consumer?.stop();
    dashboard.services.vitalsFeed.close();
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), config.shutdownGraceMs).unref(); // open SSE streams
    await closed;
    await sender?.close().catch(() => undefined);
    await pool?.end().catch(() => undefined);
    logger.info('stopped');
    await shutdownTelemetry();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'fatal',
      service: process.env.OTEL_SERVICE_NAME ?? 'clinical-dashboard',
      message: 'startup failed',
      err: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
    })}\n`,
  );
  process.exit(1);
});
