import type { Snapshot } from './preset';
import { MOD_ROWS, MOD_SRC } from './mod-routing';

/**
 * The part of the factory bank the boot path needs (presets.md
 * REQ-the-factory-bank-loads-after-boot): every bank's starting point, and the
 * `basic` sound main.ts applies before the UI mounts. The rest of the bank is
 * `factory-presets.ts`, loaded after boot.
 */

/**
 * Every bank's starting point, spread first and then overridden (presets.md
 * REQ-a-factory-preset-sets-the-full-sound, v14). Spreading it makes every bank the full sound while
 * each one lists only what defines it, so a bank file stands on its own. (Since
 * v15 `Presets.apply` also resets what a preset omits, which is what protects
 * user presets; this keeps the factory banks explicit.)
 *
 * Two kinds of entry:
 * - **Off**: the oscillators' cross-modulation, sync and pulse widths, every
 *   mod-matrix row, every effect but the reverb. These are the params that slipped
 *   through one at a time before the loader reset; a route to `fm` left playing
 *   under the next preset was the loudest case.
 * - **Shared**: what at least half the banks already set to the same value (no
 *   sub, one unison voice, both LFOs parked). Factored out when the five
 *   cross-mod showcases pushed the entry chunk over its ceiling — resolved banks
 *   are identical to the spelled-out ones.
 *
 * `fx.reverb.on` stays in every bank: most have it on, but an effect that is on
 * by default would switch on, unasked, in a bank that forgot it. `osc2.syncPitch` and a row's `dst`/`amt` are inert while sync or the row is
 * off, so only a bank that engages them sets them.
 */
export const PLAIN_VOICE: Snapshot = {
  // Off
  'osc1.pulseWidth': 0.5, 'osc2.pulseWidth': 0.5,
  'osc1.fm': 0, 'osc1.ring': 0, 'osc2.sync': 0, 'osc1.morph': 1, 'osc2.morph': 1,
  ...Object.fromEntries(Array.from({ length: MOD_ROWS }, (_, n) => [`mod.${n}.src`, MOD_SRC.off])),
  'fx.eq.on': 0, 'fx.dist.on': 0, 'fx.wah.on': 0, 'fx.phaser.on': 0, 'fx.flanger.on': 0, 'fx.chorus.on': 0,
  'fx.delay.on': 0, 'fx.duck.on': 0,
  // The arp is part of a sound (arpeggiator.md REQ-the-arp-is-part-of-the-sound): off in
  // every bank but one that arms it, which then sets its four settings too.
  'arp.on': 0,
  // Shared
  'osc1.octave': 0, 'osc1.detune': 0,
  'sub.wave': 0, 'sub.octave': -1, 'sub.level': 0,
  'unison.voices': 1, 'unison.detune': 12, 'analog.drift': 0,
  'mixer.noise': 0, 'mixer.glide': 0, 'glide.mode': 1,
  'filter.model': 0, 'filter.shape': 0, 'filter.keytrack': 0,
  'env.fil.attack': 0.001,
  'lfo.rate': 4, 'lfo.amount': 0, 'lfo.wave': 0, 'lfo.dest': 0, 'lfo.sync': 0,
  'lfo2.rate': 4, 'lfo2.amount': 0, 'lfo2.wave': 0, 'lfo2.dest': 0, 'lfo2.sync': 0,
  'voicing.mode': 1,
};

/** The boot patch — the factory `basic` sound (presets.md REQ-the-factory-bank-loads-after-boot). */
export const BASIC_PRESET: Snapshot = {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.level': 0.7,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 7, 'osc2.level': 0.5,
    'filter.cutoff': 95, 'filter.resonance': 0.6, 'filter.drive': 1.2, 'filter.envAmount': 20,
    'env.amp.attack': 0.005, 'env.amp.decay': 0.2, 'env.amp.sustain': 0.8, 'env.amp.release': 0.4,
    'env.fil.attack': 0.005, 'env.fil.decay': 0.5, 'env.fil.sustain': 0.2, 'env.fil.release': 0.4,
    'fx.reverb.on': 0,
    'master.volume': 0.8,

};
