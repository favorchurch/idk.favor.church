import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Each suite starts its own in-process Postgres (PGlite); under parallel load that can take
    // longer than the 10-second default.
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // Tests never reach a network and never see a deployed environment.
    env: { RI_ENVIRONMENT: 'test' },
  },
});
