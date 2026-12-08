import { describe, it, expect } from 'vitest';
import { SamplerMachine, slicePart } from '../../../src/audio/transport/sampler-machine';
import { SLICE_COUNTS, SLICE_LABELS, sliceCountAt } from '../../../src/state/patterns';
import { SLICE_MAX } from '../../../src/state/limits';
import { makeMockAudioContext, makeStubBuffer, type MockAudioContext } from '../mock-audio-context';
import { createPerfStub, makeTransportRig } from './rig';

// sampler-step-locks.md — a sampler step's pitch and slice locks, as play() hears them.

const CHOKE_FADE = 0.005;
const CHOKE_STOP = 0.03;
const twoSec = (): AudioBuffer => makeStubBuffer(88200, 44100); // 2.0 s

function build() {
  const ctx: MockAudioContext = makeMockAudioContext();
  const perf = createPerfStub();
  const { clock, patterns, arrangement } = makeTransportRig(perf);
  const samplerBus = (ctx as unknown as AudioContext).createGain();
  const sm = new SamplerMachine(ctx as unknown as AudioContext, clock, patterns, arrangement, perf, samplerBus);
  sm.setBuffer(0, twoSec());
  sm.setEnabled(true);
  return { ctx, clock, patterns, sm };
}
type Rig = ReturnType<typeof build>;

/** Fire step 0 of slot 0 with these cell fields, at t = 0. */
function fire(rig: Rig, cell: Record<string, unknown> = {}): void {
  rig.patterns.setSamplerCell(0, 0, { on: true, velocity: 0.6, ...cell });
  rig.clock.fireTick(0);
}
const sources = (ctx: MockAudioContext) => ctx.createBufferSource.mock.results.map((r) => r.value);
const firstSrc = (ctx: MockAudioContext) => sources(ctx)[0]!;
const hitGain = (ctx: MockAudioContext) => ctx.createGain.mock.results.at(-1)!.value;

describe('slicePart (REQ-a-step-slice-picks-a-part)', () => {
  it('returns the window unchanged while the lock is inert', () => {
    expect(slicePart(0.5, 1.5, 1, 3)).toEqual([0.5, 1.5]); // SLICES off
    expect(slicePart(0.5, 1.5, 4, 0)).toEqual([0.5, 1.5]); // no lock
  });

  it('picks the equal part (slice − 1) of the window', () => {
    expect(slicePart(0, 2, 4, 1)).toEqual([0, 0.5]);
    expect(slicePart(0, 2, 4, 3)).toEqual([1, 1.5]);
  });

  it('wraps a slice past the count rather than clamping it (edge)', () => {
    expect(slicePart(0, 2, 4, 6)).toEqual([0.5, 1]);
    expect(slicePart(0, 2, 4, 8)).toEqual([1.5, 2]);
  });

  it('ends the last part exactly on the window end, whatever the rounding', () => {
    const [, end] = slicePart(0.1, 0.7, 3, 3);
    expect(end).toBe(0.7);
  });
});

describe('the slice counts (REQ-slices-divide-the-window)', () => {
  it('are append-only data with off first and SLICE_MAX last', () => {
    expect(SLICE_COUNTS[0]).toBe(1);
    expect(SLICE_LABELS[0]).toBe('off');
    expect(SLICE_COUNTS.at(-1)).toBe(SLICE_MAX);
    expect(SLICE_LABELS).toHaveLength(SLICE_COUNTS.length);
  });

  it('maps a param value to its count, and anything unknown to off', () => {
    expect(sliceCountAt(5)).toBe(8);
    expect(sliceCountAt(0)).toBe(1);
    expect(sliceCountAt(99)).toBe(1);
    expect(sliceCountAt(Number.NaN)).toBe(1);
  });
});

describe('a step pitch adds to the slot (REQ-a-step-pitch-adds-to-the-slot)', () => {
  it('transposes the slot by the step', () => {
    const rig = build();
    rig.sm.setSlotPitch(0, -5);
    fire(rig, { pitch: 7 });
    expect(firstSrc(rig.ctx).playbackRate.value).toBeCloseTo(2 ** (2 / 12), 9);
  });

  it('writes no rate when the two cancel (edge)', () => {
    const rig = build();
    rig.sm.setSlotPitch(0, -12);
    fire(rig, { pitch: 12 });
    expect(firstSrc(rig.ctx).playbackRate.value).toBe(1);
  });

  it('carries both locks to every ratchet sub-hit', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { pitch: 3, slice: 2, ratchet: 2 });
    const srcs = sources(rig.ctx);
    expect(srcs).toHaveLength(2);
    for (const src of srcs) {
      expect(src.playbackRate.value).toBeCloseTo(2 ** (3 / 12), 9);
      expect(src.start.mock.calls[0]![1]).toBe(0.5); // the second quarter of 2 s
    }
  });
});

describe('a step slice plays its part of the window (REQ-a-step-slice-picks-a-part)', () => {
  it('starts at the part and is silent at its end', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { slice: 3 });
    const src = firstSrc(rig.ctx);
    expect(src.start).toHaveBeenCalledWith(0, 1);
    expect(src.stop).toHaveBeenCalledWith((0.5 - CHOKE_FADE) + CHOKE_STOP);
  });

  // The audio past an inner part's end is the next part's onset: a fade through
  // it sounded that hit on every step, and doubled the onsets of parts in order.
  it('fades an inner part out inside itself, never into the next part (regression)', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { slice: 3 });
    const g = hitGain(rig.ctx).gain;
    expect(g.setValueAtTime).toHaveBeenCalledWith(0.6, 0.5 - CHOKE_FADE);
    const ramps = g.linearRampToValueAtTime.mock.calls as [number, number][];
    expect(ramps.at(-1)![0]).toBe(0);
    expect(ramps.at(-1)![1]).toBeCloseTo(0.5, 12);
  });

  it('divides the window, not the file (REQ-slices-divide-the-window)', () => {
    const rig = build();
    rig.sm.setSlotStart(0, 0.5); // the back half: 1.0 .. 2.0 s
    rig.sm.setSlotSlices(0, 2);
    fire(rig, { slice: 1 });
    const src = firstSrc(rig.ctx);
    expect(src.start).toHaveBeenCalledWith(0, 1);
    expect(src.stop).toHaveBeenCalledWith((0.5 - CHOKE_FADE) + CHOKE_STOP);
  });

  it('wraps a slice past the count (edge)', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { slice: 6 });
    expect(firstSrc(rig.ctx).start).toHaveBeenCalledWith(0, 0.5);
  });

  it('plays the whole window while SLICES is off (edge)', () => {
    const rig = build();
    fire(rig, { slice: 3 });
    const src = firstSrc(rig.ctx);
    expect(src.start.mock.calls[0]).toHaveLength(1); // no offset
    // Only the fade into the buffer's own end (sampler.md REQ-a-slot-ends-at-zero).
    expect(src.stop.mock.calls).toEqual([[(2 - CHOKE_FADE) + CHOKE_STOP]]);
  });

  it('plays a reversed part backwards, in forward coordinates', () => {
    const rig = build();
    rig.sm.setSlotRev(0, true);
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { slice: 1 });
    const src = firstSrc(rig.ctx);
    // The first 0.5 s forwards is the last 0.5 s of the reversed copy, which ends
    // where that copy does, so it fades out before its end.
    expect(src.start).toHaveBeenCalledWith(0, 1.5);
    expect(src.stop).toHaveBeenCalledWith((0.5 - CHOKE_FADE) + CHOKE_STOP);
  });

  it('shortens an ATK longer than the part, so the part still ends at zero (edge)', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 16); // 0.125 s parts
    rig.sm.setSlotAttack(0, 0.3);
    fire(rig, { slice: 5 });
    const src = firstSrc(rig.ctx);
    expect(src.start).toHaveBeenCalledWith(0, 0.5);
    const ramps = hitGain(rig.ctx).gain.linearRampToValueAtTime.mock.calls as [number, number][];
    expect(ramps[0]![1]).toBeCloseTo(0.125 - CHOKE_FADE, 12); // the attack ends where the fade begins
    expect(ramps.at(-1)![0]).toBe(0);
    expect(ramps.at(-1)![1]).toBeCloseTo(0.125, 12);
    expect(src.stop).toHaveBeenCalledWith((0.125 - CHOKE_FADE) + CHOKE_STOP);
  });

  it('fades the last part into the buffer end, not past it (regression guard)', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    fire(rig, { slice: 4 });
    const src = firstSrc(rig.ctx);
    expect(src.start).toHaveBeenCalledWith(0, 1.5);
    const ramps = hitGain(rig.ctx).gain.linearRampToValueAtTime.mock.calls as [number, number][];
    expect(ramps.at(-1)![0]).toBe(0);
    expect(ramps.at(-1)![1]).toBeCloseTo(0.5, 12);
    expect(src.stop).toHaveBeenCalledWith((0.5 - CHOKE_FADE) + CHOKE_STOP);
  });
});

describe('the locks belong to the pattern (REQ-locks-belong-to-the-pattern)', () => {
  it('lets a pad play the whole slot at its own pitch', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 4);
    rig.sm.triggerSlot(0);
    const src = firstSrc(rig.ctx);
    expect(src.start.mock.calls[0]).toHaveLength(1);
    expect(src.playbackRate.value).toBe(1);
  });
});

describe('an unlocked step is the plain path (REQ-a-sampler-step-carries-two-locks, regression)', () => {
  it('writes no rate, passes no offset and schedules no window cut', () => {
    const rig = build();
    rig.sm.setSlotSlices(0, 8); // sliced, but this step names no slice
    fire(rig, { pitch: 0, slice: 0 });
    const src = firstSrc(rig.ctx);
    expect(src.playbackRate.value).toBe(1);
    expect(src.start.mock.calls[0]).toHaveLength(1);
    expect(src.stop.mock.calls).toEqual([[(2 - CHOKE_FADE) + CHOKE_STOP]]);
  });
});
