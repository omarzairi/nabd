import type { TokenVerifier } from './auth/jwt.js';
import { CareHistoryService } from './application/care-history.js';
import { InterventionCommands } from './application/intervention-commands.js';
import { PatientDirectoryService } from './application/patient-directory.js';
import type {
  Clock,
  CommandPublisher,
  HubPort,
  PortalPort,
  ReadModelRepository,
  StaffDirectory,
  TelemetryPort,
} from './application/ports.js';
import { createDashboardYoga, type DashboardYoga } from './http/yoga.js';
import { ReadModelProjector } from './readmodel/projections.js';
import type { DashboardServices } from './resolvers/context.js';
import { buildDashboardSchema } from './schema/build-schema.js';
import { createDashboardPubSub, PubSubChangeNotifier, type DashboardPubSub } from './subscriptions/pubsub.js';
import { VitalsFeed, type FeedLogger } from './subscriptions/vitals-feed.js';

export interface DashboardOptions {
  /** Contract SDL (read from `SCHEMA_PATH`). */
  schemaSdl: string;
  /** `NODE_ENV=production`: introspection and GraphiQL disabled. */
  production: boolean;
  maxDepth: number;
  maxCost: number;
  /** Persisted-documents allow-list (hash → document); `null` accepts arbitrary operations. */
  persistedDocuments: ReadonlyMap<string, string> | null;
  /** Minimum delay between two NEWS2 refreshes of the live vitals feed. */
  vitalsNews2RefreshMs: number;
}

export interface DashboardDependencies {
  repository: ReadModelRepository;
  portal: PortalPort;
  telemetry: TelemetryPort;
  hub: HubPort;
  publisher: CommandPublisher;
  staff: StaffDirectory;
  verifier: TokenVerifier;
  clock: Clock;
  options: DashboardOptions;
  /** Event target of the in-process pub/sub (tests observe it; default: a new EventTarget). */
  eventTarget?: EventTarget;
  logger?: FeedLogger;
}

export interface Dashboard {
  yoga: DashboardYoga;
  projector: ReadModelProjector;
  pubsub: DashboardPubSub;
  services: DashboardServices;
}

/** Composition root of the hexagon (adapters are injected: real ones in `main.ts`, fakes in tests). */
export function createDashboard(deps: DashboardDependencies): Dashboard {
  const pubsub = createDashboardPubSub(deps.eventTarget);
  const notifier = new PubSubChangeNotifier(pubsub);
  const services: DashboardServices = {
    repository: deps.repository,
    portal: deps.portal,
    telemetry: deps.telemetry,
    hub: deps.hub,
    staff: deps.staff,
    clock: deps.clock,
    pubsub,
    vitalsFeed: new VitalsFeed(deps.telemetry, pubsub, deps.clock, deps.options.vitalsNews2RefreshMs, deps.logger),
    commands: new InterventionCommands(deps.repository, deps.publisher, notifier, deps.clock, deps.logger),
    directory: new PatientDirectoryService(deps.repository),
    careHistory: new CareHistoryService(deps.repository, deps.hub, deps.clock),
  };
  const schema = buildDashboardSchema(deps.options.schemaSdl);
  const yoga = createDashboardYoga(schema, services, deps.verifier, {
    production: deps.options.production,
    maxDepth: deps.options.maxDepth,
    maxCost: deps.options.maxCost,
    persistedDocuments: deps.options.persistedDocuments,
  });
  const projector = new ReadModelProjector(deps.repository, notifier, () => deps.clock.now());
  return { yoga, projector, pubsub, services };
}
