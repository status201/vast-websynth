import { describe, it, expect, beforeEach } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';
import { Song, type SongFile } from '../../src/state/song';
import { upgradeChannelStrips, CHANNEL_STRIP_VERSION, LEVEL_DB_MIN, STRIP_KEYS } from '../../src/state/channel-strip';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore } from '../../src/state/patterns';
import { Presets } from '../../src/state/preset';
import { AUTHOR_FORMAT } from '../../src/state/song-author';
import { fixtureSong } from '../fixtures/song-fixture';
import { fakeArr } from '../fixtures/fake-arrangement';

/** A v10 song carrying the given params over the fixture's. */
function v10(params: Record<string, number>): SongFile {
  const f = fixtureSong();
  return { ...f, version: 10, params: { ...f.params, ...params } };
}

function strip(params: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of STRIP_KEYS) if (k in params) out[k] = params[k]!;
  return out;
}

describe('upgradeChannelStrips (channel-strip.md REQ-an-older-song-keeps-its-sound)', () => {
  it('moves each lane volume into its LEVEL and opens the fader (a driven synth chain)', () => {
    const up = upgradeChannelStrips(v10({ 'fx.dist.on': 1, 'seq.master': 0.5, 'drum.master': 0.9, 'sampler.master': 0.7 }));
    expect(up.version).toBe(CHANNEL_STRIP_VERSION);
    expect(up.params['mixer.level']).toBeCloseTo(20 * Math.log10(0.5), 10);
    expect(up.params['seq.master']).toBe(1);
    expect(up.params['drum.level']).toBe(0.9);
    expect(up.params['drum.master']).toBe(1);
    expect(up.params['sampler.level']).toBe(0.7);
    expect(up.params['sampler.master']).toBe(1);
  });

  it('keeps a silent synth silent, on the fader', () => {
    const up = upgradeChannelStrips(v10({ 'fx.dist.on': 1, 'seq.master': 0 }));
    expect(up.params['seq.master']).toBe(0);
    expect(up.params['mixer.level']).toBe(LEVEL_DB_MIN);
  });

  it('leaves a file that sets no lane volume as it was, version included', () => {
    const f = fixtureSong();
    const bare: SongFile = { ...f, version: 3, params: { 'filter.cutoff': 70 } };
    const up = upgradeChannelStrips(bare);
    expect(up).toBe(bare);
    expect(strip(up.params)).toEqual({});
  });

  it('is idempotent', () => {
    const once = upgradeChannelStrips(v10({ 'seq.master': 0.5, 'drum.master': 0.6 }));
    expect(upgradeChannelStrips(once)).toBe(once);
  });

  it('never touches a v11 file', () => {
    const f = { ...v10({ 'drum.master': 0.4 }), version: 11 as const };
    expect(upgradeChannelStrips(f)).toBe(f);
  });

  it('multiplies into a LEVEL the file already set, so the product is exact', () => {
    const up = upgradeChannelStrips(v10({ 'fx.dist.on': 1, 'drum.master': 0.5, 'drum.level': 0.8, 'seq.master': 0.5, 'mixer.level': 3 }));
    expect(up.params['drum.level']).toBeCloseTo(0.4, 12);
    expect(up.params['mixer.level']).toBeCloseTo(3 + 20 * Math.log10(0.5), 10);
  });
});

describe('the synth volume stays on a linear chain\'s fader (channel-strip.md REQ-an-older-song-keeps-its-sound)', () => {
  it('keeps seq.master where Dirt is off and the delay is DIGITAL or PING PONG', () => {
    const delays: Record<string, number>[] = [{}, { 'fx.delay.on': 1, 'fx.delay.type': 0 }, { 'fx.delay.on': 1, 'fx.delay.type': 1 }];
    for (const delay of delays) {
      const up = upgradeChannelStrips(v10({ 'seq.master': 0.5, ...delay }));
      expect(up.version).toBe(CHANNEL_STRIP_VERSION);
      expect(up.params['seq.master']).toBe(0.5);
      expect(up.params['mixer.level']).toBeUndefined();
    }
  });

  it('moves it into mixer.level behind a saturating delay (TAPE, BBD, SPACE ECHO, REVERSE)', () => {
    for (const type of [2, 3, 4, 5]) {
      const up = upgradeChannelStrips(v10({ 'seq.master': 0.5, 'fx.delay.on': 1, 'fx.delay.type': type }));
      expect(up.params['seq.master']).toBe(1);
      expect(up.params['mixer.level']).toBeCloseTo(20 * Math.log10(0.5), 10);
    }
  });

  it('a delay that is off does not count, whatever its type', () => {
    const up = upgradeChannelStrips(v10({ 'seq.master': 0.5, 'fx.delay.on': 0, 'fx.delay.type': 2 }));
    expect(up.params['seq.master']).toBe(0.5);
  });

  it('keeps an automated synth volume on the fader even behind Dirt, and its motion as it was', () => {
    const f = v10({ 'fx.dist.on': 1, 'seq.master': 0.5 });
    const file: SongFile = { ...f, motionTracks: [[{ param: 'seq.master', steps: [{ on: true, v: 0.25 }] }]] };
    const up = upgradeChannelStrips(file);
    expect(up.params['seq.master']).toBe(0.5);
    expect(up.params['mixer.level']).toBeUndefined();
    expect(up.motionTracks![0]![0]!.param).toBe('seq.master');
  });
});

describe('motion on a lane volume follows it (channel-strip.md REQ-an-older-song-keeps-its-sound)', () => {
  it('retargets tracks, the XY axes and bank overrides to the LEVEL, steps untouched', () => {
    const f = v10({});
    const steps = [{ on: true, v: 0.3 }, { on: false, v: 0.9 }];
    const file: SongFile = {
      ...f,
      xy: { x: 'sampler.master', y: 'filter.cutoff' },
      motionAssigns: [{ y: 'drum.master' }, null, { x: 'osc1.octave' }],
      motionTracks: [[{ param: 'drum.master', steps }, null, { steps: [] }]],
    };
    const up = upgradeChannelStrips(file);
    expect(up.version).toBe(CHANNEL_STRIP_VERSION);
    expect(up.xy).toEqual({ x: 'sampler.level', y: 'filter.cutoff' });
    expect(up.motionAssigns).toEqual([{ y: 'drum.level' }, null, { x: 'osc1.octave' }]);
    expect(up.motionTracks![0]![0]).toEqual({ param: 'drum.level', steps });
    expect(up.motionTracks![0]![1]).toBeNull();
    expect(up.motionTracks![0]![2]).toEqual({ steps: [] });
    // The file named no lane volume: the defaults already match (0.85 x 1).
    expect(up.params['drum.master']).toBeUndefined();
    expect(up.params['drum.level']).toBeUndefined();
    // The input is not mutated.
    expect(file.motionTracks![0]![0]!.param).toBe('drum.master');
  });

  it('a file whose motion names no lane volume keeps its version', () => {
    const f = { ...fixtureSong(), version: 4 as const, params: { 'filter.cutoff': 70 } };
    expect(upgradeChannelStrips(f)).toBe(f);
  });
});

describe('every door upgrades (channel-strip.md REQ-the-upgrade-runs-at-every-door)', () => {
  beforeEach(() => installLocalStorageMock());

  function applied(file: SongFile): ParamBus {
    const bus = new ParamBus();
    registerDefaults(bus);
    Song.apply(file, bus, new PatternStore(), fakeArr());
    return bus;
  }

  it('Song.parse hands back a v11 file', async () => {
    const res = await Song.parse(JSON.stringify(v10({ 'drum.master': 0.6 })));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(11);
    expect(res.file.params['drum.level']).toBe(0.6);
    expect(res.file.params['drum.master']).toBe(1);
  });

  it('Song.fromJSON (slots, the autosave) does too', async () => {
    const file = await Song.fromJSON(JSON.stringify(v10({ 'sampler.master': 0.5 })));
    expect(file?.params['sampler.level']).toBe(0.5);
  });

  it('Song.apply upgrades a file that never passed the validator (the built-in demos)', () => {
    const bus = applied(v10({ 'fx.dist.on': 1, 'drum.master': 0.6, 'seq.master': 0.5 }));
    expect(bus.get('drum.level')).toBe(0.6);
    expect(bus.get('drum.master')).toBe(1);
    expect(bus.get('seq.master')).toBe(1);
    expect(bus.get('mixer.level')).toBeCloseTo(-6.0206, 3);
  });

  it('an authored song naming a LEVEL key expands at v11 and keeps its meaning', async () => {
    const res = await Song.parse(JSON.stringify({
      format: AUTHOR_FORMAT, version: 1, name: 'Strip', params: { 'drum.level': 0.7, 'drum.master': 0.6 },
    }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(11);
    expect(res.file.params['drum.master']).toBe(0.6);
    expect(res.file.params['drum.level']).toBe(0.7);
  });

  it('one naming only a lane master was written before the split, and is upgraded as such', async () => {
    const res = await Song.parse(JSON.stringify({
      format: AUTHOR_FORMAT, version: 1, name: 'Old', params: { 'drum.master': 0.6 },
    }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.version).toBe(11);
    expect(res.file.params['drum.level']).toBe(0.6);
    expect(res.file.params['drum.master']).toBe(1);
  });
});

describe('the synth level is the sound\'s (channel-strip.md REQ-the-synth-level-belongs-to-the-sound)', () => {
  it('a preset captures mixer.level, and no drum or sampler level', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('mixer.level', -4);
    bus.set('drum.level', 0.3);
    const snap = Presets.capture(bus);
    expect(snap['mixer.level']).toBe(-4);
    expect(snap['drum.level']).toBeUndefined();
    expect(snap['sampler.level']).toBeUndefined();
  });
});

describe('the LEVEL readout (channel-strip.md REQ-the-synth-level-belongs-to-the-sound)', () => {
  it('signs the rounded value, so a level just off zero reads 0.0dB', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const id of ['mixer.level', 'fx.dist.level']) {
      const fmt = bus.def(id)!.format!;
      expect(fmt(-0.03)).toBe('0.0dB');
      expect(fmt(0.03)).toBe('0.0dB');
      expect(fmt(0.06)).toBe('+0.1dB');
      expect(fmt(-6)).toBe('-6.0dB');
      expect(fmt(3)).toBe('+3.0dB');
    }
  });
});
