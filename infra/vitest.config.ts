import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'functions/**/*.test.ts'],
    // Synthesizing a stack (and running cdk-nag on it) takes a few seconds.
    testTimeout: 60_000,
  },
});
