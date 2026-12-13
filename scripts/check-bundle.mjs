#!/usr/bin/env node
/**
 * The boot-payload gate (runtime-performance.md REQ-boot-cost-matches-the-request):
 * the entry chunk `dist/assets/index-*.js` stays under Vite's 500 kB warning
 * threshold. The warning alone is only seen by whoever reads the build output;
 * this turns it into a failing check. Run after `npm run build`.
 *
 * A failure means something joined the boot path — find what, and defer it
 * behind an `import()` (see the REQ) rather than raising the ceiling. `--why`
 * lists the entry's largest sources (from its sourcemap), and a failure lists them
 * unasked. Every run also prints the **boot set** — the entry plus every chunk and
 * stylesheet `dist/index.html` loads with it — since a split is judged by that
 * (REQ-a-deferred-surface-keeps-its-edges), not by the entry alone.
 *
 * It also checks the built CSS names its cascade layers in declared order —
 * see the second half of this file.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { layersNamedIn, namesLayersInOrder, readLayerOrder } from './lib/css-layer-order.mjs';
import { bytesBySource } from './lib/bundle-why.mjs';

/** Vite's `chunkSizeWarningLimit` default, in its own unit (1 kB = 1000 bytes). */
const ENTRY_CEILING_BYTES = 500_000;
const ASSETS = 'dist/assets';
/** How many sources `--why` lists. */
const WHY_ROWS = 40;
const why = process.argv.includes('--why');

let names;
try {
  names = readdirSync(ASSETS);
} catch {
  console.error(`check-bundle: no ${ASSETS}/ — run \`npm run build\` first.`);
  process.exit(1);
}

const entries = names.filter((n) => /^index-[\w-]+\.js$/.test(n));
if (entries.length !== 1) {
  console.error(`check-bundle: expected one entry chunk index-*.js in ${ASSETS}/, found ${entries.length}`
    + (entries.length ? ` (${entries.join(', ')}) — stale files from an earlier build?` : '.'));
  process.exit(1);
}

const entry = entries[0];
const bytes = statSync(join(ASSETS, entry)).size;
const kb = (n) => `${(n / 1000).toFixed(2)} kB`;

/** The entry's largest sources, from its sourcemap. */
function printWhy() {
  let rows;
  try {
    rows = bytesBySource(join(ASSETS, entry));
  } catch (e) {
    console.error(`check-bundle: no sourcemap to attribute ${entry} (${e.message}).`);
    return;
  }
  console.log(`check-bundle: the entry's ${WHY_ROWS} largest sources (bytes, minified):`);
  for (const [name, n] of rows.slice(0, WHY_ROWS)) console.log(`${String(n).padStart(9)}  ${name}`);
}

if (bytes > ENTRY_CEILING_BYTES) {
  console.error(`check-bundle: entry chunk ${entry} is ${bytes} bytes, over the ${ENTRY_CEILING_BYTES}-byte ceiling.`);
  console.error('Something joined the boot path — defer it behind an import() (runtime-performance.md REQ-boot-cost-matches-the-request).');
  printWhy();
  process.exit(1);
}
console.log(`check-bundle: entry chunk ${entry} is ${kb(bytes)} (${kb(ENTRY_CEILING_BYTES - bytes)} headroom).`);

// The boot set: what index.html makes every visitor download before the app runs.
try {
  const html = readFileSync('dist/index.html', 'utf-8');
  const refs = [...html.matchAll(/(?:href|src)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  let js = 0;
  let css = 0;
  for (const r of refs) {
    const n = statSync(join('dist', r)).size;
    if (r.endsWith('.js')) js += n;
    else css += n;
  }
  console.log(`check-bundle: boot set is ${refs.length} files — ${kb(js)} JS, ${kb(css)} CSS.`);
} catch (e) {
  console.error(`check-bundle: could not read the boot set from dist/index.html (${e.message}).`);
}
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
