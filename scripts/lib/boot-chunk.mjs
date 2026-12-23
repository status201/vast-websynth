/**
 * One chunk for everything the start needs: every module `src/main.ts` reaches through
 * static imports (runtime-performance.md REQ-the-start-is-one-chunk).
 *
 * Left to itself, rolldown puts a module that the start shares with lazy code in a chunk
 * of its own, unless a heuristic merges it back; one more lazy panel tipped that over and
 * the start went from 30 files to 65. What a lazy chunk shares with the start is on the
 * page already, so it never needs a file of its own.
 */

/**
 * The modules reachable from `entry` over static imports alone.
 * @param {string} entry
 * @param {(id: string) => readonly string[]} importsOf
 */
export function staticClosure(entry, importsOf) {
  const seen = new Set([entry]);
  for (const id of seen) for (const next of importsOf(id)) seen.add(next); // a Set iterates what is added
  return seen;
}

/** A `codeSplitting` group for the start's modules; `entry` is a module id (forward slashes). */
export function bootChunkGroup(entry) {
  /** @type {Set<string> | null} */
  let boot = null;
  return {
    debugName: 'boot',
    /** @param {string} id */
    name(id, ctx) {
      if (!boot) {
        if (!ctx.getModuleInfo(entry)) throw new Error(`boot-chunk: ${entry} is not in the build`);
        boot = staticClosure(entry, (m) => ctx.getModuleInfo(m)?.importedIds ?? []);
      }
      return boot.has(id) ? 'boot' : null;
    },
  };
}
