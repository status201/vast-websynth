/**
 * The v13 upgrade: the master limiter holds true peak, and its ceiling defaults
 * to −1 dBTP (ADR-036). A song saved before v13 stores the old default, a 0 dB
 * ceiling, explicitly (a song saves every param), so the new default would never
 * reach it. This moves exactly that stored 0 to −1
 * (master-limiter.md REQ-an-older-song-moves-to-minus-one-dbtp).
 *
 * Unlike the v11 and v12 rungs this move is not exact: a song that reaches its
 * ceiling is limited about 1 dB harder. Pure, and written small: `song.ts` is in
 * the entry chunk, so this is too.
 */
import type { SongFile } from './song';

/** The song version that made the limiter's ceiling a −1 dBTP true-peak one. */
export const TRUE_PEAK_VERSION = 13;

const CEILING = 'fx.master.limit.ceiling';

/**
 * Rewrite a pre-v13 file's stored 0 dB limiter ceiling to −1. Any other file comes
 * back as the same object at its own version, so the authoring dialect's lowest
 * version still holds; a v13 (or newer) file likewise. Motion on the ceiling keeps
 * its values.
 */
export function upgradeLimiterCeiling(f: SongFile): SongFile {
  if (f.version >= TRUE_PEAK_VERSION || f.params[CEILING] !== 0) return f;
  return { ...f, version: TRUE_PEAK_VERSION, params: { ...f.params, [CEILING]: -1 } };
}
