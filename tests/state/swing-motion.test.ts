import { describe, it, expect, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { Song, type SongFile } from '../../src/state/song';
import { upgradeSwingMotion, BIPOLAR_SWING_VERSION } from '../../src/state/swing-motion';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, MOTION_STEP_DEFAULTS, SEQ_LENGTH, type MotionTrack } from '../../src/state/patterns';
import { AUTHOR_FORMAT } from '../../src/state/song-author';
import { fixtureSong } from '../fixtures/song-fixture';
import { fakeArr } from '../fixtures/fake-arrangement';

const SWING = 'transport.swing';

/** A v11 file: four motion banks of XY steps (the validator's floor), and tracks as given. */
function v11(extra: Partial<SongFile> = {}): SongFile {
  const xyBank = () => Array.from({ length: SEQ_LENGTH }, (_, i) =>
    (i === 0 ? { on: true, x: 0.2, y: 0.6 } : i === 1 ? { on: false, x: 0.9, y: 0.9 } : { ...MOTION_STEP_DEFAULTS }));
  return {
    ...fixtureSong(),
    version: 11,
    motionBanks: [xyBank(), xyBank(), xyBank(), xyBank()],
    motionAssigns: [{ x: SWING }, null, null, null],
    motionChain: { enabled: false, steps: [0] },
    ...extra,
  };
}

/** A full lane: on at 0.5 and 0, off at 0.9, the rest off at the default. */
const steps = () => Array.from({ length: SEQ_LENGTH }, (_, i) =>
  (i === 0 ? { on: true, v: 0.5 } : i === 1 ? { on: false, v: 0.9 } : i === 2 ? { on: true, v: 0 } : { on: false, v: 0.5 }));

/** Four motion-track banks, bank 0 holding the given tracks and the rest empty. */
const tracks = (...bank0: (MotionTrack | null)[]): (MotionTrack | null)[][] =>
  [bank0, [null, null], [null, null], [null, null]];

describe('upgradeSwingMotion (transport.md REQ-older-swing-motion-keeps-its-swing)', () => {
  it('rescales swing motion onto the bipolar range, off steps too, and nothing else', () => {
    const file = v11({
      motionTracks: tracks({ param: SWING, steps: steps() }, { param: 'fx.delay.mix', steps: steps() }),
    });
    const up = upgradeSwingMotion(file);
    expect(up.version).toBe(BIPOLAR_SWING_VERSION);
    // A track on swing: 0.5 (50 %) -> 0.75 (+50 %), 0 -> 0.5 (straight). An off step
    // keeps its level for when it is turned back on, so it is rescaled as well.
    expect(up.motionTracks![0]![0]!.steps.slice(0, 4)).toEqual(
      [{ on: true, v: 0.75 }, { on: false, v: 0.95 }, { on: true, v: 0.5 }, { on: false, v: 0.75 }]);
    // A track on another param is the same object.
    expect(up.motionTracks![0]![1]).toBe(file.motionTracks![0]![1]);
    // Bank 0's override drives swing on x: x rescaled (the off step's too), y untouched.
    expect(up.motionBanks![0]![0]).toEqual({ on: true, x: 0.6, y: 0.6 });
    expect(up.motionBanks![0]![1]).toEqual({ on: false, x: 0.95, y: 0.9 });
    // Bank 1 inherits the song's pad (osc1.octave x osc2.octave): untouched.
    expect(up.motionBanks![1]).toEqual(file.motionBanks![1]);
    // The input is not mutated.
    expect(file.motionTracks![0]![0]!.steps[0]!.v).toBe(0.5);
    expect(file.motionBanks![0]![0]!.x).toBe(0.2);
  });

  it("rescales a bank that inherits the song's XY axis when that drives swing", () => {
    const file = v11({ xy: { x: 'filter.cutoff', y: SWING }, motionAssigns: [null, { y: 'filter.resonance' }, null, null] });
    const up = upgradeSwingMotion(file);
    expect(up.motionBanks![0]![0]).toEqual({ on: true, x: 0.2, y: 0.8 });
    // Bank 1 overrides y away from swing.
    expect(up.motionBanks![1]).toEqual(file.motionBanks![1]);
  });

  it('is idempotent, and leaves a file with no swing motion as it was', () => {
    const once = upgradeSwingMotion(v11({ motionTracks: tracks({ param: SWING, steps: steps() }, null) }));
    expect(upgradeSwingMotion(once)).toBe(once);
    const none = v11({ motionAssigns: [null, null, null, null] });
    expect(upgradeSwingMotion(none)).toBe(none);
    expect(none.version).toBe(11);
  });
});

describe('every door rescales swing motion (transport.md REQ-older-swing-motion-keeps-its-swing)', () => {
  beforeEach(() => installLocalStorageMock());

  const file = () => v11({ motionTracks: tracks({ param: SWING, steps: steps() }, null) });

  it('Song.parse and Song.fromJSON hand back a v12 file', async () => {
    const res = await Song.parse(JSON.stringify(file()));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(12);
    expect(res.file.motionTracks![0]![0]!.steps[0]!.v).toBe(0.75);
    expect((await Song.fromJSON(JSON.stringify(file())))?.motionTracks![0]![0]!.steps[0]!.v).toBe(0.75);
  });

  it('Song.apply rescales a file that never passed the validator (the built-in demos)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const patterns = new PatternStore();
    Song.apply(file(), bus, patterns, fakeArr());
    const snap = patterns.snapshot();
    expect(snap.motionTracks![0]![0]!.steps[0]!.v).toBe(0.75);
    expect(snap.motionBanks![0]![0]!.x).toBe(0.6);
  });

  it('a negative swing param loads as it is, at any version', async () => {
    const res = await Song.parse(JSON.stringify({ ...fixtureSong(), version: 11, params: { [SWING]: -0.4 } }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.params[SWING]).toBe(-0.4);
  });
});

describe('the authoring dialect stamps v12 for bipolar swing (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits)', () => {
  const author = (extra: Record<string, unknown>) => JSON.stringify({ format: AUTHOR_FORMAT, version: 1, name: 'Swing', ...extra });

  it('a negative swing, or swing motion, is v12 and is not rescaled', async () => {
    const neg = await Song.parse(author({ params: { [SWING]: -0.3 } }));
    expect(neg.ok && neg.file.version).toBe(12);
    const moved = await Song.parse(author({
      motionTracks: [[{ param: SWING, steps: [{ step: 0, v: 0.25 }] }]],
    }));
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.file.version).toBe(12);
    expect(moved.file.motionTracks![0]![0]!.steps[0]).toEqual({ on: true, v: 0.25 });
  });

  it('a song naming only a lane MASTER is still moved onto the channel strip under negative swing (regression)', async () => {
    // The v12 stamp used to skip upgradeChannelStrips, so the same drum.master
    // meant a different mix depending on the sign of the swing.
    const neg = await Song.parse(author({ params: { 'drum.master': 0.5, [SWING]: -0.3 } }));
    const pos = await Song.parse(author({ params: { 'drum.master': 0.5, [SWING]: 0.3 } }));
    expect(neg.ok && pos.ok).toBe(true);
    if (!neg.ok || !pos.ok) return;
    expect(neg.file.version).toBe(12);
    expect(pos.file.params['drum.level']).toBeDefined();
    expect(neg.file.params['drum.level']).toBe(pos.file.params['drum.level']);
    expect(neg.file.params['drum.master']).toBe(pos.file.params['drum.master']);
  });

  it('a positive swing alone keeps the lowest version', async () => {
    const res = await Song.parse(author({ params: { [SWING]: 0.3 } }));
    expect(res.ok && res.file.version).toBe(3);
  });
});
