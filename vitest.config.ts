import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const shared = {
  include: ['test/**/*.test.ts'],
  setupFiles: ['./test/setup/areHeadersEqual.ts'],
};

// The same tests run twice: on Node's web streams, and inside workerd.
export default defineConfig({
  test: {
    // Coverage is measured on the node project. A few branches run only in workerd.
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      reporter: ['text', 'html'],
      thresholds: { lines: 100, statements: 100, functions: 100, branches: 99 },
    },
    projects: [
      {
        test: { ...shared, name: 'node', environment: 'node' },
      },
      {
        plugins: [
          cloudflareTest({
            miniflare: {
              compatibilityDate: '2026-08-01',
              compatibilityFlags: ['nodejs_compat'],
            },
          }),
        ],
        test: { ...shared, name: 'workerd' },
      },
    ],
  },
});
