import { describe, it, expect } from 'vitest';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { isPatchParam } from '../../src/state/preset-session';
import { fromNorm } from '../../src/utils/taper';

describe('ParamBus', () => {
  it('refuses a non-finite value: no change, no notification (architecture.md REQ-the-bus-refuses-a-non-finite-value)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const before = bus.get('filter.cutoff');
    const heard: number[] = [];
    bus.subscribe('filter.cutoff', (v) => heard.push(v));
    heard.length = 0; // subscribe may replay the current value
    bus.set('filter.cutoff', NaN);
    bus.set('filter.cutoff', Infinity);
    expect(bus.get('filter.cutoff')).toBe(before);
    expect(heard).toEqual([]);
  });

  it('defaults Dirt MIX to a 40 % blend on both lanes, Dirt still off (dirt-types.md REQ-dirt-mix-defaults-to-a-blend)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const prefix of ['fx.dist', 'fx.sampler.dist']) {
      expect(bus.get(`${prefix}.mix`)).toBe(0.4);
      expect(bus.get(`${prefix}.on`)).toBe(0);
    }
  });

  it('returns the default for a registered param', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 5 });
    expect(bus.get('a')).toBe(5);
  });

  it('clamps set values to [min, max]', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 5 });
    bus.set('a', 99);
    expect(bus.get('a')).toBe(10);
    bus.set('a', -99);
    expect(bus.get('a')).toBe(0);
  });

  it('does not notify when the clamped value is unchanged', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 5 });
    const seen: number[] = [];
    bus.subscribe('a', (v) => seen.push(v)); // immediate: [5]
    bus.set('a', 5); // unchanged → no notify
    bus.set('a', 50); // clamps to 10 → notify
    bus.set('a', 999); // clamps to 10 again → no notify
    expect(seen).toEqual([5, 10]);
  });

  it('subscribe fires immediately then on change; unsubscribe stops it', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 2 });
    const seen: number[] = [];
    const off = bus.subscribe('a', (v) => seen.push(v));
    bus.set('a', 7);
    off();
    bus.set('a', 3);
    expect(seen).toEqual([2, 7]);
  });

  it('silent set updates the value without notifying', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 0 });
    const seen: number[] = [];
    bus.subscribe('a', (v) => seen.push(v)); // [0]
    bus.set('a', 4, true);
    expect(bus.get('a')).toBe(4);
    expect(seen).toEqual([0]);
  });

  // motion-sequencer.md REQ-a-capture-mid-play-stores-the-baselines
  it('a snapshot overlay stands in for the live value of its ids only', () => {
    const bus = new ParamBus();
    bus.register({ id: 'x', min: 0, max: 100, default: 1 });
    bus.register({ id: 'y', min: 0, max: 100, default: 2 });
    bus.set('x', 40);
    const held = new Map<string, number>();
    const off = bus.addSnapshotOverlay(held);
    expect(bus.snapshot()).toEqual({ x: 40, y: 2 }); // empty overlay: identity

    held.set('x', 10);      // read live, not copied at registration
    held.set('ghost', 5);   // an id the bus does not hold is never added
    expect(bus.snapshot()).toEqual({ x: 10, y: 2 });
    expect(bus.get('x')).toBe(40); // get() stays live

    off();
    expect(bus.snapshot()).toEqual({ x: 40, y: 2 });
  });

  it('round-trips through snapshot/restore', () => {
    const a = new ParamBus();
    a.register({ id: 'x', min: 0, max: 100, default: 1 });
    a.register({ id: 'y', min: 0, max: 100, default: 2 });
    a.set('x', 40);
    a.set('y', 60);
    const snap = a.snapshot();

    const b = new ParamBus();
    b.register({ id: 'x', min: 0, max: 100, default: 1 });
    b.register({ id: 'y', min: 0, max: 100, default: 2 });
    b.restore(snap);
    expect(b.get('x')).toBe(40);
    expect(b.get('y')).toBe(60);
  });

  it('resetDefaults restores every registered param to its default', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('fx.drum.delay.on', 1);
    bus.set('transport.bpm', 200);
    bus.resetDefaults();
    expect(bus.get('fx.drum.delay.on')).toBe(0);
    expect(bus.get('transport.bpm')).toBe(120);
  });

  it('onChange fires on a direct set, respects silent, and stops on unsubscribe', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 0 });
    const seen: Array<[string, number]> = [];
    const off = bus.onChange((id, v) => seen.push([id, v]));
    bus.set('a', 4);
    bus.set('a', 4); // unchanged → no fire
    bus.set('a', 7, true); // silent → no fire
    off();
    bus.set('a', 2);
    expect(seen).toEqual([['a', 4]]);
  });

  it('onChange is suppressed during bulk restore/resetDefaults applies', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 1 });
    bus.register({ id: 'b', min: 0, max: 10, default: 2 });
    const seen: string[] = [];
    bus.onChange((id) => seen.push(id));
    bus.restore({ a: 5, b: 6 }); // bulk → suppressed
    bus.resetDefaults(); // bulk → suppressed
    expect(seen).toEqual([]);
    bus.set('a', 9); // direct edit → fires
    expect(seen).toEqual(['a']);
  });

  // runtime-performance.md REQ-automation-is-not-an-edit — the audio layer's door to the same
  // suppression the bulk applies above use.
  it('withoutChangeSignal withholds onChange but keeps per-param listeners', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 0 });
    const global: string[] = [];
    const perParam: number[] = [];
    bus.onChange((id) => global.push(id));
    bus.subscribe('a', (v) => perParam.push(v)); // fires immediately with 0

    bus.withoutChangeSignal(() => {
      bus.set('a', 3);
      bus.set('a', 4);
    });
    expect(global).toEqual([]);
    expect(perParam).toEqual([0, 3, 4]); // audio + UI still track every write

    bus.set('a', 5); // outside the bracket → a normal edit again
    expect(global).toEqual(['a']);
  });

  it('withoutChangeSignal nests, and a throwing body cannot wedge the counter', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 0 });
    const global: string[] = [];
    bus.onChange((id) => global.push(id));

    bus.withoutChangeSignal(() => {
      bus.withoutChangeSignal(() => bus.set('a', 1));
      bus.set('a', 2); // still suppressed — the inner exit must not re-enable
    });
    expect(global).toEqual([]);

    expect(() => bus.withoutChangeSignal(() => { throw new Error('boom'); })).toThrow('boom');
    bus.set('a', 3);
    expect(global).toEqual(['a']); // the signal came back
  });

  // motion-sequencer.md REQ-a-load-or-an-edit-rebaselines (v19): a bulk apply reports the ids it set,
  // without the edit signal — the motion machine re-baselines a mid-play load from it.
  it('onBulkApply reports what restore() and resetDefaults() set, and onChange stays silent', () => {
    const bus = new ParamBus();
    bus.register({ id: 'a', min: 0, max: 10, default: 1 });
    bus.register({ id: 'b', min: 0, max: 10, default: 2 });
    const applied: string[][] = [];
    const edits: string[] = [];
    bus.onBulkApply((ids) => applied.push([...ids]));
    bus.onChange((id) => edits.push(id));
    bus.restore({ a: 7 });
    bus.resetDefaults();
    expect(applied).toEqual([['a'], ['a', 'b']]);
    expect(edits).toEqual([]);
    bus.set('a', 4); // an edit is the other signal, not this one
    expect(applied).toHaveLength(2);
  });

  describe('reset baselines', () => {
    it('reset() falls back to the registered default when no baseline is set', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 3 });
      bus.set('a', 8);
      bus.reset('a');
      expect(bus.get('a')).toBe(3);
    });

    it('restore() records baselines so reset() returns the loaded value', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 3 });
      bus.restore({ a: 6 });
      bus.set('a', 9);
      bus.reset('a');
      expect(bus.get('a')).toBe(6);
    });

    it('resetValue() reports the target without applying it', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 3 });
      expect(bus.resetValue('a')).toBe(3); // default until a baseline is set
      bus.restore({ a: 6 });
      bus.set('a', 9);
      expect(bus.resetValue('a')).toBe(6);
      expect(bus.get('a')).toBe(9); // unchanged — pure query
    });

    it('setBaselines() merges: ids absent from a later snapshot keep their baseline', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 1 });
      bus.register({ id: 'b', min: 0, max: 10, default: 2 });
      bus.setBaselines({ a: 5, b: 7 });   // e.g. a song sets both
      bus.setBaselines({ a: 9 });         // a patch-only preset sets only a
      bus.reset('a');
      bus.reset('b');
      expect(bus.get('a')).toBe(9); // updated
      expect(bus.get('b')).toBe(7); // survived the merge, not reverted to default
    });

    it('setBaselines() clamps to range and ignores unregistered ids', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 1 });
      bus.setBaselines({ a: 99, ghost: 5 });
      expect(bus.resetValue('a')).toBe(10); // clamped
      expect(bus.resetValue('ghost')).toBe(0); // unknown id → 0, not stored
    });

    it('resetDefaults() clears baselines so reset() reverts to defaults', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 3 });
      bus.restore({ a: 6 });
      bus.resetDefaults();
      bus.set('a', 8);
      bus.reset('a');
      expect(bus.get('a')).toBe(3);
    });

    it('setting a baseline does not fire onChange or per-param listeners', () => {
      const bus = new ParamBus();
      bus.register({ id: 'a', min: 0, max: 10, default: 1 });
      const changes: string[] = [];
      const perParam: number[] = [];
      bus.onChange((id) => changes.push(id));
      bus.subscribe('a', (v) => perParam.push(v)); // immediate: [1]
      bus.setBaselines({ a: 5 });
      expect(changes).toEqual([]);
      expect(perParam).toEqual([1]); // no extra notify from the baseline write
    });
  });

  it('dispatches note events to onNote listeners', () => {
    const bus = new ParamBus();
    const events: Array<[boolean, number, number]> = [];
    const off = bus.onNote((on, note, vel) => events.push([on, note, vel]));
    bus.noteOn(60);
    bus.noteOn(64, 0.5);
    bus.noteOff(60);
    off();
    bus.noteOn(67);
    expect(events).toEqual([
      [true, 60, 0.8],
      [true, 64, 0.5],
      [false, 60, 0],
    ]);
  });

  it('registerDefaults registers known params with their ranges', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(bus.get('filter.cutoff')).toBe(90);
    const def = bus.def('filter.cutoff');
    expect(def?.min).toBe(30);
    expect(def?.max).toBe(130);
    bus.set('filter.cutoff', 999);
    expect(bus.get('filter.cutoff')).toBe(130);
    // 8 drum tracks each contribute per-track params
    expect(bus.def('drum.t7.vol')).toBeDefined();
  });

  // filter-models.md REQ-filter-model-is-a-discrete-param, key-tracking.md REQ-keytrack-defaults-to-no-op. All three must default to a
  // no-op or every existing preset, demo and share link changes sound (ADR-006).
  it('registers the filter model, shape and keytrack as no-ops', () => {
    const bus = new ParamBus();
    registerDefaults(bus);

    expect(bus.get('filter.model')).toBe(0); // 0 = GROWL, the pre-existing filter
    expect(bus.get('filter.shape')).toBe(0); // 0 = LP24, a plain 4-pole low-pass
    expect(bus.get('filter.keytrack')).toBe(0);

    const model = bus.def('filter.model');
    expect(model?.taper).toBe('discrete');
    // Append-only, with permanent indices (filter-models.md "The model table"):
    // the registered labels are always a prefix of the table, in its order. A
    // label may be renamed (control-labels.md); its index never moves.
    const TABLE = ['growl', 'scream', 'svf', 'rasp', 'acid', 'formant', 'comb', 'dual'];
    const n = model!.labels!.length;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(model?.labels).toEqual(TABLE.slice(0, n));
    expect(model?.max).toBe(n - 1);

    bus.set('filter.model', 9);
    expect(bus.get('filter.model')).toBe(n - 1); // clamped, not wrapped
    bus.set('filter.shape', 2);
    expect(bus.get('filter.shape')).toBe(1);
  });

  it('names the shape morph after the anchor it is nearest', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const fmt = bus.def('filter.shape')?.format;
    expect(fmt?.(0)).toBe('LP24');
    expect(fmt?.(1 / 3)).toBe('LP12');
    expect(fmt?.(2 / 3)).toBe('BP12');
    expect(fmt?.(1)).toBe('HP24');
  });

  it('appends the shape and sync LFO destinations without moving the older indices', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const def = bus.def('lfo.dest');
    // An index here is a stored value in every saved patch (lfo.md REQ-destination-is-one-of-the-labels).
    expect(def?.labels).toEqual(['off', 'cutoff', 'pitch', 'amp', 'pulse', 'pan', 'shape', 'sync']);
    expect(def?.max).toBe(7);
    bus.set('lfo.dest', 8);
    expect(bus.get('lfo.dest')).toBe(7);
  });

  // oscillator-sync.md REQ-sync-off-is-the-native-path / REQ-sync-pitch-is-the-sweep.
  it('registers osc2 sync off by default, with an inert, audible-octave pitch', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(bus.def('osc2.sync')?.labels).toEqual(['off', 'hard', 'soft']);
    expect(bus.get('osc2.sync')).toBe(0);
    expect(bus.def('osc2.syncPitch')).toMatchObject({ min: 0, max: 48, default: 12 });
    // Sync is osc2's alone: the master has nothing to sync to.
    expect(bus.def('osc1.sync')).toBeUndefined();
  });

  // Both LFOs come from one lfoParams(prefix) factory, so "identical to the
  // first one" is structural (lfo.md REQ-there-are-two-lfos). This is what pins that: any def
  // that drifts apart fails here rather than in someone's ears.
  it('registers LFO 2 as an exact twin of LFO 1', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const key of ['rate', 'amount', 'wave', 'dest', 'sync']) {
      const a = bus.def(`lfo.${key}`);
      const b = bus.def(`lfo2.${key}`);
      expect(b, `lfo2.${key} is not registered`).toBeDefined();
      expect({ ...b, id: '' }).toEqual({ ...a, id: '' });
    }
  });

  it('defaults every LFO 2 param to a no-op, so pre-v7 patches are unchanged', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    // dest `off` and amount 0 are each independently silencing (ADR-006).
    expect(bus.get('lfo2.dest')).toBe(0);
    expect(bus.get('lfo2.amount')).toBe(0);
    expect(bus.get('lfo2.sync')).toBe(0);   // free-running
  });

  it('registers the drum reverb params with off-by-default bypass', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(bus.get('fx.drum.reverb.on')).toBe(0); // legacy songs load with drums dry
    expect(bus.get('fx.drum.reverb.size')).toBe(0.6);
    expect(bus.get('fx.drum.reverb.damp')).toBe(0.4);
    expect(bus.get('fx.drum.reverb.mix')).toBe(0.25);
    bus.set('fx.drum.reverb.on', 1);
    expect(bus.get('fx.reverb.on')).toBe(0); // distinct from the synth reverb
  });

  it('registers per-track tone/drive/pan with no-op defaults for every drum track', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (let i = 0; i < 8; i++) {
      expect(bus.def(`drum.t${i}.tone`)?.default).toBe(1); // open
      expect(bus.def(`drum.t${i}.drive`)?.default).toBe(0); // clean
      expect(bus.def(`drum.t${i}.pan`)?.default).toBe(0); // centre
    }
  });

  // lfo.md REQ-lfo-rate-is-exponentially-tapered. Rate is perceived in octaves, so the knob is exponential: the
  // sub-1 Hz region that all the classic PWM/pad movement lives in used to be
  // squeezed into the first ~5% of the travel.
  it('tapers lfo.rate exponentially, so equal turns give equal ratios', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const def = bus.def('lfo.rate')!;
    expect(def.taper).toBe('exp');
    expect(def.min).toBeGreaterThan(0); // exp is undefined at min = 0

    // The midpoint is the geometric mean sqrt(0.05 * 20) = 1 Hz, not 10.
    expect(fromNorm(def, 0.5)).toBeCloseTo(1, 6);
    expect(fromNorm(def, 0)).toBeCloseTo(0.05, 6);
    expect(fromNorm(def, 1)).toBeCloseTo(20, 6);

    // Equal steps anywhere multiply by the same factor.
    const r = (n: number) => fromNorm(def, n);
    expect(r(0.5) / r(0.25)).toBeCloseTo(r(0.75) / r(0.5), 6);
  });

  it('keeps stored lfo.rate values in Hz across the taper change', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    // A patch saved before v5 holds Hz, not a knob position — it must load
    // bit-identical and only sit somewhere else on the dial.
    bus.restore({ 'lfo.rate': 12.5 });
    expect(bus.get('lfo.rate')).toBe(12.5);
    expect(bus.def('lfo.rate')!.default).toBe(4); // registered range/default unmoved
    expect(bus.def('lfo.rate')!.max).toBe(20);
  });
});

/**
 * sampler.md REQ-each-slot-has-a-channel, regression.
 *
 * The per-slot channel was added by copying `drumTrackParams()`, where `vol`
 * defaults to 0.85. A sampler slot has always been unity, so inheriting 0.85 with
 * the rest of the shape would have pulled every existing song and demo down by
 * ~1.4 dB — silently, and only audible next to a copy of the old build. A default
 * is the compatibility surface (ADR-006); this is the one that was easiest to get
 * wrong, so it is pinned rather than trusted.
 */
describe('the sequencer track pan family (sequencer.md REQ-a-seq-track-carries-a-pan)', () => {
  it('registers all four centred, with the drum/sampler pan shape', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (let t = 0; t < 4; t++) {
      const def = bus.def(`seq.t${t}.pan`);
      expect(def, `seq.t${t}.pan is not registered`).toBeDefined();
      expect(def!.min).toBe(-1);
      expect(def!.max).toBe(1);
      // Centre is the no-op, so a song that predates the param is unaffected
      // (ADR-006) — and the graph reads "all four at 0" as "stay mono" (ADR-023).
      expect(def!.default).toBe(0);
      expect(bus.get(`seq.t${t}.pan`)).toBe(0);
    }
  });

  it('is the same definition as the drum and sampler pans', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const shape = (id: string) => {
      const d = bus.def(id)!;
      return { min: d.min, max: d.max, default: d.default };
    };
    expect(shape('seq.t0.pan')).toEqual(shape('drum.t0.pan'));
    expect(shape('seq.t0.pan')).toEqual(shape('sampler.t0.pan'));
    // The readout too: a pan knob says C / L40 / R75 wherever it appears.
    expect(bus.def('seq.t0.pan')!.format).toBe(bus.def('drum.t0.pan')!.format);
  });

  it('clamps an imported value to the registered range', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('seq.t0.pan', 9);
    expect(bus.get('seq.t0.pan')).toBe(1);
    bus.set('seq.t0.pan', -9);
    expect(bus.get('seq.t0.pan')).toBe(-1);
  });

  it('a song written before the param loads centred (back-compat)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('seq.t2.pan', -0.8);
    // A pre-v12 snapshot simply has no key for it; `restore` after
    // `resetDefaults` is what every song load does.
    bus.resetDefaults();
    bus.restore({ 'seq.t2.mute': 1 });
    expect(bus.get('seq.t2.pan')).toBe(0);
  });
});

describe('the sampler slot family defaults to a no-op (REQ-a-closed-hat-cuts-an-open-hat/REQ-every-sounded-hit-is-reported)', () => {
  const NO_OP: Record<string, number> = {
    vol: 1, // NOT the drum machine's 0.85
    pan: 0,
    tone: 1, // open
    res: 0, // flat
    pitch: 0,
    start: 0,
    end: 1, // the whole buffer
    rev: 0, // forwards
    attack: 0, // floored at SAMPLER_ATTACK by the machine
    decay: 0, // off — natural length
    mute: 0,
  };

  it('registers every slot at the value a pre-v8 slot already had', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (let i = 0; i < 8; i++) {
      for (const [suffix, expected] of Object.entries(NO_OP)) {
        const id = `sampler.t${i}.${suffix}`;
        expect(bus.def(id), `${id} is not registered`).toBeDefined();
        expect(bus.get(id), `${id} default`).toBe(expected);
      }
    }
  });

  it('leaves a song written before the family loading unchanged', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.restore({ 'sampler.master': 0.9 }); // a song that names no slot params
    expect(bus.get('sampler.t0.vol')).toBe(1);
    expect(bus.get('sampler.t7.end')).toBe(1);
  });
});

describe('the chorus params default to a no-op (chorus.md REQ-the-chorus-params-default-to-a-no-op)', () => {
  it('registers both buses, switched off, in FREE mode', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const p of ['fx.chorus', 'fx.sampler.chorus']) {
      for (const s of ['on', 'rate', 'depth', 'mode', 'mix']) {
        expect(bus.def(`${p}.${s}`), `${p}.${s} is not registered`).toBeDefined();
      }
      expect(bus.get(`${p}.on`)).toBe(0);
      expect(bus.get(`${p}.mode`)).toBe(0);
      // No tempo lock (REQ-the-chorus-has-no-tempo-lock).
      expect(bus.def(`${p}.sync`)).toBeUndefined();
    }
    // The drum bus has none.
    expect(bus.def('fx.drum.chorus.on')).toBeUndefined();
  });

  it('leaves a song written before the chorus existed with the chorus off', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('fx.chorus.on', 1);
    bus.resetDefaults();
    bus.restore({ 'fx.phaser.on': 1 });
    expect(bus.get('fx.chorus.on')).toBe(0);
    expect(bus.get('fx.sampler.chorus.on')).toBe(0);
  });
});

describe('the flanger params default to a no-op (flanger.md REQ-the-flanger-params-default-to-a-no-op)', () => {
  it('registers both buses, switched off, with the phaser\'s ranges and a tempo lock', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const p of ['fx.flanger', 'fx.sampler.flanger']) {
      for (const s of ['on', 'rate', 'depth', 'feedback', 'mix', 'sync']) {
        expect(bus.def(`${p}.${s}`), `${p}.${s} is not registered`).toBeDefined();
      }
      expect(bus.get(`${p}.on`)).toBe(0);
      expect(bus.get(`${p}.sync`)).toBe(0);
      expect([bus.get(`${p}.rate`), bus.get(`${p}.depth`), bus.get(`${p}.feedback`), bus.get(`${p}.mix`)])
        .toEqual([0.2, 0.7, 0.5, 0.5]);
      // The phaser's ranges (REQ-the-flanger-rate-can-be-tempo-locked shares its lock).
      expect([bus.def(`${p}.rate`)!.max, bus.def(`${p}.feedback`)!.max]).toEqual([5, 0.9]);
    }
    // The drum bus has none.
    expect(bus.def('fx.drum.flanger.on')).toBeUndefined();
  });

  it('leaves a song written before the flanger existed with the flanger off', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('fx.flanger.on', 1);
    bus.set('fx.sampler.flanger.on', 1);
    bus.resetDefaults();
    bus.restore({ 'fx.phaser.on': 1 });
    expect(bus.get('fx.flanger.on')).toBe(0);
    expect(bus.get('fx.sampler.flanger.on')).toBe(0);
  });
});

/**
 * The tie's mode and mono single-trigger (sequencer.md REQ-re-strike-keeps-the-old-tie,
 * voicing.md REQ-single-trigger-legatos-a-mono-line, ADR-028).
 */
describe('seq.tieMode and the envelope triggers', () => {
  it('an old song with no tieMode plays Legato; only one that names 1 re-strikes', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('seq.tieMode', 1);
    // What every song load does: reset, then restore what the file carries.
    bus.resetDefaults();
    bus.restore({ 'seq.on': 1 });
    expect(bus.get('seq.tieMode')).toBe(0);
    bus.resetDefaults();
    bus.restore({ 'seq.tieMode': 1 });
    expect(bus.get('seq.tieMode')).toBe(1);
  });

  it('both envelope triggers default to multi, so no preset or song changes (ADR-006)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const id of ['env.amp.trigger', 'env.fil.trigger']) {
      expect(bus.get(id)).toBe(0);
      expect(bus.def(id)!.labels).toEqual(['multi', 'single']);
    }
  });

  it('the tie mode is the song’s and the trigger is the patch’s', () => {
    expect(isPatchParam('seq.tieMode')).toBe(false);
    expect(isPatchParam('env.amp.trigger')).toBe(true);
    expect(isPatchParam('env.fil.trigger')).toBe(true);
  });

  // voicing.md REQ-mono-keys-fall-back-by-priority: LAST is the default, the order is
  // stored in every sound (append-only), and a patch carries it.
  it('note priority defaults to last, in a stored order, and is the patch’s', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(bus.get('voicing.priority')).toBe(0);
    expect(bus.def('voicing.priority')!.labels).toEqual(['last', 'low', 'high']);
    expect(isPatchParam('voicing.priority')).toBe(true);
  });
});

// song-file.md REQ-a-newer-builds-param-round-trips (regression): the bus kept the
// FIRST value an unregistered id was given, so a newer preset loaded over a newer
// song saved the song's value.
describe('ParamBus — an id from a newer build', () => {
  it('keeps the value last written, and snapshots it', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.restore({ 'future.param': 0.7 }); // a song from a newer build
    bus.restore({ 'future.param': 0.2 }); // a preset from one, loaded over it
    expect(bus.get('future.param')).toBe(0.2);
    expect(bus.snapshot()['future.param']).toBe(0.2);
  });

  it('is dropped by a load that starts from the defaults', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('future.param', 0.7);
    bus.resetDefaults();
    expect('future.param' in bus.snapshot()).toBe(false);
  });
});

// sidechain-ducking.md REQ-the-duck-depth-can-follow-velocity: VEL is a no-op at its
// default, so every patch and song written before it ducks as it did (ADR-006).
describe('duck VEL defaults to a no-op', () => {
  it('fx.duck.vel and fx.sampler.duck.vel are 0, and only the synth one rides in presets', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(bus.get('fx.duck.vel')).toBe(0);
    expect(bus.get('fx.sampler.duck.vel')).toBe(0);
    expect(isPatchParam('fx.duck.vel')).toBe(true);
    expect(isPatchParam('fx.sampler.duck.vel')).toBe(false);
  });
});

describe('transport.swing is bipolar (transport.md REQ-swing-is-bipolar)', () => {
  it('runs -1..1 from a straight default and reads signed', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const def = bus.def('transport.swing')!;
    expect([def.min, def.max, def.default]).toEqual([-1, 1, 0]);
    expect(def.format!(-0.35)).toBe('-35%');
    expect(def.format!(0)).toBe('0%');
    expect(def.format!(0.27)).toBe('+27%');
    // Signed after rounding: a hair off zero never reads "-0%" or "+0%".
    expect(def.format!(-0.001)).toBe('0%');
  });
});
