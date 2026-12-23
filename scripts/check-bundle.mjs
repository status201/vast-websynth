#!/usr/bin/env node
/**
 * The boot-payload gate (runtime-performance.md REQ-boot-cost-matches-the-request):
 * the JavaScript every visitor downloads before the app runs — each script
 * `dist/index.html` names — stays under a ceiling, and is the entry plus one chunk
 * (REQ-the-start-is-one-chunk). Run after `npm run build`.
 *
 * Over the ceiling, something joined the boot path — find what, and defer it
 * behind an `import()` (see the REQ) rather than raising the ceiling. `--why`
 * lists the largest sources (from the sourcemaps), and a failure lists them unasked.
 *
 * It also checks the built CSS names its cascade layers in declared order —
 * see the second half of this file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { layersNamedIn, namesLayersInOrder, readLayerOrder } from './lib/css-layer-order.mjs';
import { bytesBySource } from './lib/bundle-why.mjs';

/** 1 kB = 1000 bytes, as Vite counts. `vite.config.ts` warns at the same size. */
const BOOT_CEILING_BYTES = 540_000;
/** The entry and the boot chunk. */
const BOOT_SCRIPTS = 2;
const ASSETS = 'dist/assets';
/** How many sources `--why` lists. */
const WHY_ROWS = 40;
const why = process.argv.includes('--why');

let names;
let html;
try {
  names = readdirSync(ASSETS);
  html = readFileSync('dist/index.html', 'utf-8');
} catch {
  console.error(`check-bundle: no build in dist/ — run \`npm run build\` first.`);
  process.exit(1);
}

const kb = (n) => `${(n / 1000).toFixed(2)} kB`;
const refs = [...html.matchAll(/(?:href|src)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
const scripts = refs.filter((r) => r.endsWith('.js'));
const sizeOf = (files) => files.reduce((sum, r) => sum + statSync(join('dist', r)).size, 0);
const bytes = sizeOf(scripts);

/** The start's largest sources, from the sourcemaps of its scripts. */
function printWhy() {
  const total = new Map();
  try {
    for (const r of scripts) {
      // A script that only imports the other gets no sourcemap.
      const rows = existsSync(join('dist', `${r}.map`)) ? bytesBySource(join('dist', r)) : [['(unmapped)', sizeOf([r])]];
      for (const [name, n] of rows) total.set(name, (total.get(name) ?? 0) + n);
    }
  } catch (e) {
    console.error(`check-bundle: no sourcemap to attribute the start's scripts (${e.message}).`);
    return;
  }
  console.log(`check-bundle: the start's ${WHY_ROWS} largest sources (bytes, minified):`);
  const rows = [...total].sort((a, b) => b[1] - a[1]);
  for (const [name, n] of rows.slice(0, WHY_ROWS)) console.log(`${String(n).padStart(9)}  ${name}`);
}

if (scripts.length === 0 || scripts.length > BOOT_SCRIPTS) {
  console.error(`check-bundle: dist/index.html loads ${scripts.length} scripts, not the entry and one boot chunk:`);
  for (const r of scripts) console.error(`  ${r}`);
  console.error('See scripts/lib/boot-chunk.mjs (runtime-performance.md REQ-the-start-is-one-chunk).');
  process.exit(1);
}
if (bytes > BOOT_CEILING_BYTES) {
  console.error(`check-bundle: the start loads ${bytes} bytes of JS, over the ${BOOT_CEILING_BYTES}-byte ceiling.`);
  console.error('Something joined the boot path — defer it behind an import() (runtime-performance.md REQ-boot-cost-matches-the-request).');
  printWhy();
  process.exit(1);
}
console.log(`check-bundle: the start loads ${kb(bytes)} of JS (${kb(BOOT_CEILING_BYTES - bytes)} headroom)`
  + ` and ${kb(sizeOf(refs.filter((r) => r.endsWith('.css'))))} of CSS, in ${refs.length} files.`);
if (why) printWhy();

/**
 * The cascade layer order (css-cascade-layers.md REQ-the-layer-order-is-declared-once-and-first).
 * A browser fixes the order from the first stylesheet that names a layer, and
 * the build splits CSS into chunks that load in an order nobody chose. So every
 * CSS chunk must name its layers as an exact PREFIX of the declared order —
 * then whichever chunk loads first, layers are only ever learnt in that order.
 * `css-layer-order.mjs` arranges it; the minifier trims each copy; this checks
 * what actually shipped.
 */
const { names: order } = readLayerOrder();
let layerFailures = 0;
for (const css of names.filter((n) => n.endsWith('.css'))) {
  const text = readFileSync(join(ASSETS, css), 'utf-8');
  if (!namesLayersInOrder(text, order)) {
    console.error(`check-bundle: ${css} names its layers as [${layersNamedIn(text).join(', ')}], not a prefix of [${order.join(', ')}].`);
    layerFailures++;
  }
}
if (layerFailures) process.exit(1);
console.log(`check-bundle: every CSS chunk names its layers in declared order (${order.length} layers).`);
