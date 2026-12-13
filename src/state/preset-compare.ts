import { roundParams } from './serialize';
import type { Snapshot } from './preset';

/**
 * `sameSnapshot` on its own: `preset.ts` needs it at boot, and importing it from
 * `preset-file.ts` would pull the whole file reader and validator into the entry
 * chunk (paste-import.md REQ-the-drop-reader-loads-on-drop). `preset-file.ts`
 * re-exports it.
 */

/** Rounded-value equality — the same 4-sig-fig boundary `save()` writes at, so
 *  a stored preset and its re-imported file compare equal (presets.md REQ-modified-is-computed-not-tracked). */
export function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  const ra = roundParams(a);
  const rb = roundParams(b);
  const ka = Object.keys(ra);
  if (ka.length !== Object.keys(rb).length) return false;
  return ka.every((k) => ra[k] === rb[k]);
}
