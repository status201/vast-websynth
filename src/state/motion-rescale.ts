/**
 * Rewriting the motion values of one param in a song file, for a format rung whose
 * param changed the range those values are normalized across (ADR-035, ADR-042).
 * Pure, and written small: `song.ts` is in the entry chunk, so this is too.
 */
import type { SongFile } from './song';

/**
 * `f`'s motion with every value that drives `id` passed through `fn`. Off steps
 * included: a dead cell keeps its level for when it is turned back on
 * (pattern-model.ts). An XY step's axis drives the bank's override when it names
 * one, else the song's pad.
 */
export function rescaleMotion(
  f: SongFile, id: string, fn: (v: number) => number,
): Pick<SongFile, 'motionTracks' | 'motionBanks'> {
  const out: Pick<SongFile, 'motionTracks' | 'motionBanks'> = {};
  if (f.motionTracks) {
    out.motionTracks = f.motionTracks.map((b) => b.map((t) => (t?.param === id
      ? { ...t, steps: t.steps.map((s) => ({ ...s, v: fn(s.v) })) }
      : t)));
  }
  if (f.motionBanks) {
    out.motionBanks = f.motionBanks.map((b, i) => {
      const a = f.motionAssigns?.[i];
      const x = (a?.x ?? f.xy?.x) === id;
      const y = (a?.y ?? f.xy?.y) === id;
      return b.map((s) => ({ ...s, x: x ? fn(s.x) : s.x, y: y ? fn(s.y) : s.y }));
    });
  }
  return out;
}
