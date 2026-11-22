import { defineConfig } from 'vitest/config';

// graphql-js 17 publishes a separate "development" build. Vite would pick it for the test files while Node loads
// the production build for graphql-yoga (node_modules), giving two GraphQLError classes in one process (dual
// package hazard). Resolving without the "development" condition keeps a single graphql instance, as in production.
const conditions = ['module', 'node', 'production'];

// Default run: unit and in-process tests only (no network, no containers).
// `*.int.test.ts` need PostgreSQL/Kafka containers and run in the container phase (`npm run test:int`).
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.int.test.ts', 'node_modules/**'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
