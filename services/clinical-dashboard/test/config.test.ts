import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('configuration from the environment (deploy/compose/compose.yaml names)', () => {
  it('reads the compose variables', () => {
    const config = loadConfig({
      PORT: '4000',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://dashboard:pw@postgres:5432/dashboard',
      KAFKA_BOOTSTRAP: 'kafka:9092',
      PORTAL_BASE_URL: 'http://patient-portal:8083/api/v1',
      TELEMETRY_GRPC_ADDRESS: 'telemetry:9090',
      HUB_BASE_URL: 'http://integration-hub:8082',
      KEYCLOAK_ISSUER: 'http://localhost:8000/auth/realms/nabd',
      KEYCLOAK_JWKS_URL: 'http://keycloak:8080/auth/realms/nabd/protocol/openid-connect/certs',
      KEYCLOAK_TOKEN_URL: 'http://keycloak:8080/auth/realms/nabd/protocol/openid-connect/token',
      KEYCLOAK_AUDIENCE: 'nabd-api',
      KEYCLOAK_CLIENT_ID: 'svc-dashboard',
      KEYCLOAK_CLIENT_SECRET: 'secret',
      SCHEMA_PATH: '/app/contracts/graphql/clinical-dashboard.graphql',
    });

    expect(config).toMatchObject({
      port: 4000,
      production: true,
      databaseUrl: 'postgres://dashboard:pw@postgres:5432/dashboard',
      kafkaBootstrap: ['kafka:9092'],
      portalBaseUrl: 'http://patient-portal:8083/api/v1',
      telemetryGrpcUrl: 'http://telemetry:9090',
      hubBaseUrl: 'http://integration-hub:8082',
      keycloak: { audience: 'nabd-api', clientId: 'svc-dashboard', clientSecret: 'secret' },
      schemaPath: '/app/contracts/graphql/clinical-dashboard.graphql',
      maxDepth: 8,
      maxCost: 5000,
    });
  });

  it('has local defaults: no database (in-memory read model), no Kafka, repository contracts', () => {
    const config = loadConfig({});
    expect(config.port).toBe(4000);
    expect(config.production).toBe(false);
    expect(config.databaseUrl).toBeNull();
    expect(config.kafkaBootstrap).toEqual([]);
    expect(config.keycloak.issuer).toBe('http://localhost:8000/auth/realms/nabd');
    expect(config.schemaPath.replaceAll('\\', '/')).toMatch(/contracts\/graphql\/clinical-dashboard\.graphql$/);
    expect(config.seedDataPath.replaceAll('\\', '/')).toMatch(/contracts\/seed\/seed-data\.yaml$/);
    expect(config.eventSchemasPath.replaceAll('\\', '/')).toMatch(/contracts\/jsonschema$/);
  });

  it('rejects invalid numbers', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ QUERY_MAX_DEPTH: '0' })).toThrow(/QUERY_MAX_DEPTH/);
  });
});
