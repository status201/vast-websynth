import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * **Every e2e spec takes `test` from `e2e/fixtures.ts`, never from
 * `@playwright/test`.** The fixture's `test` fails any test that leaves an
 * uncaught exception in a page it opened; a spec that imports Playwright's own
 * `test` silently opts out of that check, and nothing else would notice.
 *
 * Types may still come from `@playwright/test` (`import type`, or an inline
 * `import('@playwright/test').Page`) — only the runtime `test` matters. The rule
 * is `specs/recipes/write-a-test.md`; this file is what enforces it.
 */

const e2eDir = fileURLToPath(new URL('../e2e/', import.meta.url));

/** A runtime import of `test` from Playwright directly, in any spelling. */
const DIRECT_TEST = /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*['"]@playwright\/test['"]/;

describe('e2e specs use the shared fixture', () => {
  const specs = readdirSync(e2eDir).filter((f) => /\.(spec|build)\.ts$/.test(f));

  it('finds the specs it is meant to check', () => {
    expect(specs.length).toBeGreaterThan(0);
  });

  it('no spec imports test from @playwright/test', () => {
    const offenders = specs.filter((f) => DIRECT_TEST.test(readFileSync(e2eDir + f, 'utf8')));
    expect(offenders, 'import { test, expect } from \'./fixtures\' instead (e2e/fixtures.ts)').toEqual([]);
  });
});
