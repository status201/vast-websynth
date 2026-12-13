/**
 * The v12 upgrade: `transport.swing` widened from `0..1` to `-1..1` (ADR-035).
 * Its stored params keep their meaning, but a motion value is stored normalized
 * across the param's range, so an older file's swing motion is rescaled here to
 * play the swing it always did (transport.md REQ-older-swing-motion-keeps-its-swing).
 * Pure, and written small: `song.ts` is in the entry chunk, so this is too.
 */
import type { SongFile } from './song';
import { motionTargets } from './channel-strip';

/** The song version that made swing bipolar. */
export const BIPOLAR_SWING_VERSION = 12;

const SWING = 'transport.swing';

/** A `0..1` value on the old range, as the same swing on the bipolar one. Linear, so exact. */
const rescale = (v: number): number => (1 + v) / 2;

/** Whether any of the file's motion drives swing: a track, the song's XY axes, or a bank's override. */
export const drivesSwing = (f: SongFile): boolean => motionTargets(f).has(SWING);

/**
 * Rewrite a pre-v12 file's swing motion onto the bipolar range. A file whose motion
 * never drives swing comes back as the same object and keeps its version, so the
 * authoring dialect's lowest version still holds; a v12 (or newer) file likewise.
 * Off steps are rescaled too: a dead cell keeps its level for when it is turned back
 * on (pattern-model.ts). An XY step's axis drives the bank's override when it names
 * one, else the song's pad.
 */
export function upgradeSwingMotion(f: SongFile): SongFile {
  if (f.version >= BIPOLAR_SWING_VERSION || !drivesSwing(f)) return f;
  const out: SongFile = { ...f, version: BIPOLAR_SWING_VERSION };
  if (f.motionTracks) {
    out.motionTracks = f.motionTracks.map((b) => b.map((t) => (t?.param === SWING
      ? { ...t, steps: t.steps.map((s) => ({ ...s, v: rescale(s.v) })) }
      : t)));
  }
  if (f.motionBanks) {
    out.motionBanks = f.motionBanks.map((b, i) => {
      const a = f.motionAssigns?.[i];
      const x = (a?.x ?? f.xy?.x) === SWING;
      const y = (a?.y ?? f.xy?.y) === SWING;
      return b.map((s) => ({ ...s, x: x ? rescale(s.x) : s.x, y: y ? rescale(s.y) : s.y }));
    });
  }
  return out;
}
