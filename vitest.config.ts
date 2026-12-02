import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const shared = {
  include: ['test/**/*.test.ts'],
  setupFiles: ['./test/setup/areHeadersEqual.ts'],
};

// The same tests run twice: on Node's web streams, and inside workerd.
export default defineConfig({
  test: {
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
