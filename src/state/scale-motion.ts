/**
 * The v14 upgrade: the scale list grew from 11 entries to 15 (ADR-042). A stored
 * `scale.type` keeps its meaning, but a motion value is a position along the list,
 * so an older file's scale motion is rescaled here to select the scales it always
 * did (user-scales.md REQ-older-scale-motion-keeps-its-scale). Pure, and written
 * small: `song.ts` is in the entry chunk, so this is too.
 */
import type { SongFile } from './song';
import { motionTargets } from './channel-strip';
import { rescaleMotion } from './motion-rescale';

/** The song version that added the user scales. */
export const USER_SCALES_VERSION = 14;

const TYPE = 'scale.type';

// Frozen history, not tunables: the last index before v14, and v14's.
const OLD_LAST = 10;
const NEW_LAST = 14;

/**
 * A position on the old list, as the same scale on the new one. Linear, except that a
 * value halfway between two entries goes onto the one it selected: left halfway, the
 * four figures a save keeps could tip it to the other.
 */
function rescale(v: number): number {
  const at = v * OLD_LAST;
  const halfway = Math.abs(at - Math.floor(at) - 0.5) < 1e-9;
  return (halfway ? Math.round(at) : at) / NEW_LAST;
}

/** Whether any of the file's motion drives the scale. */
export const drivesScale = (f: SongFile): boolean => motionTargets(f).has(TYPE);

/**
 * Rewrite a pre-v14 file's scale motion onto the longer list. A file whose motion
 * never drives the scale comes back as the same object at its own version, so the
 * authoring dialect's lowest version still holds; a v14 (or newer) file likewise.
 */
export function upgradeScaleMotion(f: SongFile): SongFile {
  if (f.version >= USER_SCALES_VERSION || !drivesScale(f)) return f;
  return { ...f, version: USER_SCALES_VERSION, ...rescaleMotion(f, TYPE, rescale) };
}
