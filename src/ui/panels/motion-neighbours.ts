import type { MotionNeighbours, MotionTrackNeighbours } from '../../audio/transport/motion-curve';
import { REST, type MotionStep, type MotionTrackStep } from '../../state/patterns';
import { motionAxesFor } from '../../state/xy-effective';
import type { XyPadStore } from '../../state/xy-pad';
import type { StudioApi } from '../studio-api';

/**
 * The banks the edit bank's bar sits between in the chain — what its bar-line
 * segments ramp to and from (REQ-cross-bank-carry). A disabled lane (or a bank the chain never
 * plays) loops on itself; a REST neighbour, or one driving other params, carries
 * nothing, matching MotionMachine's own gate.
 */
export function chainNeighbours(engine: StudioApi, xy: XyPadStore): MotionNeighbours {
  const { patterns } = engine;
  const edit = patterns.motionEditBank;
  const lane = engine.arrangement.motion;
  const slot = lane.enabled ? lane.steps.indexOf(edit) : -1;
  if (slot < 0) return { prev: patterns.motion, next: patterns.motion };
  const axes = motionAxesFor(patterns, edit, xy.get());
  const at = (i: number): readonly MotionStep[] | null => {
    const n = lane.steps.length;
    const b = lane.steps[((i % n) + n) % n]!;
    if (b === REST) return null;
    const nb = motionAxesFor(patterns, b, xy.get());
    if (nb.x !== axes.x || nb.y !== axes.y) return null;
    return patterns.motionBanks[b]!;
  };
  return { prev: at(slot - 1), next: at(slot + 1) };
}

/**
 * The neighbouring bars' same-index track, for an extra track's bar-line carry
 * (REQ-tracks-share-the-lanes-curve-semantics) — mirroring `chainNeighbours` for the axes. A neighbour driving a
 * different param carries nothing, matching MotionMachine's own gate.
 */
export function trackNeighbours(
  engine: StudioApi, track: number, param: string | undefined,
): MotionTrackNeighbours {
  const { patterns } = engine;
  const self = patterns.motionTrack(track)?.steps ?? [];
  if (!param) return { prev: self, next: self };
  const edit = patterns.motionEditBank;
  const lane = engine.arrangement.motion;
  const slot = lane.enabled ? lane.steps.indexOf(edit) : -1;
  if (slot < 0) return { prev: self, next: self };
  const at = (i: number): readonly MotionTrackStep[] | null => {
    const n = lane.steps.length;
    const b = lane.steps[((i % n) + n) % n]!;
    if (b === REST) return null;
    const nb = patterns.motionTracks(b)[track];
    return nb && nb.param === param ? nb.steps : null;
  };
  return { prev: at(slot - 1), next: at(slot + 1) };
}
