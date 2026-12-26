import { defineConfig } from 'vite-plus';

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
  fmt: {
    singleQuote: true,
    printWidth: 100,
    sortPackageJson: false,
    ignorePatterns: ['**/*.md'],
  },
  lint: {
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
      'vite-plus/vitest-matcher-types': 'error',
    },
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  staged: {
    '*.{ts,mts,cts,js,mjs,cjs,json,yml,yaml}': 'vp check --fix',
    '*': 'node scripts/check-encoding.mjs',
  },
});
