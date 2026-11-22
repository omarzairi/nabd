import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/**
 * Configuration from the environment. Names are those of `deploy/compose/compose.yaml` (block `clinical-dashboard`);
 * extra variables (all optional) are documented in the README. Defaults allow a local run without containers.
 */
export interface Config {
  port: number;
  production: boolean;
  logLevel: string;
  serviceName: string;
  /** `null`: in-memory read model (local run without PostgreSQL). */
  databaseUrl: string | null;
  /** Empty: no Kafka (no projection from events, commands only logged). */
  kafkaBootstrap: string[];
  kafkaClientId: string;
  kafkaMaxAttempts: number;
  portalBaseUrl: string;
  telemetryGrpcUrl: string;
  hubBaseUrl: string;
  upstreamTimeoutMs: number;
  vitalsWindowSeconds: number;
  vitalsNews2RefreshMs: number;
  keycloak: {
    issuer: string;
    jwksUrl: string;
    tokenUrl: string;
    audience: string;
    clientId: string;
    clientSecret: string | null;
  };
  schemaPath: string;
  seedDataPath: string;
  eventSchemasPath: string;
  persistedDocumentsPath: string | null;
  maxDepth: number;
  maxCost: number;
  shutdownGraceMs: number;
}

/** Service root (`services/clinical-dashboard`), from `src/` (tests) or `dist/` (image). */
const SERVICE_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const CONTRACTS = resolve(SERVICE_ROOT, '../../contracts');

type Env = Record<string, string | undefined>;

function text(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}

function optional(env: Env, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function integer(env: Env, name: string, fallback: number, min = 1): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Variable d'environnement ${name} invalide : « ${raw} » (entier ≥ ${min} attendu).`);
  }
  return value;
}

export function loadConfig(env: Env = process.env): Config {
  const issuer = text(env, 'KEYCLOAK_ISSUER', 'http://localhost:8000/auth/realms/nabd');
  const telemetry = text(env, 'TELEMETRY_GRPC_ADDRESS', 'localhost:9090');
  return {
    port: integer(env, 'PORT', 4000),
    production: env.NODE_ENV === 'production',
    logLevel: text(env, 'LOG_LEVEL', 'info'),
    serviceName: text(env, 'OTEL_SERVICE_NAME', 'clinical-dashboard'),
    databaseUrl: optional(env, 'DATABASE_URL'),
    kafkaBootstrap: (optional(env, 'KAFKA_BOOTSTRAP') ?? '')
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean),
    kafkaClientId: text(env, 'KAFKA_CLIENT_ID', 'clinical-dashboard'),
    kafkaMaxAttempts: integer(env, 'KAFKA_MAX_ATTEMPTS', 3),
    portalBaseUrl: text(env, 'PORTAL_BASE_URL', 'http://localhost:8083/api/v1').replace(/\/$/, ''),
    telemetryGrpcUrl: /^https?:\/\//.test(telemetry) ? telemetry : `http://${telemetry}`,
    hubBaseUrl: text(env, 'HUB_BASE_URL', 'http://localhost:8082').replace(/\/$/, ''),
    upstreamTimeoutMs: integer(env, 'UPSTREAM_TIMEOUT_MS', 3_000),
    vitalsWindowSeconds: integer(env, 'VITALS_WINDOW_SECONDS', 900),
    vitalsNews2RefreshMs: integer(env, 'VITALS_NEWS2_REFRESH_MS', 15_000),
    keycloak: {
      issuer,
      jwksUrl: text(env, 'KEYCLOAK_JWKS_URL', `${issuer}/protocol/openid-connect/certs`),
      tokenUrl: text(env, 'KEYCLOAK_TOKEN_URL', `${issuer}/protocol/openid-connect/token`),
      audience: text(env, 'KEYCLOAK_AUDIENCE', 'nabd-api'),
      clientId: text(env, 'KEYCLOAK_CLIENT_ID', 'svc-dashboard'),
      clientSecret: optional(env, 'KEYCLOAK_CLIENT_SECRET'),
    },
    schemaPath: text(env, 'SCHEMA_PATH', resolve(CONTRACTS, 'graphql/clinical-dashboard.graphql')),
    seedDataPath: text(env, 'SEED_DATA_PATH', resolve(CONTRACTS, 'seed/seed-data.yaml')),
    eventSchemasPath: text(env, 'EVENT_SCHEMAS_PATH', resolve(CONTRACTS, 'jsonschema')),
    persistedDocumentsPath: optional(env, 'PERSISTED_DOCUMENTS_PATH'),
    maxDepth: integer(env, 'QUERY_MAX_DEPTH', 8),
    maxCost: integer(env, 'QUERY_MAX_COST', 5_000),
    shutdownGraceMs: integer(env, 'SHUTDOWN_GRACE_MS', 10_000),
  };
}
