import { compactParams } from './serialize';
import { RESERVED_KEYS } from './limits';
import type { Snapshot } from './preset';

/**
 * What the presets' and the drum kits' stores both ask of a stored set of param
 * values. Its own module because both are on the boot path, and importing it from
 * `preset-file.ts` would pull the whole file reader and validator into the entry
 * chunk (paste-import.md REQ-the-drop-reader-loads-on-drop). `preset-file.ts`
 * re-exports `sameSnapshot`.
 */

/** Equality of what `save()` would write (4 sig-figs, no empty drawing), so
 *  a stored preset and its re-imported file compare equal (presets.md REQ-modified-is-computed-not-tracked). */
export function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  const ra = compactParams(a);
  const rb = compactParams(b);
  const ka = Object.keys(ra);
  if (ka.length !== Object.keys(rb).length) return false;
  return ka.every((k) => ra[k] === rb[k]);
}

/**
 * A stored slot as param values, whatever it holds: `null` when it is not a map at
 * all. Validated, not cast (untrusted-input.md
 * REQ-deserialized-state-is-validated-never-cast): a value that is no finite number
 * is dropped, so a partly readable slot still loads.
 */
export function readSnapshot(raw: string | null): Snapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const snap: Snapshot = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (RESERVED_KEYS.includes(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) snap[k] = v;
  }
  return snap;
}
