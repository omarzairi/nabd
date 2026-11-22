import { defineConfig } from 'vitest/config';

// Same resolution conditions as vitest.config.ts (single graphql-js instance).
const conditions = ['module', 'node', 'production'];

// Container phase only: tests that start PostgreSQL (Testcontainers) or need a Kafka broker.
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
