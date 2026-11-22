import { defineConfig } from 'vitest/config';

// Default run: unit and in-process tests only (no network, no containers).
// `*.int.test.ts` need PostgreSQL/Kafka containers and run in the container phase (`npm run test:int`).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.int.test.ts', 'node_modules/**'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
