// Check the committed signal-flow posters' layout in headless Chromium:
// no text out of its box, no wire label on a block, a node, a frame or a
// foreign wire (scripts/diagram/signal-flow/audit.mjs has the rules).
//
//   npm run check:diagram          (after `npm run docs:diagram`)
//
// Each poster is measured as shipped and in Arial. e2e/signal-flow-poster.spec.ts
// runs the same audit in CI; this is the quick loop while moving things.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { ARIAL, auditPoster } from './signal-flow/audit.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const browser = await chromium.launch();
let failed = 0;
try {
  for (const name of ['light', 'dark']) {
    const svg = readFileSync(resolve(ROOT, 'docs', `signal-flow-${name}.svg`), 'utf8').replace(/^<\?xml[^>]*>\s*/, '');
    for (const font of [undefined, ARIAL]) {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><body style="margin:0">${svg}</body>`);
      const problems = await page.evaluate(auditPoster, { font });
      await page.close();
      const tag = `signal-flow-${name}.svg${font ? ' in Arial' : ''}`;
      if (problems.length) {
        failed += problems.length;
        console.log(`✗ ${tag}`);
        for (const p of problems) console.log(`    ${p}`);
      } else {
        console.log(`✓ ${tag}`);
      }
    }
  }
} finally {
  await browser.close();
}
if (failed) {
  console.log(`\n${failed} layout problem(s). Move things in scripts/diagram/signal-flow/layout.mjs, then npm run docs:diagram.`);
  process.exit(1);
}
