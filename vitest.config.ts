import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Tests never reach a network and never see a deployed environment.
    env: { RI_ENVIRONMENT: 'test' },
  },
});
