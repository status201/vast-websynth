import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { ARIAL, auditPoster } from '../scripts/diagram/signal-flow/audit.mjs';

/**
 * signal-flow-map.md REQ-the-poster-text-fits-and-labels-sit-clear: the committed
 * posters, measured in a real browser — every block's text inside its box, every
 * wire label clear of blocks, nodes, frames and foreign wires. Each is measured
 * as shipped and in Arial, the metrics most viewers without Segoe UI get (CI's
 * Linux among them). No app needed: the poster is inlined into a blank page.
 *
 * Failing? `npm run check:diagram` prints the same list; move things in
 * scripts/diagram/signal-flow/layout.mjs and rerun `npm run docs:diagram`.
 */
for (const name of ['light', 'dark']) {
  for (const font of [undefined, ARIAL]) {
    test(`signal-flow-${name}.svg${font ? ' in Arial' : ''}: text fits, labels sit clear`, async ({ page }) => {
      const svg = readFileSync(`docs/signal-flow-${name}.svg`, 'utf8').replace(/^<\?xml[^>]*>\s*/, '');
      await page.setContent(`<!doctype html><body style="margin:0">${svg}</body>`);
      expect(await page.evaluate(auditPoster, { font })).toEqual([]);
    });
  }
}
