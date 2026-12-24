import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Serialize test files so concurrent forked workers do not race writing the shared
    // Wasmtime Cranelift AOT cache on cold CI runners (notably linux-arm64).
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 30_000,
    include: ['test/**/*.test.ts'],
  },
});
