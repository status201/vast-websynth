/**
 * Where a chunk's bytes come from: each source module's share of a built chunk,
 * read from its sourcemap (runtime-performance.md REQ-boot-cost-matches-the-request).
 * `check-bundle.mjs --why` prints it, and prints it unasked when the start is over
 * its ceiling, so an overrun names its culprits instead of needing a hunt.
 *
 * Dependency-free: a base64 VLQ decoder over the `mappings` string. Each mapped
 * segment's bytes run to the next segment on the same line; a segment with no
 * source (the rolldown runtime, a CSS module's class map, the export list) is
 * counted as `(unmapped)`.
 */
import { readFileSync } from 'node:fs';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DIGIT = new Map([...B64].map((c, i) => [c, i]));

/** One mappings segment → its numeric fields (relative, as the format stores them). */
function decodeSegment(seg) {
  const out = [];
  let value = 0;
  let shift = 0;
  for (const ch of seg) {
    const d = DIGIT.get(ch);
    value += (d & 31) << shift;
    if (d & 32) {
      shift += 5;
    } else {
      out.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return out;
}

/**
 * Bytes per source of the chunk at `jsPath` (its map is `jsPath + '.map'`),
 * largest first. Source paths are shortened to start at `src/` where they can.
 */
export function bytesBySource(jsPath) {
  const code = readFileSync(jsPath, 'utf8');
  const map = JSON.parse(readFileSync(`${jsPath}.map`, 'utf8'));
  const lines = code.split('\n');
  const rows = map.mappings.split(';');
  const totals = new Map();
  let source = 0;
  for (let li = 0; li < rows.length; li++) {
    const line = lines[li] ?? '';
    const segs = [];
    let col = 0;
    for (const s of rows[li].split(',')) {
      if (!s) continue;
      const d = decodeSegment(s);
      col += d[0];
      if (d.length > 1) {
        source += d[1];
        segs.push([col, source]);
      } else {
        segs.push([col, -1]);
      }
    }
    for (let i = 0; i < segs.length; i++) {
      const [start, src] = segs[i];
      const end = i + 1 < segs.length ? segs[i + 1][0] : line.length;
      const name = src < 0 ? '(unmapped)' : shorten(map.sources[src]);
      totals.set(name, (totals.get(name) ?? 0) + Buffer.byteLength(line.slice(start, end)));
    }
  }
  return [...totals].sort((a, b) => b[1] - a[1]);
}

function shorten(path) {
  const i = path.lastIndexOf('/src/');
  return i >= 0 ? path.slice(i + 1) : path.replace(/^(\.\.\/)+/, '');
}
