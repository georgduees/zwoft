import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // whole simulated races (bots, referee) take a few seconds on a busy machine
    testTimeout: 30_000,
  },
});
