import type { Snapshot } from './preset';
import { cleanName } from './names';
import { MAX_NAME_CHARS } from './limits';
import { sameSnapshot } from './snapshot';

/**
 * What importing a file of named sounds or drum kits would do
 * (presets.md REQ-preset-import-is-a-two-step-wizard). A function of its arguments
 * alone, so the wizard's counts are unit-testable without a Storage mock and the
 * modal is left with nothing but rendering.
 */

export type ImportPolicy = 'rename' | 'overwrite' | 'skip';
export type ImportStatus = 'new' | 'identical' | 'conflict';

export interface ImportWrite {
  /** Name in the file. */
  source: string;
  /** Name it will be stored under (differs from `source` only when renamed). */
  target: string;
  status: ImportStatus;
}

export interface ImportPlan {
  /** Every incoming entry, in file order — the review list (REQ-preset-import-is-a-two-step-wizard). */
  rows: ImportWrite[];
  /** The subset confirm will actually write. */
  writes: ImportWrite[];
  counts: { new: number; identical: number; conflict: number; writes: number };
}

/**
 * First free `name 2`, `name 3`, … avoiding stored, incoming and already-planned
 * names. The base gives up room for the suffix so the candidate stays inside
 * the name cap (untrusted-input.md REQ-names-are-capped) — otherwise the store
 * would shorten `<50 chars> 2` straight back onto the preset it was renaming
 * away from, and the rename policy would overwrite what it exists to keep.
 */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`;
    const candidate = cleanName(base, MAX_NAME_CHARS - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Decide what an import would do, without doing any of it (REQ-preset-import-is-a-two-step-wizard). `existing`
 * is the current store contents; a name absent from it is `new`, a name present
 * with the same rounded values is `identical` (a no-op under every policy —
 * re-importing your own export must not spawn "lead 2"), anything else is a
 * `conflict` resolved by `policy`. `unreadable` names exist but have no sound
 * to compare (a factory name before its bank loads, a corrupt slot): they are
 * always a `conflict`, never `new`, so an import cannot silently write over them.
 */
export function planImport(
  incoming: Record<string, Snapshot>,
  existing: Record<string, Snapshot>,
  policy: ImportPolicy,
  unreadable: readonly string[] = [],
): ImportPlan {
  // The incoming names too, or a rename could land on a name a later row brings.
  const taken = new Set([...Object.keys(existing), ...unreadable, ...Object.keys(incoming)]);
  const blind = new Set(unreadable);
  const rows: ImportWrite[] = [];

  for (const [source, snap] of Object.entries(incoming)) {
    const current = Object.hasOwn(existing, source) ? existing[source] : undefined;
    if (current === undefined && !blind.has(source)) {
      rows.push({ source, target: source, status: 'new' });
      continue;
    }
    if (current !== undefined && sameSnapshot(current, snap)) {
      rows.push({ source, target: source, status: 'identical' });
      continue;
    }
    const target = policy === 'rename' ? freeName(source, taken) : source;
    if (policy === 'rename') taken.add(target);
    rows.push({ source, target, status: 'conflict' });
  }

  const writes = rows.filter((r) =>
    r.status === 'new' || (r.status === 'conflict' && policy !== 'skip'));

  return {
    rows,
    writes,
    counts: {
      new: rows.filter((r) => r.status === 'new').length,
      identical: rows.filter((r) => r.status === 'identical').length,
      conflict: rows.filter((r) => r.status === 'conflict').length,
      writes: writes.length,
    },
  };
}
