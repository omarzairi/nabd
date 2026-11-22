/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: 5173, strictPort: true },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'nginx/**/*.test.ts'],
    // Suites that need the running platform (gateway, Keycloak) are deferred to the container phase.
    exclude: ['src/**/*.int.test.{ts,tsx}', 'node_modules/**'],
    css: false,
    restoreMocks: true,
    // jsdom workers are heavy; a small pool keeps the run stable on memory-constrained machines.
    maxWorkers: 2,
  },
});
