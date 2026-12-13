import { describe, it, expect, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { Song, type SongFile } from '../../src/state/song';
import { upgradeLimiterCeiling, TRUE_PEAK_VERSION } from '../../src/state/limiter-ceiling';
import { SONG_VERSION } from '../../src/state/song-version';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, MOTION_STEP_DEFAULTS, SEQ_LENGTH, type MotionTrack } from '../../src/state/patterns';
import { AUTHOR_FORMAT } from '../../src/state/song-author';
import { fixtureSong } from '../fixtures/song-fixture';
import { fakeArr } from '../fixtures/fake-arrangement';

const CEILING = 'fx.master.limit.ceiling';
const SWING = 'transport.swing';

/** A v12 file with the given params on top of the fixture's. */
function v12(params: Record<string, number> = {}, extra: Partial<SongFile> = {}): SongFile {
  const base = fixtureSong();
  return { ...base, version: 12, params: { ...base.params, ...params }, ...extra };
}

describe('upgradeLimiterCeiling (master-limiter.md REQ-an-older-song-moves-to-minus-one-dbtp)', () => {
  it('moves a stored 0 dB ceiling to -1 at v13, and nothing else', () => {
    const file = v12({ [CEILING]: 0, 'fx.master.limit.drive': 3 });
    const up = upgradeLimiterCeiling(file);
    expect(TRUE_PEAK_VERSION).toBe(13);
    expect(up.version).toBe(TRUE_PEAK_VERSION);
    expect(up.params[CEILING]).toBe(-1);
    expect(up.params['fx.master.limit.drive']).toBe(3);
    // Every other param and section is what it was.
    expect({ ...up.params, [CEILING]: 0 }).toEqual(file.params);
    expect(up.seqBanks).toBe(file.seqBanks);
    // The input is not mutated.
    expect(file.params[CEILING]).toBe(0);
    expect(file.version).toBe(12);
  });

  it('leaves any other ceiling, a missing one, and a v13 file as the same object', () => {
    for (const f of [v12({ [CEILING]: -3 }), v12({ [CEILING]: -1.05 }), v12()]) {
      const up = upgradeLimiterCeiling(f);
      expect(up).toBe(f);
      expect(up.version).toBe(12);
    }
    const current = { ...v12({ [CEILING]: 0 }), version: 13 } as SongFile;
    expect(upgradeLimiterCeiling(current)).toBe(current);
  });

  it('is idempotent', () => {
    const once = upgradeLimiterCeiling(v12({ [CEILING]: 0 }));
    expect(upgradeLimiterCeiling(once)).toBe(once);
  });

  it('keeps the values of a motion lane on the ceiling', () => {
    const steps = Array.from({ length: SEQ_LENGTH }, (_, i) => ({ on: i === 0, v: i === 0 ? 1 : 0.5 }));
    const tracks: (MotionTrack | null)[][] = [[{ param: CEILING, steps }, null], [null, null], [null, null], [null, null]];
    const xyBank = () => Array.from({ length: SEQ_LENGTH }, () => ({ ...MOTION_STEP_DEFAULTS }));
    const file = v12({ [CEILING]: 0 }, {
      motionBanks: [xyBank(), xyBank(), xyBank(), xyBank()],
      motionAssigns: [null, null, null, null],
      motionChain: { enabled: false, steps: [0] },
      motionTracks: tracks,
    });
    const up = upgradeLimiterCeiling(file);
    expect(up.motionTracks).toBe(file.motionTracks);
    expect(up.motionTracks![0]![0]!.steps[0]).toEqual({ on: true, v: 1 });
  });
});

describe('every door moves the ceiling (master-limiter.md REQ-an-older-song-moves-to-minus-one-dbtp)', () => {
  beforeEach(() => installLocalStorageMock());

  it('Song.parse and Song.fromJSON hand back a v13 file at -1', async () => {
    const text = JSON.stringify(v12({ [CEILING]: 0 }));
    const res = await Song.parse(text);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(SONG_VERSION);
    expect(res.file.params[CEILING]).toBe(-1);
    expect((await Song.fromJSON(text))?.params[CEILING]).toBe(-1);
  });

  it('Song.apply moves a file that never passed the validator (the built-in demos)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    Song.apply(v12({ [CEILING]: 0 }), bus, new PatternStore(), fakeArr());
    expect(bus.get(CEILING)).toBe(-1);
  });

  it('a v13 file storing 0 keeps 0, and a file without the key loads at the -1 default', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    Song.apply({ ...v12({ [CEILING]: 0 }), version: 13 } as SongFile, bus, new PatternStore(), fakeArr());
    expect(bus.get(CEILING)).toBe(0);
    const res = await Song.parse(JSON.stringify(v12()));
    expect(res.ok && res.file.params[CEILING]).toBe(undefined);
    Song.apply(v12(), bus, new PatternStore(), fakeArr());
    expect(bus.get(CEILING)).toBe(-1);
  });

  it('an older file with swing motion is rescaled and then moved, in that order', async () => {
    // v11: the swing rung must still see version 11, so the ceiling rung runs last.
    const steps = Array.from({ length: SEQ_LENGTH }, (_, i) => ({ on: i === 0, v: 0.5 }));
    const xyBank = () => Array.from({ length: SEQ_LENGTH }, () => ({ ...MOTION_STEP_DEFAULTS }));
    const file: SongFile = {
      ...v12({ [CEILING]: 0 }),
      version: 11,
      motionBanks: [xyBank(), xyBank(), xyBank(), xyBank()],
      motionAssigns: [null, null, null, null],
      motionChain: { enabled: false, steps: [0] },
      motionTracks: [[{ param: SWING, steps }, null], [null, null], [null, null], [null, null]],
    };
    const res = await Song.parse(JSON.stringify(file));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(13);
    expect(res.file.motionTracks![0]![0]!.steps[0]!.v).toBe(0.75);
    expect(res.file.params[CEILING]).toBe(-1);
  });
});

describe('the authoring dialect stamps v13 for a limiter ceiling (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits)', () => {
  const author = (extra: Record<string, unknown>) => JSON.stringify({ format: AUTHOR_FORMAT, version: 1, name: 'Ceiling', ...extra });

  it('an authored ceiling of 0 is v13 and stays 0', async () => {
    const res = await Song.parse(author({ params: { [CEILING]: 0 } }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(13);
    expect(res.file.params[CEILING]).toBe(0);
  });

  it('with swing motion too, its motion values are not rescaled', async () => {
    const res = await Song.parse(author({
      params: { [CEILING]: 0 },
      motionTracks: [[{ param: SWING, steps: [{ step: 0, v: 0.25 }] }]],
    }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(13);
    expect(res.file.motionTracks![0]![0]!.steps[0]).toEqual({ on: true, v: 0.25 });
  });

  it('a file naming only drum.master is still moved onto the channel strip', async () => {
    const withCeil = await Song.parse(author({ params: { 'drum.master': 0.5, [CEILING]: 0 } }));
    const plain = await Song.parse(author({ params: { 'drum.master': 0.5 } }));
    expect(withCeil.ok && plain.ok).toBe(true);
    if (!withCeil.ok || !plain.ok) return;
    expect(plain.file.params['drum.level']).toBeDefined();
    expect(withCeil.file.params['drum.level']).toBe(plain.file.params['drum.level']);
    expect(withCeil.file.params['drum.master']).toBe(plain.file.params['drum.master']);
  });

  it('a file without the key keeps its lower version and loads at the -1 default', async () => {
    const res = await Song.parse(author({ params: { 'fx.master.limit.drive': 2 } }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(3);
    const bus = new ParamBus();
    registerDefaults(bus);
    Song.apply(res.file, bus, new PatternStore(), fakeArr());
    expect(bus.get(CEILING)).toBe(-1);
  });
});
