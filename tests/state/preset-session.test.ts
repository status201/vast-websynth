import { describe, it, expect } from 'vitest';
import { PresetSession, isPatchParam, patchSnapshot } from '../../src/state/preset-session';

describe('PresetSession', () => {
  // untrusted-input.md REQ-names-are-capped — the display backstop.
  it('shows at most 50 characters of a name, and pins the song under the same', () => {
    const s = new PresetSession();
    s.setActive('x'.repeat(80));
    expect(s.label).toBe('x'.repeat(50));
    s.setActiveSong('y'.repeat(80), {});
    expect(s.label).toBe('y'.repeat(50));
    expect(s.songSound!.name).toBe(s.label);
  });

  it('formats display with a dirty marker once edited', () => {
    const s = new PresetSession();
    s.setActive('basic');
    expect(s.display).toBe('basic');
    s.markDirty();
    expect(s.dirty).toBe(true);
    expect(s.display).toBe('basic *');
  });

  it('setActive clears the dirty flag', () => {
    const s = new PresetSession();
    s.setActive('basic');
    s.markDirty();
    s.setActive('pad');
    expect(s.dirty).toBe(false);
    expect(s.display).toBe('pad');
  });

  it('markDirty is idempotent and emits only on the first call', () => {
    const s = new PresetSession();
    s.setActive('basic');
    let emits = 0;
    s.subscribe(() => emits++); // immediate: 1
    s.markDirty();
    s.markDirty();
    s.markDirty();
    expect(emits).toBe(2); // immediate + one dirty transition
  });

  it('subscribe fires immediately and on every active/dirty change; unsubscribe stops it', () => {
    const s = new PresetSession();
    s.setActive('basic');
    const seen: string[] = [];
    const off = s.subscribe(() => seen.push(s.display));
    s.markDirty();
    s.setActive('pad');
    off();
    s.markDirty();
    expect(seen).toEqual(['basic', 'basic *', 'pad']);
  });

  it('display falls back to empty before any preset is set', () => {
    const s = new PresetSession();
    expect(s.display).toBe('');
    s.markDirty(); // no label yet → no spurious " *"
    expect(s.display).toBe('');
  });
});

// presets.md REQ-a-songs-sound-is-a-selectable-entry — a loaded song's sound stays selectable while presets are
// auditioned against it.
describe('PresetSession.songSound', () => {
  it('starts unpinned', () => {
    expect(new PresetSession().songSound).toBeNull();
  });

  it('setActiveSong pins the patch and labels the selector, clean', () => {
    const s = new PresetSession();
    s.setActive('basic');
    s.markDirty();
    s.setActiveSong('A Test Song', { 'filter.cutoff': 61 });
    expect(s.songSound).toEqual({ name: 'A Test Song', patch: { 'filter.cutoff': 61 } });
    expect(s.display).toBe('A Test Song');
    expect(s.dirty).toBe(false);
  });

  it('selecting a preset does not unpin the song being compared against', () => {
    const s = new PresetSession();
    s.setActiveSong('A Test Song', { 'filter.cutoff': 61 });
    s.setActive('lead');
    expect(s.display).toBe('lead');
    expect(s.songSound?.name).toBe('A Test Song'); // still reachable — the point of REQ-a-songs-sound-is-a-selectable-entry
  });

  it('a second song replaces the pin rather than accumulating history', () => {
    const s = new PresetSession();
    s.setActiveSong('A Test Song', { 'filter.cutoff': 61 });
    s.setActiveSong('Another Test Song', { 'filter.cutoff': 80 });
    expect(s.songSound).toEqual({ name: 'Another Test Song', patch: { 'filter.cutoff': 80 } });
  });

  it('emits so the selector can rebuild its options', () => {
    const s = new PresetSession();
    const seen: (string | null)[] = [];
    s.subscribe(() => seen.push(s.songSound?.name ?? null));
    s.setActiveSong('A Test Song', {});
    expect(seen).toEqual([null, 'A Test Song']);
  });
});

describe('patchSnapshot', () => {
  it('keeps the patch and drops the song-level machines', () => {
    const snap = {
      'filter.cutoff': 61, 'osc1.wave': 2, 'fx.reverb.mix': 0.3, 'master.volume': 0.8,
      'transport.bpm': 138, 'drum.t0.pan': -0.3, 'seq.on': 1, 'fx.drum.delay.on': 1,
      'master.modWheel': 0.5,
    };
    // The master volume is the player's, not the sound's (presets.md REQ-a-preset-is-only-a-sound).
    expect(patchSnapshot(snap)).toEqual({
      'filter.cutoff': 61, 'osc1.wave': 2, 'fx.reverb.mix': 0.3,
    });
  });

  it('agrees with isPatchParam id for id, so the marker and the pin cannot diverge', () => {
    const snap = { 'filter.cutoff': 61, 'transport.bpm': 138, 'lfo.rate': 4, 'arp.on': 1 };
    for (const id of Object.keys(snap)) {
      expect(id in patchSnapshot(snap), id).toBe(isPatchParam(id));
    }
  });

  it('does not mutate or alias its input', () => {
    const snap = { 'filter.cutoff': 61, 'transport.bpm': 138 };
    const out = patchSnapshot(snap);
    out['filter.cutoff'] = 99;
    expect(snap['filter.cutoff']).toBe(61);
    expect(snap['transport.bpm']).toBe(138);
  });
});

describe('isPatchParam', () => {
  it('treats synth voice + synth FX + arp + the sound level as patch edits', () => {
    for (const id of [
      'osc1.wave', 'sub.level', 'unison.voices', 'analog.drift', 'mixer.glide',
      'voicing.mode', 'filter.cutoff', 'env.amp.attack', 'lfo.rate',
      'fx.dist.on', 'fx.reverb.mix', 'mixer.level',
      // The arp is part of a sound (arpeggiator.md REQ-the-arp-is-part-of-the-sound).
      'arp.on', 'arp.pattern', 'arp.rate', 'arp.octaves', 'arp.gate',
    ]) {
      expect(isPatchParam(id), id).toBe(true);
    }
  });

  it('excludes song-level machines and transient performance params', () => {
    for (const id of [
      'transport.bpm', 'seq.on', 'drum.t0.vol', 'sampler.master',
      'fx.drum.delay.on', 'fx.sampler.reverb.mix',
      'master.pitchBend', 'master.modWheel', 'macro.a', 'macro.b', 'fx.djfilter', 'keyboard.transpose', 'master.volume',
    ]) {
      expect(isPatchParam(id), id).toBe(false);
    }
  });

  it('excludes the motion sequencer, so a preset cannot switch it off (meter.md REQ-motion-joins-the-non-patch-prefixes)', () => {
    // `motion.` was missing from the prefix list: loading a sound reapplied
    // `motion.on` = 0 from the patch defaults and silently killed a song's
    // automation. It is a song-level machine like seq/drum/sampler.
    // The lane mutes too (motion-lane-mute.md REQ-each-motion-lane-has-its-own-mute).
    for (const id of ['motion.on', 'motion.mute', 'motion.slide', 'motion.t0.slide',
      'motion.len', 'motion.rate', 'motion.xy.mute', 'motion.t0.mute', 'motion.t3.mute']) {
      expect(isPatchParam(id), id).toBe(false);
    }
  });

  // presets.md REQ-a-preset-is-only-a-sound (v18): Save and load already left these
  // out, while the dirty marker and the song pin still counted them.
  it('excludes the key and the master compressor, which belong to the song and the master', () => {
    for (const id of ['scale.root', 'scale.type', 'chord.voicing', 'fx.master.comp.on']) {
      expect(isPatchParam(id), id).toBe(false);
    }
  });

  it('excludes every meter param, so a preset cannot change the meter (meter.md REQ-meter-is-two-bus-scalars)', () => {
    for (const id of ['transport.beats', 'transport.beatUnit',
      'seq.len', 'seq.rate', 'drum.len', 'drum.rate', 'sampler.len', 'sampler.rate']) {
      expect(isPatchParam(id), id).toBe(false);
    }
  });
});

// midi-input.md REQ-cc11-is-expression — a performance control, never part of a sound.
describe('master.expression is not a patch param', () => {
  it('is excluded from presets like the mod wheel', () => {
    expect(isPatchParam('master.expression')).toBe(false);
    expect(patchSnapshot({ 'master.expression': 0.3, 'mixer.level': -2 })).toEqual({ 'mixer.level': -2 });
  });
});
