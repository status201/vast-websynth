import { describe, it, expect, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { Song, type SongFile } from '../../src/state/song';
import { USER_SCALES_VERSION, drivesScale, upgradeScaleMotion } from '../../src/state/scale-motion';
import { compactSongForExport } from '../../src/state/serialize';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { fromNorm } from '../../src/utils/taper';
import { PatternStore, MOTION_STEP_DEFAULTS, SEQ_LENGTH, type MotionTrack } from '../../src/state/patterns';
import { AUTHOR_FORMAT } from '../../src/state/song-author';
import { SCALE_LABELS } from '../../src/utils/music';
import { fixtureSong } from '../fixtures/song-fixture';
import { fakeArr } from '../fixtures/fake-arrangement';

/** user-scales.md REQ-older-scale-motion-keeps-its-scale, ADR-042. */

const TYPE = 'scale.type';
const OLD_LAST = 10; // the v13 list's last index: frozen history

const steps = (vs: number[]): MotionTrack['steps'] =>
  Array.from({ length: SEQ_LENGTH }, (_, i) => ({ on: i < vs.length, v: vs[i] ?? 0.5 }));

function v13(extra: Partial<SongFile> = {}): SongFile {
  const xyBank = () => Array.from({ length: SEQ_LENGTH }, (_, i) =>
    (i === 0 ? { on: true, x: 0.5, y: 1 } : { ...MOTION_STEP_DEFAULTS }));
  return {
    ...fixtureSong(),
    version: 13,
    motionBanks: [xyBank(), xyBank(), xyBank(), xyBank()],
    motionAssigns: [null, null, null, null],
    motionChain: { enabled: false, steps: [0] },
    ...extra,
  };
}

const withTrack = (param: string, vs: number[]): Partial<SongFile> =>
  ({ motionTracks: [[{ param, steps: steps(vs) }, null], [null, null], [null, null], [null, null]] });

function scaleDef() {
  const bus = new ParamBus();
  registerDefaults(bus);
  return bus.def(TYPE)!;
}

describe('upgradeScaleMotion (REQ-older-scale-motion-keeps-its-scale)', () => {
  it('selects the same scale at every four-decimal position, live and after a save', () => {
    const def = scaleDef();
    expect(def.max).toBe(OLD_LAST + 4);
    const wrong: number[] = [];
    // Sixteen positions to a track, sixty-four to a bank: whole files, through the real save.
    const all = Array.from({ length: 10001 }, (_, i) => i / 10000);
    for (let at = 0; at < all.length; at += 256) {
      const chunk = all.slice(at, at + 256);
      const tracks = Array.from({ length: 4 }, (_, b) => Array.from({ length: 4 }, (_, t) =>
        ({ param: TYPE, steps: steps(chunk.slice(b * 64 + t * 16, b * 64 + t * 16 + 16)) })));
      const live = upgradeScaleMotion(v13({ motionTracks: tracks }));
      const saved = JSON.parse(JSON.stringify(compactSongForExport(live))) as SongFile;
      chunk.forEach((v, i) => {
        const [b, t, s] = [Math.floor(i / 64), Math.floor(i / 16) % 4, i % 16];
        const want = Math.round(v * OLD_LAST);
        const pick = (f: SongFile): number => Math.round(fromNorm(def, f.motionTracks![b]![t]!.steps[s]!.v));
        if (pick(live) !== want || pick(saved) !== want) wrong.push(v);
      });
    }
    expect(wrong).toEqual([]);
  });

  it("rescales the pad's axis and a bank's override, off steps too, and nothing else", () => {
    const file = v13({
      ...withTrack('fx.delay.mix', [0.5]),
      xy: { x: 'filter.cutoff', y: TYPE },
      motionAssigns: [null, { x: TYPE, y: 'filter.resonance' }, null, null],
    });
    const up = upgradeScaleMotion(file);
    expect(up.version).toBe(USER_SCALES_VERSION);
    expect(up.motionBanks![0]![0]).toEqual({ on: true, x: 0.5, y: 10 / 14 });
    expect(up.motionBanks![1]![0]).toEqual({ on: true, x: 5 / 14, y: 1 });
    expect(up.motionBanks![0]![1]!.y).toBeCloseTo((MOTION_STEP_DEFAULTS.y * 10) / 14, 12);
    expect(up.motionTracks![0]![0]).toBe(file.motionTracks![0]![0]);
    expect(file.motionBanks![0]![0]!.y).toBe(1); // the input is not mutated
  });

  it('is idempotent, and leaves a file without scale motion as the same object', () => {
    const once = upgradeScaleMotion(v13(withTrack(TYPE, [1])));
    expect(upgradeScaleMotion(once)).toBe(once);
    const none = v13(withTrack('fx.delay.mix', [1]));
    expect(drivesScale(none)).toBe(false);
    expect(upgradeScaleMotion(none)).toBe(none);
  });

  it('a lane at 1 reaches UD (REQ-motion-selects-a-user-scale-not-its-notes)', () => {
    expect(SCALE_LABELS[Math.round(fromNorm(scaleDef(), 1))]).toBe('UD');
  });
});

describe('every door rescales scale motion (REQ-older-scale-motion-keeps-its-scale)', () => {
  beforeEach(() => installLocalStorageMock());

  it('Song.parse hands back a v14 file, and a stored scale.type keeps its index', async () => {
    const res = await Song.parse(JSON.stringify(v13({ ...withTrack(TYPE, [1]), params: { [TYPE]: 9 } })));
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.file.version).toBe(14);
    expect(res.file.motionTracks![0]![0]!.steps[0]!.v).toBeCloseTo(10 / 14, 12);
    expect(res.file.params[TYPE]).toBe(9);
  });

  it('Song.apply rescales a file that never passed the validator', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const patterns = new PatternStore();
    Song.apply(v13(withTrack(TYPE, [1])), bus, patterns, fakeArr());
    expect(patterns.snapshot().motionTracks![0]![0]!.steps[0]!.v).toBeCloseTo(10 / 14, 12);
  });
});

describe('the authoring dialect stamps v14 (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits)', () => {
  const parse = async (extra: Record<string, unknown>) => {
    const res = await Song.parse(JSON.stringify({ format: AUTHOR_FORMAT, version: 1, name: 'Scales', ...extra }));
    if (!res.ok) throw new Error(res.errors.join('; '));
    return res.file;
  };

  it('for a chosen, a filled or a named user scale', async () => {
    expect((await parse({ params: { [TYPE]: 11 } })).version).toBe(14);
    expect((await parse({ params: { 'scale.user.c': 397 } })).version).toBe(14);
    const named = await parse({ scaleNames: ['Hirajoshi'] });
    expect(named.version).toBe(14);
    expect(named.scaleNames).toEqual(['Hirajoshi', null, null, null]);
  });

  it('for scale motion, which is then read across the whole list', async () => {
    const f = await parse({ motionTracks: [[{ param: TYPE, steps: [{ step: 0, v: 1 }] }]] });
    expect(f.version).toBe(14);
    expect(f.motionTracks![0]![0]!.steps[0]).toEqual({ on: true, v: 1 });
  });

  it('and not for a built-in scale, or empty names', async () => {
    expect((await parse({ params: { [TYPE]: 9 } })).version).toBe(3);
    const f = await parse({ params: { 'scale.user.a': 0 }, scaleNames: [null] });
    expect(f.version).toBe(3);
    expect(f).not.toHaveProperty('scaleNames');
  });

  it('refuses more names than there are banks, and a name that is not text', async () => {
    const errors = async (scaleNames: unknown): Promise<string> => {
      const res = await Song.parse(JSON.stringify({ format: AUTHOR_FORMAT, version: 1, name: 'x', scaleNames }));
      return res.ok ? '' : res.errors.join('; ');
    };
    expect(await errors([null, null, null, null, 'E'])).toMatch(/scaleNames has 5 entries/);
    expect(await errors([3])).toMatch(/scaleNames\[0\]/);
  });
});
