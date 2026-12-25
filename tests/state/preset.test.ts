import { describe, it, expect, beforeEach, vi, beforeAll } from 'vitest';
import { Presets, upgradePresetVolume } from '../../src/state/preset';
import { RETUNED } from '../../src/state/factory-presets';
import { ParamBus, registerDefaults, FILTER_MODEL_LABELS } from '../../src/state/params';
import { installLocalStorageMock } from '../storage-mock';
import { FIRST_CUSTOM_WAVE, drawPointId, isDrawPoint } from '../../src/state/osc-waves';
import { MOD_ROWS, MOD_SRC, MOD_DST } from '../../src/state/mod-routing';

// The factory sounds load lazily (presets.md REQ-the-factory-bank-loads-after-boot).
beforeAll(() => Presets.ready());

const PREFIX = 'websynth.preset.';
const INDEX_KEY = 'websynth.preset.index';
const FACTORY_NAMES = [
  'acid', 'aria', 'b3', 'basic', 'bass', 'bells', 'brass', 'breath', 'cascade', 'chime', 'clang', 'ember',
  'frost', 'growl', 'hollow', 'lead', 'pad', 'pbass', 'piano', 'pipes', 'pluck', 'prism', 'rasp', 'reese', 'rhodes',
  'solina', 'squelch', 'summer', 'tank', 'tear', 'tines', 'upright', 'vellum', 'vox', 'wobble',
];

describe('Presets', () => {
  beforeEach(() => {
    installLocalStorageMock();
  });

  describe('an empty drawing (custom-waves.md REQ-an-empty-drawing-is-not-saved)', () => {
    it('is not saved, and loading that preset clears the drawing before it', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      Presets.save('plain', Presets.capture(bus));
      expect(Object.keys(Presets.load('plain')!).filter(isDrawPoint)).toEqual([]);
      bus.set(drawPointId('osc1', 4), 0.8);
      Presets.apply(bus, Presets.load('plain')!);
      expect(bus.ids().filter((id) => isDrawPoint(id) && bus.get(id) !== 0)).toEqual([]);
    });

    it('leaves an edited factory sound the user\'s own', () => {
      for (const name of FACTORY_NAMES) {
        const bus = new ParamBus();
        registerDefaults(bus);
        Presets.apply(bus, Presets.factory()[name]!);
        bus.set('filter.cutoff', bus.get('filter.cutoff') > 80 ? 61 : 97);
        Presets.save(name, Presets.capture(bus));
        expect(Presets.load(name)!['filter.cutoff'], name).toBe(bus.get('filter.cutoff'));
        expect(Presets.modified(), name).toContain(name);
      }
    });
  });

  describe('factory()', () => {
    it('exposes every built-in bank', () => {
      const f = Presets.factory();
      expect(Object.keys(f).sort()).toEqual(FACTORY_NAMES);
    });

    it('each bank carries the core synth params', () => {
      for (const snap of Object.values(Presets.factory())) {
        expect(snap['filter.cutoff']).toBeTypeOf('number');
        // The player's volume is not a sound's (REQ-a-preset-is-only-a-sound).
        expect(snap['master.volume']).toBeUndefined();
      }
    });

    // A typo'd id would be stored but silently do nothing; an out-of-range
    // value would be clamped, so the patch would not sound as authored.
    it('uses only registered param ids, with in-range values', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      for (const [name, snap] of Object.entries(Presets.factory())) {
        for (const [id, value] of Object.entries(snap)) {
          expect(bus.def(id), `${name}: unknown param '${id}'`).toBeDefined();
          bus.set(id, value);
          expect(bus.get(id), `${name}: '${id}' value ${value} clamped`).toBe(value);
        }
      }
    });

    // Factory presets set the FULL sound (REQ-a-factory-preset-sets-the-full-sound), so a bank file says
    // everything it means. Before presets.md v15's loader reset, a param missing
    // from one leaked the previous patch's value: load a GROWL patch after a SCREAM
    // one and it kept the wrong filter.
    it('sets the filter model, shape and keytrack in every bank', () => {
      for (const [name, snap] of Object.entries(Presets.factory())) {
        // mixer.level too: the bank's loudness lives there (output-loudness.md
        // REQ-factory-presets-sit-in-a-band), and PLAIN_VOICE states its 0 dB.
        for (const id of ['filter.model', 'filter.shape', 'filter.keytrack', 'mixer.level']) {
          expect(snap[id], `${name}: '${id}' missing`).toBeTypeOf('number');
        }
      }
    });

    // Same rule, the instance that actually slipped twice: `lfo.sync` shipped
    // in lfo v6 and never reached the banks, and `lfo2.*` would have repeated
    // it, when Presets.apply did not yet reset what a preset omits (presets.md
    // REQ-a-factory-preset-sets-the-full-sound, REQ-loading-a-preset-starts-from-the-default-sound).
    it('sets every param of both LFOs in every bank', () => {
      const ids = ['lfo', 'lfo2'].flatMap((p) =>
        ['rate', 'amount', 'wave', 'dest', 'sync'].map((k) => `${p}.${k}`));
      for (const [name, snap] of Object.entries(Presets.factory())) {
        for (const id of ids) {
          expect(snap[id], `${name}: '${id}' missing`).toBeTypeOf('number');
        }
      }
    });

    // The rule the two tests above are instances of, stated once. Every synth
    // FX `.on` is pinned unconditionally — the comment below has claimed this
    // was the convention since the tempo-lock work, but nothing enforced it, so
    // `fx.duck.on` was absent from all nineteen banks the day it shipped
    // (sidechain-ducking.md REQ-a-bypassed-ducker-costs-nothing, presets.md REQ-a-factory-preset-sets-the-full-sound).
    it('sets every synth-FX on flag in every bank', () => {
      for (const [name, snap] of Object.entries(Presets.factory())) {
        for (const fx of ['eq', 'dist', 'wah', 'phaser', 'flanger', 'chorus', 'delay', 'reverb', 'duck']) {
          expect(snap[`fx.${fx}.on`], `${name}: 'fx.${fx}.on' missing`).toBeTypeOf('number');
        }
      }
    });

    // The same rule for the FX tempo locks (tempo-lock.md REQ-sync-defaults-to-free). Scoped to the
    // banks that ENGAGE the effect, which is the existing convention here: a
    // bypassed effect's sub-params are inert, so only `fx.<name>.on` is pinned
    // unconditionally. An engaged one with no `.sync` would inherit whatever
    // division the previously loaded patch was locked to.
    // The arp joined the sound (arpeggiator.md REQ-the-arp-is-part-of-the-sound): its switch
    // is pinned in every bank, its four settings wherever a bank arms it.
    it('sets arp.on in every bank, and every arp setting where it is armed', () => {
      const banks = Object.entries(Presets.factory());
      for (const [name, snap] of banks) {
        expect(snap['arp.on'], `${name}: 'arp.on' missing`).toBeTypeOf('number');
        if (snap['arp.on'] !== 1) continue;
        for (const id of ['arp.pattern', 'arp.rate', 'arp.octaves', 'arp.gate']) {
          expect(snap[id], `${name}: '${id}' missing`).toBeTypeOf('number');
        }
      }
      expect(banks.some(([, snap]) => snap['arp.on'] === 1), 'no bank shows the arp off').toBe(true);
    });

    it('sets the tempo lock of every effect it engages, in every bank', () => {
      for (const [name, snap] of Object.entries(Presets.factory())) {
        for (const fx of ['wah', 'phaser', 'flanger', 'delay']) {
          if (snap[`fx.${fx}.on`] !== 1) continue;
          expect(snap[`fx.${fx}.sync`], `${name}: 'fx.${fx}.sync' missing`).toBeTypeOf('number');
        }
      }
    });

    // v14 (presets.md REQ-a-factory-preset-sets-the-full-sound): the same rule for the oscillators'
    // cross-modulation, sync and pulse widths, and the mod matrix — a showcase that
    // routes the filter envelope to `fm` would otherwise leave the route playing
    // under the next preset. Every row's source is pinned unconditionally; a row
    // that is ON pins what it routes, and a bank that engages sync pins its pitch.
    it('sets the oscillators\' cross-mod, sync, widths and every mod row in every bank', () => {
      const ids = [
        'osc1.fm', 'osc1.ring', 'osc2.sync', 'osc1.pulseWidth', 'osc2.pulseWidth', 'osc1.morph', 'osc2.morph',
        ...Array.from({ length: MOD_ROWS }, (_, n) => `mod.${n}.src`),
      ];
      for (const [name, snap] of Object.entries(Presets.factory())) {
        for (const id of ids) expect(snap[id], `${name}: '${id}' missing`).toBeTypeOf('number');
        if (snap['osc2.sync'] !== 0) {
          expect(snap['osc2.syncPitch'], `${name}: 'osc2.syncPitch' missing`).toBeTypeOf('number');
        }
        for (let n = 0; n < MOD_ROWS; n++) {
          if (snap[`mod.${n}.src`] === MOD_SRC.off) continue;
          for (const k of ['dst', 'amt']) {
            expect(snap[`mod.${n}.${k}`], `${name}: 'mod.${n}.${k}' missing`).toBeTypeOf('number');
          }
        }
      }
    });

    // The showcases (REQ-factory-presets-span-the-instrument-families, v14): each one
    // actually engages what it is there to show, so a later edit cannot quietly
    // turn one into a plain patch.
    it('the cross-mod and sync showcases engage what they show', () => {
      const f = Presets.factory();
      const routesTo = (name: string, dst: number) => Array.from({ length: MOD_ROWS }, (_, n) => n)
        .some((n) => f[name]![`mod.${n}.src`] !== MOD_SRC.off && f[name]![`mod.${n}.dst`] === dst);
      for (const name of ['tines', 'chime', 'growl']) {
        expect(f[name]!['osc1.fm'], name).toBeGreaterThan(0);
        expect(routesTo(name, MOD_DST.fm), `${name} routes to fm`).toBe(true);
      }
      expect(f['clang']!['osc1.ring']).toBeGreaterThan(0);
      expect(f['tear']!['osc2.sync']).toBe(1);
      expect(routesTo('tear', MOD_DST.sync), 'tear routes to sync').toBe(true);
    });

    it('the custom-wave showcases play a custom wave, two of them morphing (custom-waves.md)', () => {
      const f = Presets.factory();
      for (const name of ['frost', 'aria', 'pipes']) {
        expect(f[name]!['osc1.wave'], name).toBeGreaterThanOrEqual(FIRST_CUSTOM_WAVE);
      }
      for (const name of ['frost', 'aria']) {
        expect(f[name]!['osc1.morph'], name).toBeLessThan(1);
        expect(f[name]!['mod.0.dst'], name).toBe(MOD_DST.morph1);
      }
    });

    it('loading a plain bank after a showcase leaves no FM or route behind', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      Presets.apply(bus, Presets.factory()['tines']!);
      expect(bus.get('osc1.fm')).toBeGreaterThan(0);
      Presets.apply(bus, Presets.factory()['basic']!);
      expect(bus.get('osc1.fm')).toBe(0);
      for (let n = 0; n < MOD_ROWS; n++) expect(bus.get(`mod.${n}.src`)).toBe(MOD_SRC.off);
    });

    it('names at least one bank per filter model (filter-models.md: each model ships with a showcase)', () => {
      const models = new Set(Object.values(Presets.factory()).map((s) => s['filter.model']));
      FILTER_MODEL_LABELS.forEach((label, m) => expect(models, label).toContain(m));
    });
  });

  // ADR-006: presets are ParamBus snapshots that simply omit params they never
  // knew about, so a no-op default is the whole back-compat story.
  describe('params added after a preset was saved', () => {
    const legacy = () => {
      const snap = { ...Presets.factory()['basic']! };
      delete snap['filter.model'];
      delete snap['filter.shape'];
      delete snap['filter.keytrack'];
      return snap;
    };

    it('leave an older preset on GROWL, sounding unchanged', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      Presets.apply(bus, legacy());

      // Nothing in the file to restore them from, so they sit at their
      // registered defaults — which must reproduce the pre-existing sound, not
      // a "sensible" new one.
      expect(bus.get('filter.model')).toBe(0);
      expect(bus.get('filter.shape')).toBe(0);
      expect(bus.get('filter.keytrack')).toBe(0);
    });

    // presets.md REQ-loading-a-preset-starts-from-the-default-sound (v15). `restore` writes only the ids a
    // snapshot carries, so before v15 a preset that omitted a param inherited the
    // previous patch's value — a SCREAM filter, or `tines`' FM and its route. The
    // load now starts every omitted sound param from its no-op default, which is
    // how the preset sounded when it was saved.
    it('an older preset no longer inherits the previous patch', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      bus.set('filter.model', 1); // a SCREAM patch was loaded first
      Presets.apply(bus, legacy());
      expect(bus.get('filter.model')).toBe(0);

      Presets.apply(bus, Presets.factory()['tines']!);
      expect(bus.get('osc1.fm')).toBeGreaterThan(0);
      const older = { ...legacy() };
      for (const id of Object.keys(older)) {
        if (id.startsWith('osc1.fm') || id.startsWith('osc1.ring') || id.startsWith('mod.')) delete older[id];
      }
      Presets.apply(bus, older);
      expect(bus.get('osc1.fm')).toBe(0);
      for (let n = 0; n < MOD_ROWS; n++) expect(bus.get(`mod.${n}.src`)).toBe(MOD_SRC.off);
    });

    it('leaves the key and the master compressor where they are', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      bus.set('scale.root', 2);
      bus.set('scale.type', 2);
      bus.set('chord.voicing', 1);
      bus.set('fx.master.comp.makeup', 6);
      Presets.apply(bus, Presets.factory()['lead']!);
      expect(bus.get('scale.root')).toBe(2);
      expect(bus.get('scale.type')).toBe(2);
      expect(bus.get('chord.voicing')).toBe(1);
      expect(bus.get('fx.master.comp.makeup')).toBe(6);
    });

    it('resets the synth EQ curve: it is part of the sound', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      bus.set('fx.eq.on', 1);
      bus.set('fx.eq.b3', 9);
      Presets.apply(bus, Presets.factory()['lead']!);
      expect(bus.get('fx.eq.on')).toBe(0);
      expect(bus.get('fx.eq.b3')).toBe(bus.def('fx.eq.b3')!.default);
    });
  });

  describe('list()', () => {
    it('returns the factory names sorted when nothing is stored', () => {
      expect(Presets.list()).toEqual(FACTORY_NAMES);
    });

    it('merges the stored index with factory names, deduped and sorted', () => {
      localStorage.setItem(INDEX_KEY, JSON.stringify(['zed', 'basic', 'alpha']));
      expect(Presets.list()).toEqual(['alpha', 'zed', ...FACTORY_NAMES].sort());
    });

    it('survives a corrupt index key', () => {
      localStorage.setItem(INDEX_KEY, '{not json');
      expect(Presets.list()).toEqual(FACTORY_NAMES);
    });
  });

  describe('ensureFactoryPresets()', () => {
    it('seeds storage entries and the index for every factory bank', async () => {
      await Presets.ensureFactoryPresets();
      for (const name of Object.keys(Presets.factory())) {
        expect(localStorage.getItem(PREFIX + name)).not.toBeNull();
      }
      const index = JSON.parse(localStorage.getItem(INDEX_KEY)!) as string[];
      expect(index.sort()).toEqual(FACTORY_NAMES);
    });

    it('does not overwrite a customised factory entry', async () => {
      localStorage.setItem(PREFIX + 'bass', JSON.stringify({ 'filter.cutoff': 1 }));
      await Presets.ensureFactoryPresets();
      expect(JSON.parse(localStorage.getItem(PREFIX + 'bass')!)).toEqual({ 'filter.cutoff': 1 });
    });

    // presets.md REQ-an-older-factory-seed-is-refreshed: a stored slot that is the current bank
    // minus its newer keys is an older release's seed, so it is brought up to date;
    // one that differs on any value is somebody's sound and is kept.
    it('refreshes an older seed, and keeps an edit', async () => {
      const basic = Presets.factory()['basic']!;
      const older = { ...basic };
      delete older['osc1.fm'];
      delete older['mod.0.src'];
      localStorage.setItem(PREFIX + 'basic', JSON.stringify(older));
      const edited: Record<string, number> = { ...Presets.factory()['lead']!, 'filter.cutoff': 42 };
      delete edited['osc1.fm'];
      localStorage.setItem(PREFIX + 'lead', JSON.stringify(edited));

      await Presets.ensureFactoryPresets();
      expect(Presets.load('basic')).toEqual(basic);
      expect(Presets.modified()).not.toContain('basic');
      expect(Presets.load('lead')!['filter.cutoff']).toBe(42);
      expect(Presets.modified()).toContain('lead');
    });

    // Regression: a pick in the first moments, or a refresh the storage refused,
    // used to serve the stale seed — keytrack and every newer key back at their defaults.
    it('serves the current sound over an older seed before (or without) the refresh', () => {
      const ember = Presets.factory()['ember']!;
      const older = { ...ember };
      delete older['filter.keytrack'];
      localStorage.setItem(PREFIX + 'ember', JSON.stringify(older));
      // no ensureFactoryPresets(): the slot on disk is still the older seed
      expect(localStorage.getItem(PREFIX + 'ember')).toBe(JSON.stringify(older));
      expect(Presets.load('ember')).toEqual(ember);
      expect(Presets.modified()).not.toContain('ember');
    });

    // Regression: the release that moved the volume out of the sound swapped every
    // seed's master.volume for mixer.level, so no stored seed was a subset any more
    // and every returning player kept the old, unlevelled bank.
    it('refreshes a seed from before the volume left the sound', async () => {
      const pad = Presets.factory()['pad']!;
      const older: Record<string, number> = { ...pad, 'master.volume': 0.75 };
      delete older['mixer.level'];
      localStorage.setItem(PREFIX + 'pad', JSON.stringify(older));
      expect(Presets.load('pad')).toEqual(pad);
      await Presets.ensureFactoryPresets();
      expect(Presets.load('pad')).toEqual(pad);
      expect(Presets.modified()).not.toContain('pad');
    });

    // Regression (#306): v2.27's seeds hold every current key and the reverb size of
    // their day, so each read as the player's own edit and kept the longer tail.
    it('refreshes a seed from before a retune, and keeps an edit of one', async () => {
      const bank = Presets.factory();
      for (const [name, former] of Object.entries(RETUNED)) {
        const seed = { ...bank[name]!, ...former };
        expect(seed, name).not.toEqual(bank[name]); // the entry is a real retune
        localStorage.setItem(PREFIX + name, JSON.stringify(seed));
      }
      const edited = { ...bank['aria']!, ...RETUNED['aria']!, 'filter.cutoff': 42 };
      localStorage.setItem(PREFIX + 'aria', JSON.stringify(edited));

      expect(Presets.load('piano')).toEqual(bank['piano']); // before the rewrite too
      await Presets.ensureFactoryPresets();
      expect(JSON.parse(localStorage.getItem(PREFIX + 'piano')!)).toEqual(bank['piano']);
      expect(Presets.load('aria')).toEqual(edited);
      expect(Presets.modified()).toEqual(['aria']);
    });

    it('is idempotent — a second call adds nothing new', async () => {
      await Presets.ensureFactoryPresets();
      const after1 = localStorage.getItem(INDEX_KEY);
      await Presets.ensureFactoryPresets();
      expect(localStorage.getItem(INDEX_KEY)).toBe(after1);
    });
  });

  describe('save() / load()', () => {
    // untrusted-input.md REQ-a-name-finds-only-what-was-stored, regression #262
    it.each(['constructor', 'toString', '__proto__'])('"%s" is not a preset', async (name) => {
      await Presets.ready();
      expect(Presets.load(name)).toBeNull();
      expect(Presets.isOwnSound(name, '{"filter.cutoff":60}')).toBe(true);
    });

    it('round-trips a saved snapshot and indexes its name', () => {
      Presets.save('mine', { 'filter.cutoff': 70, 'master.volume': 0.5 });
      expect(Presets.load('mine')).toEqual({ 'filter.cutoff': 70, 'master.volume': 0.5 });
      const index = JSON.parse(localStorage.getItem(INDEX_KEY)!) as string[];
      expect(index).toContain('mine');
    });

    it('does not duplicate an existing name in the index', () => {
      Presets.save('mine', { 'filter.cutoff': 70 });
      Presets.save('mine', { 'filter.cutoff': 80 });
      const index = JSON.parse(localStorage.getItem(INDEX_KEY)!) as string[];
      expect(index.filter((n) => n === 'mine')).toHaveLength(1);
    });

    it('falls back to the factory snapshot when a factory name is not stored', () => {
      expect(Presets.load('bass')).toEqual(Presets.factory()['bass']);
    });

    it('returns null for an unknown, unstored name', () => {
      expect(Presets.load('nope')).toBeNull();
    });

    it('returns null when the stored JSON is malformed', () => {
      localStorage.setItem(PREFIX + 'broken', '{bad json');
      expect(Presets.load('broken')).toBeNull();
    });
  });

  describe('capture() / apply()', () => {
    it('capture delegates to bus.snapshot', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      bus.set('filter.cutoff', 77);
      const snap = Presets.capture(bus);
      expect(snap['filter.cutoff']).toBe(77);
    });

    it('apply restores a snapshot onto the bus', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      Presets.apply(bus, { 'filter.cutoff': 60, 'mixer.level': -3 });
      expect(bus.get('filter.cutoff')).toBe(60);
      expect(bus.get('mixer.level')).toBe(-3);
    });

    it('after apply, reset() returns a param to the preset value', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      Presets.apply(bus, { 'filter.cutoff': 60 });
      bus.set('filter.cutoff', 110); // user drags the knob
      bus.reset('filter.cutoff');    // double-tap
      expect(bus.get('filter.cutoff')).toBe(60);
    });

    it('a param the preset omits resets to the global default, not the preset', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      const def = bus.def('transport.bpm')!.default;
      Presets.apply(bus, { 'filter.cutoff': 60 }); // no transport.bpm
      bus.set('transport.bpm', 200);
      bus.reset('transport.bpm');
      expect(bus.get('transport.bpm')).toBe(def);
    });

    // Regression (presets.md REQ-a-preset-is-only-a-sound): capture took the whole
    // bus and apply restored every key, so loading a user preset put the tempo and
    // the machines back to how they were when it was saved.
    it('a preset is only a sound: capture keeps no song setting, apply ignores one', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      bus.set('transport.bpm', 120);
      bus.set('drum.on', 0);
      bus.set('master.volume', 0.5);
      bus.set('filter.cutoff', 70);
      const snap = Presets.capture(bus);
      expect(snap['filter.cutoff']).toBe(70);
      expect(snap['master.volume']).toBeUndefined();
      for (const id of Object.keys(snap)) {
        expect(/^(transport|seq|drum|sampler|motion|fx\.drum|fx\.sampler)\./.test(id), id).toBe(false);
      }
      // A file saved before the fix still carries them: they are ignored.
      bus.set('transport.bpm', 140);
      bus.set('drum.on', 1);
      bus.set('master.volume', 0.9);
      Presets.apply(bus, { ...snap, 'transport.bpm': 120, 'drum.on': 0, 'motion.on': 0, 'master.volume': 0.5 });
      expect(bus.get('transport.bpm')).toBe(140);
      expect(bus.get('drum.on')).toBe(1);
      expect(bus.get('master.volume')).toBe(0.9);
      expect(bus.get('filter.cutoff')).toBe(70);
    });

    // arpeggiator.md REQ-the-arp-is-part-of-the-sound: the arp is the sound's, so Save keeps
    // all five of its params whether or not it is armed, and a load restores them.
    it('a preset carries its arp, armed or not', () => {
      const ARP = { 'arp.pattern': 2, 'arp.rate': 1, 'arp.octaves': 3, 'arp.gate': 0.3 };
      for (const on of [0, 1]) {
        const bus = new ParamBus();
        registerDefaults(bus);
        for (const [id, v] of Object.entries({ ...ARP, 'arp.on': on })) bus.set(id, v);
        const snap = Presets.capture(bus);
        expect(snap).toMatchObject({ ...ARP, 'arp.on': on });

        bus.resetDefaults();
        expect(bus.get('arp.octaves')).toBe(1);
        Presets.apply(bus, snap);
        for (const [id, v] of Object.entries({ ...ARP, 'arp.on': on })) expect(bus.get(id), id).toBe(v);
      }
    });

    // The flip side, through REQ-loading-a-preset-starts-from-the-default-sound:
    // every preset saved before the arp joined the sound holds no arp key, and
    // loads with the arp off, as an effect it does not mention loads bypassed.
    it('a preset without arp settings switches the arp off', () => {
      const bus = new ParamBus();
      registerDefaults(bus);
      for (const [id, v] of Object.entries({
        'arp.on': 1, 'arp.pattern': 4, 'arp.rate': 3, 'arp.octaves': 4, 'arp.gate': 0.9,
      })) bus.set(id, v);
      Presets.apply(bus, { 'filter.cutoff': 70 });
      for (const id of ['arp.on', 'arp.pattern', 'arp.rate', 'arp.octaves', 'arp.gate']) {
        expect(bus.get(id), id).toBe(bus.def(id)!.default);
      }
      expect(bus.get('filter.cutoff')).toBe(70);
    });
  });
});

describe('Presets.modified() / entries() (presets.md REQ-modified-is-computed-not-tracked)', () => {
  beforeEach(() => {
    installLocalStorageMock();
  });

  it('an untouched factory install has nothing modified', async () => {
    await Presets.ensureFactoryPresets();
    expect(Presets.modified()).toEqual([]);
  });

  it('counts a user-made preset', async () => {
    await Presets.ensureFactoryPresets();
    Presets.save('MyLead', { 'filter.cutoff': 90 });
    expect(Presets.modified()).toEqual(['MyLead']);
  });

  it('counts an edited factory preset, and stops counting it once restored', async () => {
    await Presets.ensureFactoryPresets();
    const original = Presets.factory()['bass']!;
    Presets.save('bass', { ...original, 'filter.cutoff': 33 });
    expect(Presets.modified()).toContain('bass');

    Presets.save('bass', original);
    expect(Presets.modified()).not.toContain('bass');
  });

  it('is derived, not tracked — re-saving identical values is not a modification', async () => {
    await Presets.ensureFactoryPresets();
    Presets.save('pad', Presets.factory()['pad']!);
    expect(Presets.modified()).toEqual([]);
  });

  it('entries() returns snapshots for the named presets and skips unknown names', async () => {
    await Presets.ensureFactoryPresets();
    Presets.save('MyLead', { 'filter.cutoff': 90 });
    const out = Presets.entries(['MyLead', 'nope']);
    expect(Object.keys(out)).toEqual(['MyLead']);
    expect(out['MyLead']).toEqual({ 'filter.cutoff': 90 });
  });

  it('a bank export of the modified set carries exactly what the user made', async () => {
    await Presets.ensureFactoryPresets();
    Presets.save('MyLead', { 'filter.cutoff': 90 });
    Presets.save('bass', { ...Presets.factory()['bass']!, 'filter.drive': 2.9 });
    expect(Object.keys(Presets.entries(Presets.modified())).sort()).toEqual(['MyLead', 'bass']);
  });
});

// presets.md REQ-a-stored-preset-can-be-deleted.
describe('Presets.remove', () => {
  beforeEach(async () => {
    installLocalStorageMock();
    await Presets.ensureFactoryPresets();
  });

  it('deletes a user preset outright', () => {
    Presets.save('Mine', { 'filter.cutoff': 50 });
    expect(Presets.list()).toContain('Mine');
    Presets.remove('Mine');
    expect(Presets.list()).not.toContain('Mine');
    expect(Presets.load('Mine')).toBeNull();
  });

  it('reverts an edited factory preset to its factory sound', () => {
    const name = Object.keys(Presets.factory())[0]!;
    const factory = Presets.factory()[name]!;
    Presets.save(name, { ...factory, 'filter.cutoff': 12.5 });
    expect(Presets.modified()).toContain(name);
    Presets.remove(name);
    expect(Presets.list()).toContain(name);
    expect(Presets.load(name)).toEqual(factory);
    expect(Presets.modified()).not.toContain(name);
    expect(Presets.isFactory(name)).toBe(true);
    expect(Presets.isFactory('Mine')).toBe(false);
  });
});

// storage-failures.md REQ-seeding-never-fails-the-boot (regression): the seed runs at
// boot, before the UI, and a refused write used to stop the app at "failed to start".
describe('Presets.ensureFactoryPresets with storage that refuses', () => {
  const refuse = (name: string) => () => { throw new DOMException('refused', name); };

  it('does not throw when every write is refused (full quota), and the bank still loads', () => {
    installLocalStorageMock();
    vi.spyOn(localStorage, 'setItem').mockImplementation(refuse('QuotaExceededError'));
    expect(() => Presets.ensureFactoryPresets()).not.toThrow();
    for (const name of Object.keys(Presets.factory())) expect(Presets.load(name)).toEqual(Presets.factory()[name]);
    vi.restoreAllMocks();
  });

  it('does not throw when storage throws on every access (blocked)', () => {
    vi.stubGlobal('localStorage', {
      getItem: refuse('SecurityError'), setItem: refuse('SecurityError'), removeItem: refuse('SecurityError'),
      clear: refuse('SecurityError'), key: refuse('SecurityError'), get length(): number { throw new DOMException('refused', 'SecurityError'); },
    });
    expect(() => Presets.ensureFactoryPresets()).not.toThrow();
    const first = Object.keys(Presets.factory())[0]!;
    expect(Presets.load(first)).toEqual(Presets.factory()[first]);
    expect(Presets.list()).toEqual(expect.arrayContaining(Object.keys(Presets.factory())));
    vi.unstubAllGlobals();
  });
});

describe('an older preset keeps its level (presets.md REQ-an-older-preset-keeps-its-level)', () => {
  const offset = 40 * Math.log10(0.4 / 0.8);

  function applied(snap: Record<string, number>): ParamBus {
    const bus = new ParamBus();
    registerDefaults(bus);
    bus.set('master.volume', 0.7);
    Presets.apply(bus, snap);
    return bus;
  }

  it('turns the volume into mixer.level when Dirt is off, and never moves the player\'s volume', () => {
    const bus = applied({ 'filter.cutoff': 70, 'master.volume': 0.4 });
    expect(bus.get('mixer.level')).toBeCloseTo(offset, 1);
    expect(bus.get('fx.dist.level')).toBe(0);
    expect(bus.get('master.volume')).toBe(0.7);
  });

  it('turns it into Dirt\'s output LEVEL when Dirt is on, so the drive is kept', () => {
    const bus = applied({ 'fx.dist.on': 1, 'master.volume': 0.4 });
    expect(bus.get('fx.dist.level')).toBeCloseTo(offset, 1);
    expect(bus.get('mixer.level')).toBe(0);
  });

  it('leaves a preset that names a level, one at the default volume and one without a volume as they are', () => {
    const named = { 'master.volume': 0.4, 'mixer.level': 2 };
    expect(upgradePresetVolume(named)).toBe(named);
    const atDefault = { 'master.volume': 0.8 };
    expect(upgradePresetVolume(atDefault)).toBe(atDefault);
    const none = { 'filter.cutoff': 70 };
    expect(upgradePresetVolume(none)).toBe(none);
  });

  it('clamps a silent volume to the level\'s floor', () => {
    expect(upgradePresetVolume({ 'master.volume': 0 })['mixer.level']).toBe(-36);
    expect(upgradePresetVolume({ 'master.volume': 0, 'fx.dist.on': 1 })['fx.dist.level']).toBe(-24);
  });
});
