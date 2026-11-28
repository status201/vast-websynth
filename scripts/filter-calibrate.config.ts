import { defineConfig } from 'vitest/config';

/**
 * Isolated runner for the filter level-calibration harness
 * (`npm run calibrate:filters`, filter-models.md REQ-new-models-match-growl).
 * Kept out of the main suite: it prints a table rather than asserting — the
 * pinning test is tests/audio/filter-level-match.test.ts. vitest only because it
 * is the Vite-aware TS runner, the same arrangement as `gen-params.config.ts`.
 */
export default defineConfig({
  test: {
    include: ['scripts/filter-calibrate.ts'],
    environment: 'node',
    fsModuleCache: false, // see vite.config.ts: a cached glob misses new files
  },
});
