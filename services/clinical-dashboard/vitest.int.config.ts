import { defineConfig } from 'vitest/config';

// Container phase only: tests that start PostgreSQL (Testcontainers) or need a Kafka broker.
export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
