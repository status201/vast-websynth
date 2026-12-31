/**
 * `unresolvedTargets` on its own, so the Song panel's apply path can warn about
 * dead automation lanes without pulling the whole song validator into the entry
 * chunk (song-file.md REQ-the-validator-loads-on-first-read). `song-validate.ts`
 * re-exports it.
 */
import type { SongFile } from './song';
import { paramIds } from './params';
import { MOTION_XY_LANE, motionTargetAllowed, motionTrackLane } from './motion-lanes';

/**
 * Every automation target in a song that does not name a live parameter
 * (untrusted-input.md REQ-an-unresolvable-target-warns).
 *
 * `xy`, `motionAssigns` and `motionTracks[].param` are **pointers, not values**.
 * `MotionMachine.write` does `const def = this.bus.def(id); if (!def) return;`,
 * so an id this build does not register is a silent no-op and the lane it drives
 * is dead — one typo (`filter.cuttoff`) used to cost a whole automation lane with
 * no feedback at author time, at import, or anywhere in the UI.
 *
 * Advisory, never a refusal: rejecting would orphan a song authored on a newer
 * build against a parameter added after this one shipped, which is exactly the
 * failure [ADR-007] exists to prevent.
 *
 * Exported because both the validator (below) and the UI's apply path need the
 * same answer, and a second traversal would be a second thing to keep in step.
 * Shape is *not* checked here — a non-string id is the validator's error to
 * report, and reporting it twice in two registers would be noise.
 */
export function unresolvedTargets(file: Pick<SongFile, 'xy' | 'motionAssigns' | 'motionTracks'>): string[] {
  const known = paramIds();
  const out: string[] = [];
  /** `lane` is the motion lane the target drives: a known id that lane may not
   *  target is as dead as an unknown one (motion-lane-mute.md REQ-a-lane-cannot-target-the-machine-or-itself). */
  const check = (path: string, id: unknown, lane: number): void => {
    if (typeof id !== 'string' || id.length === 0) return;
    if (!known.has(id)) out.push(`${path}: unknown parameter "${id}" — that lane will not move`);
    else if (!motionTargetAllowed(lane, id)) {
      out.push(`${path}: "${id}" is off limits to this lane (motion.on, motion.mute, its own mute, a drawn wave's points and a user scale's notes are) — it will not move`);
    }
  };

  if (file.xy) {
    check('xy.x', file.xy.x, MOTION_XY_LANE);
    check('xy.y', file.xy.y, MOTION_XY_LANE);
  }
  file.motionAssigns?.forEach((a, i) => {
    if (!a) return;
    check(`motionAssigns[${i}].x`, a.x, MOTION_XY_LANE);
    check(`motionAssigns[${i}].y`, a.y, MOTION_XY_LANE);
  });
  file.motionTracks?.forEach((bank, b) => {
    bank?.forEach((t, i) => {
      if (t) check(`motionTracks[${b}][${i}].param`, t.param, motionTrackLane(i));
    });
  });
  return out;
}
