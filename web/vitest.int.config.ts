import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vitest/config';

// Integration suites (`*.int.test.ts`): run against the live platform in the container phase — `npm run test:int`.
// Node environment on purpose: no CORS, no jsdom, the same API clients as the browser.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.int.test.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
