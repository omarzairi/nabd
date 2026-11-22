import type { Principal } from '../auth/principal.js';
import type { Loaders } from '../loaders/loaders.js';
import type { CareHistoryService } from '../application/care-history.js';
import type { InterventionCommands } from '../application/intervention-commands.js';
import type { PatientDirectoryService } from '../application/patient-directory.js';
import type {
  Clock,
  HubPort,
  PortalPort,
  ReadModelRepository,
  StaffDirectory,
  TelemetryPort,
} from '../application/ports.js';
import type { DashboardPubSub } from '../subscriptions/pubsub.js';
import type { VitalsFeed } from '../subscriptions/vitals-feed.js';

export type Datasource = 'patient-portal' | 'telemetry' | 'integration-hub';

/** Application services shared by every request (built once by the composition root). */
export interface DashboardServices {
  repository: ReadModelRepository;
  portal: PortalPort;
  telemetry: TelemetryPort;
  hub: HubPort;
  staff: StaffDirectory;
  commands: InterventionCommands;
  directory: PatientDirectoryService;
  careHistory: CareHistoryService;
  pubsub: DashboardPubSub;
  vitalsFeed: VitalsFeed;
  clock: Clock;
}

/** GraphQL context of one operation. */
export interface GraphQLContext {
  principal: Principal;
  services: DashboardServices;
  loaders: Loaders;
  /** Upstream datasources that failed during this operation (reported as `UPSTREAM_UNAVAILABLE`). */
  degraded: Set<Datasource>;
  /** Fresh DataLoaders: called for every event of a subscription so cached values never go stale. */
  renewLoaders(): void;
}
