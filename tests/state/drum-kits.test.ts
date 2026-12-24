import { describe, it, expect } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import {
  KIT_CUSTOM,
  captureKit,
  applyKitValues,
  factoryKitValues,
  isKitParam,
  matchKit,
  savedKitValues,
  DRUM_KITS,
  KIT_PARAMS,
  RANDOM_PARAMS,
  applyKit,
  randomKitValues,
  randomizeKit,
} from '../../src/state/drum-kits';
import { DRUM_TRACK_COUNT } from '../../src/state/patterns';
import { DRUM_MODEL_LABELS } from '../../src/state/params';

function freshBus(): ParamBus {
  const bus = new ParamBus();
  registerDefaults(bus);
  return bus;
}

describe('drum kits', () => {
  it('every kit table has DRUM_TRACK_COUNT entries per param it sets', () => {
    for (const [name, kit] of Object.entries(DRUM_KITS)) {
      for (const p of KIT_PARAMS) {
        const arr = kit[p];
        if (arr) expect(arr.length, `${name}.${p}`).toBe(DRUM_TRACK_COUNT);
      }
    }
  });

  it('Default kit reproduces the registered defaults (no-op)', () => {
    const bus = freshBus();
    bus.set('drum.t0.tune', 7);
    bus.set('drum.t3.drive', 0.5);
    applyKit(bus, 'Default');
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      for (const p of KIT_PARAMS) {
        const id = `drum.t${i}.${p}`;
        expect(bus.get(id)).toBe(bus.def(id)!.default);
      }
    }
  });

  it('applyKit writes the kit value where given and the default otherwise', () => {
    const bus = freshBus();
    applyKit(bus, '808');
    // 808 tunes the kick down but does not set vol, which stays default.
    expect(bus.get('drum.t0.tune')).toBe(DRUM_KITS['808']!.tune![0]);
    expect(bus.get('drum.t0.vol')).toBe(bus.def('drum.t0.vol')!.default);
  });

  it('applyKit on an unknown name is a no-op', () => {
    const bus = freshBus();
    bus.set('drum.t0.tune', 5);
    applyKit(bus, 'NoSuchKit');
    expect(bus.get('drum.t0.tune')).toBe(5);
  });

  it('randomKitValues covers every track × param and stays in musical range', () => {
    const seq = [0, 0.25, 0.5, 0.75, 1];
    let i = 0;
    const rand = (): number => seq[i++ % seq.length]!;
    const vals = randomKitValues(rand);
    expect(Object.keys(vals).length).toBe(DRUM_TRACK_COUNT * RANDOM_PARAMS.length);
    for (let t = 0; t < DRUM_TRACK_COUNT; t++) {
      expect(Math.abs(vals[`drum.t${t}.tune`]!)).toBeLessThanOrEqual(7);
      expect(vals[`drum.t${t}.decay`]!).toBeGreaterThanOrEqual(0.1);
      expect(vals[`drum.t${t}.decay`]!).toBeLessThanOrEqual(0.6);
      expect(vals[`drum.t${t}.tone`]!).toBeGreaterThanOrEqual(0.4);
      expect(vals[`drum.t${t}.tone`]!).toBeLessThanOrEqual(1);
      expect(vals[`drum.t${t}.drive`]!).toBeGreaterThanOrEqual(0);
      expect(vals[`drum.t${t}.drive`]!).toBeLessThanOrEqual(0.4);
      expect(Math.abs(vals[`drum.t${t}.pan`]!)).toBeLessThanOrEqual(0.6);
    }
  });

  it('randomizeKit applies the rolled values to the bus', () => {
    const bus = freshBus();
    expect(bus.get('drum.t0.drive')).toBe(0); // no-op default
    randomizeKit(bus, () => 1); // top of every range
    expect(bus.get('drum.t0.drive')).toBeCloseTo(0.4);
    expect(bus.get('drum.t0.tune')).toBe(7);
  });

  // ---- Voice models (drum-kits.md REQ-a-kit-may-choose-voice-models / drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable) ----

  it('the Percussion kit selects valid voice models', () => {
    const models = DRUM_KITS['Percussion']!.model!;
    expect(models.length).toBe(DRUM_TRACK_COUNT);
    for (const m of models) {
      expect(Number.isInteger(m)).toBe(true);
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThan(DRUM_MODEL_LABELS.length);
    }
    // It actually swaps voices in (not just the classic kit re-tuned).
    expect(models.some((m, i) => m !== i)).toBe(true);
  });

  it('applyKit writes the kit models; a model-less kit resets them to the classic voices', () => {
    const bus = freshBus();
    applyKit(bus, 'Percussion');
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      expect(bus.get(`drum.t${i}.model`)).toBe(DRUM_KITS['Percussion']!.model![i]);
    }
    applyKit(bus, '808'); // omits model → back to defaults (track index)
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      expect(bus.get(`drum.t${i}.model`)).toBe(i);
    }
  });

  it('randomize never touches the voice models', () => {
    const bus = freshBus();
    applyKit(bus, 'Percussion');
    randomizeKit(bus, () => 0.5);
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      expect(bus.get(`drum.t${i}.model`)).toBe(DRUM_KITS['Percussion']!.model![i]);
    }
    expect(Object.keys(randomKitValues(() => 0.5)).some((id) => id.endsWith('.model'))).toBe(false);
  });

  it('every track model defaults to its own index (old songs keep classic voices)', () => {
    const bus = freshBus();
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      expect(bus.def(`drum.t${i}.model`)!.default).toBe(i);
    }
  });
});

describe('saved kits', () => {
  const others = ['drum.master', 'drum.on', 'drum.mute', 'filter.cutoff', 'fx.sampler.reverb.mix', 'transport.bpm'];

  it('hold the voices, CHOKE, LEVEL and the drum FX, and nothing of the mix or the song (REQ-a-saved-kit-is-the-whole-drum-sound)', () => {
    const ids = Object.keys(captureKit(freshBus()));
    for (let i = 0; i < DRUM_TRACK_COUNT; i++) {
      for (const p of KIT_PARAMS) expect(ids).toContain(`drum.t${i}.${p}`);
    }
    expect(ids).toEqual(expect.arrayContaining(['drum.choke', 'drum.level']));
    expect(freshBus().ids().filter((id) => id.startsWith('fx.drum.')).every((id) => ids.includes(id))).toBe(true);
    for (const id of others) expect(isKitParam(id), id).toBe(false);
    expect(ids.filter((id) => /mute|solo|master/.test(id))).toEqual([]);
  });

  it('come back whole, and leave the rest of the song alone', () => {
    const bus = freshBus();
    bus.set('drum.t0.tune', 5);
    bus.set('drum.choke', 1);
    bus.set('drum.level', bus.def('drum.level')!.max);
    bus.set('fx.drum.reverb.mix', 0.4);
    const kit = captureKit(bus);
    applyKit(bus, '808');
    for (const id of Object.keys(kit)) bus.set(id, bus.def(id)!.min);
    bus.set('drum.master', 0.3);
    applyKitValues(bus, savedKitValues(bus, kit));
    expect(captureKit(bus)).toEqual(kit);
    expect(bus.get('drum.master')).toBeCloseTo(0.3);
  });

  it('a param the kit does not name goes to its default, and one out of range is clamped', () => {
    const bus = freshBus();
    const def = bus.def('drum.t0.tune')!;
    const values = savedKitValues(bus, { 'drum.t0.tune': def.max + 100, 'transport.bpm': 200 });
    expect(values['drum.t0.tune']).toBe(def.max);
    expect(values['drum.choke']).toBe(bus.def('drum.choke')!.default);
    expect(values).not.toHaveProperty('transport.bpm');
  });

  it('a factory kit leaves CHOKE, LEVEL and the drum FX as they are (REQ-apply-kit-overwrites-every-track)', () => {
    const bus = freshBus();
    bus.set('drum.choke', 1);
    bus.set('fx.drum.reverb.mix', 0.4);
    applyKit(bus, 'Default');
    expect(bus.get('drum.choke')).toBe(1);
    expect(bus.get('fx.drum.reverb.mix')).toBeCloseTo(0.4);
    applyKit(bus, 'constructor'); // no kit, no throw
    expect(factoryKitValues(bus, 'constructor')).toBeNull();
  });

  it('are named by the first match, else Custom (REQ-the-picker-names-what-is-set)', () => {
    const bus = freshBus();
    const factory = Object.keys(DRUM_KITS).map((name) => ({ name, values: factoryKitValues(bus, name)! }));
    for (const { name } of factory) {
      applyKit(bus, name);
      expect(matchKit(bus, factory)).toBe(name);
    }
    applyKit(bus, '808');
    const mine = { name: 'Mine', values: savedKitValues(bus, captureKit(bus)) };
    expect(matchKit(bus, [mine, ...factory])).toBe('Mine');
    bus.set('fx.drum.reverb.mix', 0.7); // no longer mine; the voices still are the 808's
    expect(matchKit(bus, [mine, ...factory])).toBe('808');
    bus.set('drum.t0.tone', 0.123);
    expect(matchKit(bus, [mine, ...factory])).toBe(KIT_CUSTOM);
  });

  it('a held param is neither captured nor renames the kit (REQ-a-kit-is-captured-at-its-home)', () => {
    const bus = freshBus();
    const before = captureKit(bus);
    const factory = [{ name: 'Default', values: factoryKitValues(bus, 'Default')! }];
    bus.hold('motion', 'drum.t0.tune', 9);
    expect(bus.get('drum.t0.tune')).toBe(9);
    expect(captureKit(bus)).toEqual(before);
    expect(matchKit(bus, factory)).toBe('Default');
  });
});
