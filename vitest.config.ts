import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Serialize test files to avoid concurrent Wasmtime compilation spikes across forked CI workers.
    fileParallelism: false,
    reporters: process.env.CI ? ['verbose'] : ['default'],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    include: ['test/**/*.test.ts'],
  },
});
