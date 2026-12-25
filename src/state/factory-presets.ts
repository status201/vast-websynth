import type { FactoryBank, Snapshot } from './preset';
import { MOD_SRC, MOD_DST } from './mod-routing';
import { DRAW_WAVE, drawPointId, type DrawOsc } from './osc-waves';
import { BASIC_PRESET, PLAIN_VOICE } from './preset-basic';

/**
 * The factory bank's sounds, off the boot path: `Presets.ready()` imports this
 * module once, after boot (presets.md REQ-the-factory-bank-loads-after-boot).
 * Its keys are `FACTORY_NAMES` in `preset.ts`, in the same order — a test pins
 * the two together.
 */

/** A smooth drawn cycle from its first half, in thousandths: the second half mirrors it. */
const drawing = (osc: DrawOsc, half: readonly number[]): Snapshot => Object.fromEntries([
  [`${osc}.drawEdge`, 0],
  ...[...half, ...half.map((v) => -v).reverse()].map((v, i) => [drawPointId(osc, i), v / 1000]),
]);

/**
 * What a retuned value was when it last shipped, per sound. A returning player's
 * stored seed holds these, and is told from an edit by them (presets.md
 * REQ-an-older-factory-seed-is-refreshed). Here: the reverb sizes before ADR-041.
 */
export const RETUNED: FactoryBank = {
  piano: { 'fx.reverb.size': 0.35 },
  b3: { 'fx.reverb.size': 0.3 },
  bells: { 'fx.reverb.size': 0.8 },
  breath: { 'fx.reverb.size': 0.6 },
  prism: { 'fx.reverb.size': 0.6 },
  chime: { 'fx.reverb.size': 0.8 },
  clang: { 'fx.reverb.size': 0.6 },
  summer: { 'fx.reverb.size': 0.8 },
  frost: { 'fx.reverb.size': 0.8 },
  aria: { 'fx.reverb.size': 0.85 },
};

// Every factory preset sets the FULL sound — all osc/sub/unison/drift/mixer/
// glide/filter/env/LFO params plus every synth-FX `.on` flag, most of them through
// PLAIN_VOICE — so switching between presets never leaks a param from the previous
// patch (REQ-a-factory-preset-sets-the-full-sound).
export const FACTORY: FactoryBank = {
  basic: BASIC_PRESET,
  bass: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 0.8,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': -7, 'osc2.level': 0.4,
    'filter.cutoff': 72, 'filter.resonance': 1.6, 'filter.drive': 1.5, 'filter.envAmount': 30,
    'env.amp.attack': 0.002, 'env.amp.decay': 0.3, 'env.amp.sustain': 0.6, 'env.amp.release': 0.2,
    'env.fil.attack': 0.002, 'env.fil.decay': 0.18, 'env.fil.sustain': 0.0, 'env.fil.release': 0.2,
    'lfo.rate': 2, 'lfo.dest': 1,
    'fx.dist.on': 1, 'fx.dist.drive': 0.45, 'fx.dist.tone': 2500, 'fx.dist.mix': 0.5, 'fx.dist.level': -11,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
  },
  lead: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.detune': -7, 'osc1.level': 0.7,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 11, 'osc2.level': 0.6,
    'mixer.glide': 0.05,
    'filter.cutoff': 105, 'filter.resonance': 0.9, 'filter.drive': 1.3, 'filter.envAmount': 12,
    'env.amp.attack': 0.01, 'env.amp.decay': 0.3, 'env.amp.sustain': 0.85, 'env.amp.release': 0.3,
    'env.fil.attack': 0.01, 'env.fil.decay': 0.4, 'env.fil.sustain': 0.5, 'env.fil.release': 0.3,
    'lfo.rate': 5.5, 'lfo.amount': 0.2, 'lfo.dest': 2,
    'fx.delay.on': 1, 'fx.delay.time': 0.28, 'fx.delay.feedback': 0.35, 'fx.delay.mix': 0.25, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.2,
    'mixer.level': 3,
  },
  pad: {
    ...PLAIN_VOICE,
    'osc1.wave': 0, 'osc1.detune': -5, 'osc1.level': 0.6,
    'osc2.wave': 1, 'osc2.octave': 1, 'osc2.detune': 5, 'osc2.level': 0.6,
    'mixer.noise': 0.05,
    'filter.cutoff': 85, 'filter.resonance': 0.4, 'filter.drive': 1.0, 'filter.envAmount': 6,
    'env.amp.attack': 1.5, 'env.amp.decay': 1.0, 'env.amp.sustain': 1.0, 'env.amp.release': 2.5,
    'env.fil.attack': 1.0, 'env.fil.decay': 1.0, 'env.fil.sustain': 0.7, 'env.fil.release': 2.0,
    'lfo.rate': 0.3, 'lfo.amount': 0.3, 'lfo.dest': 1,
    'fx.phaser.on': 1, 'fx.phaser.rate': 0.2, 'fx.phaser.depth': 0.6, 'fx.phaser.feedback': 0.3, 'fx.phaser.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.9, 'fx.reverb.damp': 0.3, 'fx.reverb.mix': 0.5,
    'mixer.level': 6,
  },
  pluck: {
    ...PLAIN_VOICE,
    'osc1.wave': 3, 'osc1.level': 0.7,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 5, 'osc2.level': 0.3,
    'mixer.noise': 0.1,
    'filter.cutoff': 95, 'filter.resonance': 1.8, 'filter.drive': 1.2, 'filter.envAmount': 36,
    'env.amp.attack': 0.001, 'env.amp.decay': 0.18, 'env.amp.sustain': 0.0, 'env.amp.release': 0.25,
    'env.fil.decay': 0.12, 'env.fil.sustain': 0.0, 'env.fil.release': 0.2,
    'fx.delay.on': 1, 'fx.delay.time': 0.22, 'fx.delay.feedback': 0.45, 'fx.delay.mix': 0.3, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.4, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.25,
    'mixer.level': 13.5,
  },
  wobble: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 0.7,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': 9, 'osc2.level': 0.5,
    'filter.cutoff': 70, 'filter.resonance': 2.6, 'filter.drive': 2.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.005, 'env.amp.decay': 0.4, 'env.amp.sustain': 1.0, 'env.amp.release': 0.3,
    'env.fil.attack': 0.005, 'env.fil.decay': 0.4, 'env.fil.sustain': 0, 'env.fil.release': 0.2,
    'lfo.rate': 3.0, 'lfo.amount': 0.9, 'lfo.dest': 1,
    'fx.dist.on': 1, 'fx.dist.drive': 0.5, 'fx.dist.tone': 2200, 'fx.dist.mix': 0.6, 'fx.dist.level': -13,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
  },
  // Basses — acoustic, electric, DnB reese, 303 acid.
  upright: {
    ...PLAIN_VOICE,
    'osc1.wave': 1, 'osc1.octave': -1, 'osc1.level': 0.8,
    'osc2.wave': 0, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0.5,
    'analog.drift': 0.05,
    'mixer.noise': 0.04, 'mixer.glide': 0.04, 'glide.mode': 2,
    'filter.cutoff': 64, 'filter.resonance': 0.3, 'filter.drive': 1.4, 'filter.envAmount': 14,
    'env.amp.attack': 0.003, 'env.amp.decay': 1.2, 'env.amp.sustain': 0.3, 'env.amp.release': 0.25,
    'env.fil.decay': 0.25, 'env.fil.sustain': 0, 'env.fil.release': 0.3,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
    'mixer.level': 5,
  },
  pbass: {
    ...PLAIN_VOICE,
    'osc1.wave': 1, 'osc1.octave': -1, 'osc1.level': 0.8,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0.3,
    'mixer.noise': 0.02,
    'filter.cutoff': 74, 'filter.resonance': 0.5, 'filter.drive': 1.8, 'filter.envAmount': 18,
    'env.amp.attack': 0.002, 'env.amp.decay': 0.7, 'env.amp.sustain': 0.5, 'env.amp.release': 0.12,
    'env.fil.decay': 0.15, 'env.fil.sustain': 0.1, 'env.fil.release': 0.2,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
    'mixer.level': 2,
  },
  reese: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.detune': -14, 'osc1.level': 0.7,
    'osc2.wave': 2, 'osc2.octave': -1, 'osc2.detune': 14, 'osc2.level': 0.7,
    'sub.level': 0.5,
    'unison.voices': 2, 'unison.detune': 22, 'analog.drift': 0.1,
    'filter.cutoff': 58, 'filter.resonance': 0.7, 'filter.drive': 2.2, 'filter.envAmount': 0,
    'env.amp.attack': 0.004, 'env.amp.decay': 0.3, 'env.amp.sustain': 1.0, 'env.amp.release': 0.15,
    'env.fil.attack': 0.005, 'env.fil.decay': 0.3, 'env.fil.sustain': 1.0, 'env.fil.release': 0.3,
    'lfo.rate': 2, 'lfo.dest': 1,
    'fx.dist.on': 1, 'fx.dist.drive': 0.4, 'fx.dist.tone': 1800, 'fx.dist.mix': 0.45, 'fx.dist.level': -10.5,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
  },
  // The acid line, on the ACID diode ladder (acid-filter.md): one saw an octave
  // down, mono with a legato slide, so a tied step glides. The cutoff sits low
  // and a short, deep filter envelope does the talking; RESO squelches without
  // whistling (self-oscillation starts near 3.9). An accent is a loud note: it
  // opens the filter further (VEL) and drives it harder (velocity -> DRIVE), the
  // classic bark. The ladder thins the bass as it resonates, so the drive and an
  // OVERDRIVE after it bring the level back; a dotted-eighth ping-pong echo.
  acid: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 1,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0,
    'mixer.glide': 0.06, 'glide.mode': 2,
    'filter.model': 4, 'filter.cutoff': 47, 'filter.resonance': 3.45, 'filter.drive': 2.4,
    'filter.envAmount': 42, 'filter.keytrack': 0.25, 'filter.velAmount': 0.55,
    'env.amp.attack': 0.001, 'env.amp.decay': 0.4, 'env.amp.sustain': 0.7, 'env.amp.release': 0.04,
    'env.fil.attack': 0.001, 'env.fil.decay': 0.19, 'env.fil.sustain': 0, 'env.fil.release': 0.1,
    'mod.0.src': MOD_SRC.velocity, 'mod.0.dst': MOD_DST.drive, 'mod.0.amt': 0.4,
    'fx.dist.on': 1, 'fx.dist.type': 1, 'fx.dist.drive': 0.6, 'fx.dist.tone': 3600, 'fx.dist.mix': 0.55, 'fx.dist.level': -6,
    // 1/8 D (SYNC_LABELS)
    'fx.delay.on': 1, 'fx.delay.type': 1, 'fx.delay.sync': 11, 'fx.delay.time': 0.35,
    'fx.delay.feedback': 0.32, 'fx.delay.mix': 0.16,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
  },

  // Keys — acoustic piano, electric piano, tonewheel organ, bells.
  piano: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.detune': -3, 'osc1.level': 0.55,
    'osc2.wave': 1, 'osc2.octave': 1, 'osc2.detune': 3, 'osc2.level': 0.35,
    'mixer.noise': 0.02,
    'filter.cutoff': 100, 'filter.resonance': 0.15, 'filter.drive': 1.0, 'filter.envAmount': 24,
    'env.amp.attack': 0.001, 'env.amp.decay': 3.0, 'env.amp.sustain': 0, 'env.amp.release': 0.3,
    'env.fil.decay': 0.9, 'env.fil.sustain': 0.1, 'env.fil.release': 0.4,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.25, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.12,
    'mixer.level': 4.5,
  },
  rhodes: {
    ...PLAIN_VOICE,
    'osc1.wave': 0, 'osc1.level': 0.8,
    'osc2.wave': 1, 'osc2.octave': 1, 'osc2.detune': 4, 'osc2.level': 0.16,
    'filter.cutoff': 90, 'filter.resonance': 0.2, 'filter.drive': 1.0, 'filter.envAmount': 22,
    'env.amp.attack': 0.001, 'env.amp.decay': 2.2, 'env.amp.sustain': 0, 'env.amp.release': 0.35,
    'env.fil.decay': 0.5, 'env.fil.sustain': 0.12, 'env.fil.release': 0.3,
    // Suitcase amp: its "vibrato" is a stereo auto-pan (LFO 1, 1/8), under a
    // light 1/16 tremolo (LFO 2). Both follow the tempo.
    'lfo.amount': 0.8, 'lfo.dest': 5, 'lfo.sync': 10,
    'lfo2.amount': 0.1, 'lfo2.dest': 3, 'lfo2.sync': 13,
    // The bark: a hard note opens the filter further and drives it harder, so
    // the saturation's harmonics ring through on the strike and mellow after.
    'filter.velAmount': 0.6,
    'mod.0.src': MOD_SRC.velocity, 'mod.0.dst': MOD_DST.drive, 'mod.0.amt': 0.35,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.4, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.15,
    'mixer.level': -6.5,
  },
  b3: {
    ...PLAIN_VOICE,
    'osc1.wave': 0, 'osc1.level': 0.8,
    'osc2.wave': 0, 'osc2.octave': 1, 'osc2.detune': 0, 'osc2.level': 0.45,
    'sub.level': 0.6,
    'mixer.noise': 0.02,
    'filter.cutoff': 112, 'filter.resonance': 0.1, 'filter.drive': 1.5, 'filter.envAmount': 0,
    'env.amp.attack': 0.003, 'env.amp.decay': 0.05, 'env.amp.sustain': 1.0, 'env.amp.release': 0.02,
    'env.fil.decay': 0.2, 'env.fil.sustain': 1.0, 'env.fil.release': 0.1,
    'lfo.rate': 6.8, 'lfo.amount': 0.02, 'lfo.dest': 2,
    'fx.wah.on': 1, 'fx.wah.rate': 6.8, 'fx.wah.depth': 0.01, 'fx.wah.q': 4, 'fx.wah.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.25, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.12,
    'mixer.level': -11.5,
  },
  bells: {
    ...PLAIN_VOICE,
    'osc1.wave': 0, 'osc1.level': 0.7,
    'osc2.wave': 0, 'osc2.octave': 2, 'osc2.detune': 5, 'osc2.level': 0.35,
    'filter.cutoff': 110, 'filter.resonance': 0.6, 'filter.drive': 1.0, 'filter.envAmount': 10,
    'env.amp.attack': 0.001, 'env.amp.decay': 2.8, 'env.amp.sustain': 0, 'env.amp.release': 1.5,
    'env.fil.decay': 1.5, 'env.fil.sustain': 0, 'env.fil.release': 1.0,
    'fx.delay.on': 1, 'fx.delay.time': 0.42, 'fx.delay.feedback': 0.45, 'fx.delay.mix': 0.28, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.25, 'fx.reverb.mix': 0.4,
    'mixer.level': 7.5,
  },
  // Ensemble/poly — string machine, synth brass.
  solina: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.detune': -6, 'osc1.level': 0.6,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 6, 'osc2.level': 0.6,
    'unison.voices': 3, 'unison.detune': 16, 'analog.drift': 0.2,
    'filter.cutoff': 96, 'filter.resonance': 0.2, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.3, 'env.amp.decay': 0.5, 'env.amp.sustain': 0.85, 'env.amp.release': 0.9,
    'env.fil.attack': 0.2, 'env.fil.decay': 0.5, 'env.fil.sustain': 0.6, 'env.fil.release': 0.6,
    'lfo.rate': 5.5, 'lfo.amount': 0.03, 'lfo.dest': 2,
    'fx.phaser.on': 1, 'fx.phaser.rate': 0.3, 'fx.phaser.depth': 0.5, 'fx.phaser.feedback': 0.3, 'fx.phaser.mix': 0.35, 'fx.phaser.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.7, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.3,
    'mixer.level': 3.5,
  },
  brass: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.level': 0.75,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 8, 'osc2.level': 0.55,
    'unison.voices': 2, 'analog.drift': 0.1,
    'filter.cutoff': 76, 'filter.resonance': 0.4, 'filter.drive': 1.8, 'filter.envAmount': 26,
    'env.amp.attack': 0.04, 'env.amp.decay': 0.2, 'env.amp.sustain': 0.9, 'env.amp.release': 0.25,
    'env.fil.attack': 0.06, 'env.fil.decay': 0.25, 'env.fil.sustain': 0.55, 'env.fil.release': 0.25,
    'lfo.rate': 5, 'lfo.amount': 0.01, 'lfo.dest': 2,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.15,
    'mixer.level': -5.5,
  },

  // ---- SCREAM filter showcases (filter-models.md) ----
  // Each one leans on something the GROWL model cannot do. Flip the FILTER
  // model switch to GROWL on any of these to hear what it is buying.

  // The headline: an acid line at near-self-oscillating resonance that keeps
  // its bottom end. Under GROWL the same settings hollow the note out.
  ember: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 0.85,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0,
    'sub.level': 0.25,
    'mixer.glide': 0.05, 'glide.mode': 2,
    'filter.cutoff': 56, 'filter.resonance': 3.8, 'filter.drive': 1.6, 'filter.envAmount': 34,
    'filter.model': 1, 'filter.keytrack': 0.35,
    'env.amp.attack': 0.001, 'env.amp.decay': 0.28, 'env.amp.sustain': 0.55, 'env.amp.release': 0.09,
    'env.fil.decay': 0.24, 'env.fil.sustain': 0, 'env.fil.release': 0.2,
    'fx.delay.on': 1, 'fx.delay.time': 0.375, 'fx.delay.feedback': 0.35, 'fx.delay.mix': 0.18, 'fx.delay.sync': 0,
    'fx.reverb.on': 0,
    'mixer.level': -1.5, 'voicing.mode': 0,
  },

  // A band-pass pad with the LFO sweeping SHAPE, so the filter *type* breathes
  // between hollow and open. No low-pass-only filter can make this movement.
  vellum: {
    ...PLAIN_VOICE,
    'osc1.wave': 1, 'osc1.detune': -6, 'osc1.level': 0.6,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 6, 'osc2.level': 0.5,
    'sub.level': 0.2,
    'unison.voices': 2, 'unison.detune': 16, 'analog.drift': 0.15,
    'mixer.noise': 0.04,
    'filter.cutoff': 82, 'filter.resonance': 1.4, 'filter.drive': 1.0, 'filter.envAmount': 8,
    'filter.model': 1, 'filter.shape': 0.62, 'filter.keytrack': 0.2,
    'env.amp.attack': 1.2, 'env.amp.decay': 1.0, 'env.amp.sustain': 1.0, 'env.amp.release': 2.2,
    'env.fil.attack': 0.9, 'env.fil.decay': 1.2, 'env.fil.sustain': 0.7, 'env.fil.release': 1.8,
    'lfo.rate': 0.18, 'lfo.amount': 0.5, 'lfo.dest': 6,
    'fx.delay.on': 1, 'fx.delay.time': 0.5, 'fx.delay.feedback': 0.3, 'fx.delay.mix': 0.2, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.9, 'fx.reverb.damp': 0.35, 'fx.reverb.mix': 0.45,
    'mixer.level': 6,
  },

  // The SVF showcase (svf-filter.md): a 2-pole pad whose MODE the LFO walks back
  // and forth through the notch, so the hole in the spectrum sweeps like a slow
  // phaser while the body stays. A ladder has no notch to walk; flip the model
  // to GROWL to hear the movement stop.
  hollow: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.detune': -5, 'osc1.level': 0.6,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 7, 'osc2.level': 0.5,
    'unison.voices': 2, 'unison.detune': 14, 'analog.drift': 0.1,
    'filter.cutoff': 84, 'filter.resonance': 1.8, 'filter.drive': 1.2, 'filter.envAmount': 6,
    'filter.model': 2, 'filter.shape': 0.5, 'filter.keytrack': 0.3,
    'env.amp.attack': 0.4, 'env.amp.decay': 0.8, 'env.amp.sustain': 0.9, 'env.amp.release': 1.4,
    'env.fil.attack': 0.3, 'env.fil.decay': 1.0, 'env.fil.sustain': 0.6, 'env.fil.release': 1.2,
    'lfo.rate': 0.22, 'lfo.amount': 0.35, 'lfo.dest': 6,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.7, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.3,
    'mixer.level': -1.5,
  },

  // The RASP showcase (rasp-filter.md): a mono lead with the HPF raised towards
  // the cutoff, so the pair is a nasal band-pass, and RESO high enough that the
  // clipped feedback rasps on every filter-envelope strike. Drop HPF to OFF for
  // the plain 2-pole underneath; push RESO the last tenth and it whistles.
  rasp: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.level': 0.75,
    'osc2.wave': 3, 'osc2.octave': 0, 'osc2.detune': 5, 'osc2.level': 0.35,
    'analog.drift': 0.08,
    'mixer.glide': 0.06, 'glide.mode': 2,
    'filter.cutoff': 66, 'filter.resonance': 3.4, 'filter.drive': 2.2, 'filter.envAmount': 30,
    'filter.model': 3, 'filter.shape': 0.45, 'filter.keytrack': 0.5,
    'env.amp.attack': 0.004, 'env.amp.decay': 0.4, 'env.amp.sustain': 0.75, 'env.amp.release': 0.2,
    'env.fil.attack': 0.005, 'env.fil.decay': 0.35, 'env.fil.sustain': 0.3, 'env.fil.release': 0.25,
    'fx.delay.on': 1, 'fx.delay.time': 0.3, 'fx.delay.feedback': 0.25, 'fx.delay.mix': 0.15, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.4, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.12,
    'mixer.level': -1, 'voicing.mode': 0,
  },

  // The ACID showcase (acid-filter.md): one saw, mono with a legato slide, RESO
  // high and a snappy filter envelope, velocity standing in for the accent. The
  // coupled ladder thins the bass as the resonance squelches; flip to GROWL on
  // the same line to hear the body come back and the squelch go round.
  squelch: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 0.8,
    'osc2.wave': 2, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0,
    'analog.drift': 0.05,
    'mixer.glide': 0.08, 'glide.mode': 2,
    'filter.cutoff': 58, 'filter.resonance': 3.5, 'filter.drive': 1.6, 'filter.envAmount': 36,
    'filter.model': 4, 'filter.keytrack': 0.3, 'filter.velAmount': 0.35,
    'env.amp.attack': 0.002, 'env.amp.decay': 0.3, 'env.amp.sustain': 0.6, 'env.amp.release': 0.08,
    'env.fil.attack': 0.002, 'env.fil.decay': 0.22, 'env.fil.sustain': 0, 'env.fil.release': 0.15,
    'fx.delay.on': 1, 'fx.delay.time': 0.375, 'fx.delay.feedback': 0.3, 'fx.delay.mix': 0.15, 'fx.delay.sync': 0,
    'fx.reverb.on': 0,
    'mixer.level': 8, 'voicing.mode': 0,
  },

  // The FORMANT showcase (formant-filter.md): two saws through the vowel bank at
  // SHIFT 0, the LFO walking VOWEL slowly back and forth so the pad sings
  // "a-e-i-o-u". The formants do not track the keys, as a voice's do not.
  vox: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.detune': -4, 'osc1.level': 0.65,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 4, 'osc2.level': 0.5,
    'unison.voices': 2, 'unison.detune': 10, 'analog.drift': 0.1,
    'filter.cutoff': 90, 'filter.resonance': 1.6, 'filter.drive': 1.2, 'filter.envAmount': 0,
    'filter.model': 5, 'filter.shape': 0.5,
    'env.amp.attack': 0.25, 'env.amp.decay': 0.6, 'env.amp.sustain': 0.9, 'env.amp.release': 1.2,
    'env.fil.attack': 0.01, 'env.fil.decay': 0.5, 'env.fil.sustain': 0.5, 'env.fil.release': 0.8,
    'lfo.rate': 0.35, 'lfo.amount': 0.5, 'lfo.dest': 6,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.3,
    'mixer.level': -6,
  },

  // The COMB showcase (comb-filter.md): mostly noise, tuned by the comb. CUTOFF at
  // C4 with KEYTRK at 100 % puts its pitch on the played note, so breath becomes a
  // pitched, flute-like voice; a little triangle gives it a core. Turn DAMP down
  // for a metallic pipe, FDBK up for a whistle.
  breath: {
    ...PLAIN_VOICE,
    'osc1.wave': 1, 'osc1.level': 0.2,
    'osc2.wave': 1, 'osc2.octave': 0, 'osc2.detune': 0, 'osc2.level': 0,
    'mixer.noise': 0.6, 'analog.drift': 0.05,
    'filter.cutoff': 60, 'filter.resonance': 3.8, 'filter.drive': 1.2, 'filter.envAmount': 0,
    'filter.model': 6, 'filter.shape': 0.45, 'filter.keytrack': 1,
    'env.amp.attack': 0.08, 'env.amp.decay': 0.3, 'env.amp.sustain': 0.85, 'env.amp.release': 0.5,
    'env.fil.attack': 0.01, 'env.fil.decay': 0.4, 'env.fil.sustain': 0.5, 'env.fil.release': 0.5,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.25,
    'mixer.level': -9.5,
  },

  // The DUAL showcase (svf-filter.md): a mono bass between the two band-pass
  // routings, the LFO walking ROUTE slowly so the two peaks move, RESO and DRIVE
  // pushed until the clipped peaks grind. Turn ROUTE to LP-LP for a plain steep
  // low-pass; push RESO past half and the feedback joins in.
  tank: {
    ...PLAIN_VOICE,
    'osc1.wave': 2, 'osc1.octave': -1, 'osc1.level': 0.8,
    'osc2.wave': 3, 'osc2.octave': -1, 'osc2.detune': -6, 'osc2.level': 0.45,
    'sub.level': 0.2,
    'mixer.glide': 0.04, 'glide.mode': 2,
    'filter.cutoff': 66, 'filter.resonance': 3.2, 'filter.drive': 2.8, 'filter.envAmount': 24,
    'filter.model': 7, 'filter.shape': 0.55, 'filter.keytrack': 0.3,
    'env.amp.attack': 0.003, 'env.amp.decay': 0.4, 'env.amp.sustain': 0.7, 'env.amp.release': 0.15,
    'env.fil.attack': 0.003, 'env.fil.decay': 0.3, 'env.fil.sustain': 0.25, 'env.fil.release': 0.2,
    'lfo.rate': 0.5, 'lfo.amount': 0.25, 'lfo.dest': 6,
    'fx.reverb.on': 0,
    'mixer.level': -1, 'voicing.mode': 0,
  },

  // High-pass: the bass is gone, so what is left is all attack and glass. Full
  // key tracking keeps it equally thin the whole way up the keyboard.
  prism: {
    ...PLAIN_VOICE,
    'osc1.wave': 3, 'osc1.level': 0.7,
    'osc2.wave': 2, 'osc2.octave': 1, 'osc2.detune': 4, 'osc2.level': 0.35,
    'analog.drift': 0.05,
    'mixer.noise': 0.06,
    'filter.cutoff': 78, 'filter.resonance': 2.2, 'filter.drive': 1.2, 'filter.envAmount': 30,
    'filter.model': 1, 'filter.shape': 1, 'filter.keytrack': 0.8,
    'env.amp.attack': 0.002, 'env.amp.decay': 0.5, 'env.amp.sustain': 0.15, 'env.amp.release': 0.4,
    'env.fil.decay': 0.28, 'env.fil.sustain': 0, 'env.fil.release': 0.3,
    'fx.delay.on': 1, 'fx.delay.time': 0.28, 'fx.delay.feedback': 0.32, 'fx.delay.mix': 0.28, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.3,
    'mixer.level': 12,
  },
  // Cross-modulation and sync showcases (presets.md REQ-factory-presets-span-the-instrument-families, v14).
  // Each leans on something the plain oscillators cannot do, and its A/B is one
  // knob to 0. The filter envelope drives the FM index or the sync sweep through
  // the mod matrix, so `filter.envAmount` stays small where it would also sweep
  // the cutoff over the same strike.

  // An FM electric piano: a sine carrier with the filter envelope on `fm`,
  // bright on the strike and mellowing as it rings.
  tines: {
    ...PLAIN_VOICE,
    // FM electric piano: OSC 1 is a silent sine modulator at 1:1, the strike is
    // the index jumping and decaying (filter env -> fm), velocity adds bark.
    'osc1.wave': 0, 'osc1.level': 0,
    'osc2.wave': 0, 'osc2.octave': 0, 'osc2.detune': 0, 'osc2.level': 0.8,
    'osc1.fm': 0.35,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.fm, 'mod.0.amt': 0.28,
    'mod.1.src': MOD_SRC.velocity, 'mod.1.dst': MOD_DST.fm, 'mod.1.amt': 0.12,
    'filter.cutoff': 118, 'filter.resonance': 0.1, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.001, 'env.amp.decay': 2.6, 'env.amp.sustain': 0, 'env.amp.release': 0.45,
    'env.fil.decay': 0.9, 'env.fil.sustain': 0.08, 'env.fil.release': 0.4,
    'lfo.rate': 4.5, 'lfo.amount': 0.25, 'lfo.dest': 3,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.45, 'fx.reverb.damp': 0.5, 'fx.reverb.mix': 0.18,
    'mixer.level': 2.5,
  },
  // An FM bell. OSC 2 sits off the octave, so the sidebands are inharmonic,
  // and they fade slower than the strike.
  chime: {
    ...PLAIN_VOICE,
    // FM bell: the carrier sits two octaves up and 50 cents flat, so the
    // sidebands land between the harmonics. The index fades faster than the
    // ring, so the clang mellows into a purer tail; a quiet OSC 1 marks the pitch.
    'osc1.wave': 0, 'osc1.level': 0.12,
    'osc2.wave': 0, 'osc2.octave': 2, 'osc2.detune': -50, 'osc2.level': 0.6,
    'osc1.fm': 0.4,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.fm, 'mod.0.amt': 0.28,
    'filter.cutoff': 125, 'filter.resonance': 0.1, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.001, 'env.amp.decay': 4.0, 'env.amp.sustain': 0, 'env.amp.release': 2.5,
    'env.fil.decay': 1.2, 'env.fil.sustain': 0, 'env.fil.release': 1.2,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.3, 'fx.reverb.mix': 0.35,
    'mixer.level': 3.5,
  },
  // An FM bass with a fast index decay and a mono glide.
  growl: {
    ...PLAIN_VOICE,
    // FM bass: a triangle carrier under a sine modulator at 1:1, a fast index
    // decay for the snarl, OSC 1 audible for weight, mono with legato glide.
    'osc1.wave': 0, 'osc1.octave': -1, 'osc1.level': 0.35,
    'osc2.wave': 1, 'osc2.octave': -1, 'osc2.detune': 0, 'osc2.level': 0.7,
    'osc1.fm': 1.2,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.fm, 'mod.0.amt': 0.35,
    'mixer.glide': 0.04, 'glide.mode': 2,
    'filter.cutoff': 96, 'filter.resonance': 0.8, 'filter.drive': 2.0, 'filter.envAmount': 12,
    'env.amp.attack': 0.002, 'env.amp.decay': 0.4, 'env.amp.sustain': 0.7, 'env.amp.release': 0.12,
    'env.fil.decay': 0.25, 'env.fil.sustain': 0.15, 'env.fil.release': 0.15,
    'fx.dist.on': 1, 'fx.dist.drive': 0.3, 'fx.dist.tone': 3000, 'fx.dist.mix': 0.35, 'fx.dist.level': -8,
    'fx.reverb.on': 0,
    'voicing.mode': 0,
  },
  // Ring mod of a sine and a detuned triangle: metal, with the sub carrying the pitch.
  clang: {
    ...PLAIN_VOICE,
    // Ring mod: a sine times a triangle an octave and 37 cents up, alone in the
    // mix (both LEVELs at 0), so every partial is a sum or a difference. The
    // sub carries the pitch the ring product hides.
    'osc1.wave': 0, 'osc1.level': 0,
    'osc2.wave': 1, 'osc2.octave': 1, 'osc2.detune': 37, 'osc2.level': 0,
    'osc1.ring': 0.8,
    'sub.level': 0.3,
    'filter.cutoff': 110, 'filter.resonance': 0.3, 'filter.drive': 1.0, 'filter.envAmount': 10,
    'env.amp.attack': 0.001, 'env.amp.decay': 1.4, 'env.amp.sustain': 0.15, 'env.amp.release': 0.6,
    'env.fil.decay': 0.6, 'env.fil.sustain': 0.2, 'env.fil.release': 0.5,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.35, 'fx.reverb.mix': 0.25,
    'mixer.level': 4,
  },
  // The hard-sync lead: the filter envelope sweeps `sync`, and a touch of FM
  // inside the pair adds bite.
  tear: {
    ...PLAIN_VOICE,
    // Hard-sync lead: saw synced to saw, the filter envelope sweeping `sync` on
    // every note, LFO 2 drifting it slowly, and a touch of FM inside the pair.
    'osc1.wave': 2, 'osc1.level': 0.15,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 0, 'osc2.level': 0.6,
    'osc2.sync': 1, 'osc2.syncPitch': 10,
    'osc1.fm': 0.4,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.sync, 'mod.0.amt': 0.45,
    'analog.drift': 0.05,
    'mixer.glide': 0.03, 'glide.mode': 2,
    'filter.cutoff': 100, 'filter.resonance': 0.6, 'filter.drive': 1.8, 'filter.envAmount': 14,
    'env.amp.attack': 0.003, 'env.amp.decay': 0.3, 'env.amp.sustain': 0.85, 'env.amp.release': 0.25,
    'env.fil.attack': 0.005, 'env.fil.decay': 0.7, 'env.fil.sustain': 0.25, 'env.fil.release': 0.3,
    'lfo2.rate': 0.3, 'lfo2.amount': 0.15, 'lfo2.dest': 7,
    'fx.delay.on': 1, 'fx.delay.time': 0.32, 'fx.delay.feedback': 0.3, 'fx.delay.mix': 0.2, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.15,
    'mixer.level': 6.5, 'voicing.mode': 0,
  },
  summer: {
    ...PLAIN_VOICE,
    // ARP 2600-style lead: one saw, mono, a slow glide that is always on (the
    // one-pole lag reads like the 2600's portamento), and a long wet tail — the
    // SPACE ECHO's spring at full CHAR on a short time, into a big reverb.
    'osc1.wave': 2, 'osc1.level': 0.75,
    'osc2.wave': 2, 'osc2.octave': 0, 'osc2.detune': 0, 'osc2.level': 0,
    'analog.drift': 0.15,
    'mixer.glide': 0.25, 'glide.mode': 1,
    'filter.cutoff': 88, 'filter.resonance': 0.4, 'filter.drive': 1.2, 'filter.envAmount': 8,
    'filter.keytrack': 0.5,
    'env.amp.attack': 0.015, 'env.amp.decay': 0.3, 'env.amp.sustain': 1, 'env.amp.release': 0.35,
    'env.fil.attack': 0.02, 'env.fil.decay': 0.8, 'env.fil.sustain': 0.6, 'env.fil.release': 0.35,
    // Vibrato staged for the solo: LFO 1 aimed at pitch, its amount left at 0.
    'lfo.rate': 5.5, 'lfo.dest': 2,
    'fx.delay.on': 1, 'fx.delay.type': 4, 'fx.delay.char': 1, 'fx.delay.time': 0.08,
    'fx.delay.feedback': 0.1, 'fx.delay.mix': 0.25, 'fx.delay.sync': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.55, 'fx.reverb.mix': 0.32,
    'voicing.mode': 0,
    'mixer.level': 11,
  },
  // The arp showcase (arpeggiator.md REQ-the-arp-is-part-of-the-sound): it loads armed, so
  // holding a chord scatters its notes at random over two octaves in short 16ths.
  cascade: {
    ...PLAIN_VOICE,
    // A bright pluck: saw plus a quiet square an octave up, a resonant filter
    // snapped open by a short envelope, and next to no sustain, so each arp note
    // is a separate pluck. A ping-pong echo on the dotted 1/8, its stereo spread at
    // full CHAR, throws each one across the field into a cascade.
    'osc1.wave': 2, 'osc1.level': 0.7,
    'osc2.wave': 3, 'osc2.octave': 1, 'osc2.detune': 6, 'osc2.level': 0.25,
    'filter.cutoff': 80, 'filter.resonance': 1.4, 'filter.drive': 1.2, 'filter.envAmount': 34,
    'env.amp.attack': 0.001, 'env.amp.decay': 0.22, 'env.amp.sustain': 0.1, 'env.amp.release': 0.18,
    'env.fil.decay': 0.14, 'env.fil.sustain': 0.0, 'env.fil.release': 0.15,
    'fx.delay.on': 1, 'fx.delay.type': 1, 'fx.delay.char': 1,
    'fx.delay.time': 0.375, 'fx.delay.sync': 11, 'fx.delay.feedback': 0.35, 'fx.delay.mix': 0.25,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.5, 'fx.reverb.damp': 0.45, 'fx.reverb.mix': 0.2,
    'arp.on': 1, 'arp.pattern': 3, 'arp.rate': 2, 'arp.octaves': 2, 'arp.gate': 0.1,
    'mixer.level': 16,
  },
  // The custom waves' showcases (custom-waves.md): each is played on its MORPH knobs.
  // A struck bell shape whose partials melt into a sine as it rings.
  frost: {
    ...PLAIN_VOICE,
    'osc1.wave': 6, 'osc1.morph': 0.05, 'osc1.level': 0.95,
    'osc2.wave': 6, 'osc2.octave': 1, 'osc2.detune': 6, 'osc2.level': 0.4, 'osc2.morph': 0.05,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.morph1, 'mod.0.amt': 0.8,
    'mod.1.src': MOD_SRC.filEnv, 'mod.1.dst': MOD_DST.morph2, 'mod.1.amt': 0.6,
    'filter.cutoff': 122, 'filter.resonance': 0.1, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.001, 'env.amp.decay': 2.4, 'env.amp.sustain': 0, 'env.amp.release': 1.4,
    'env.fil.decay': 0.9, 'env.fil.sustain': 0, 'env.fil.release': 0.9,
    'fx.delay.on': 1, 'fx.delay.time': 0.375, 'fx.delay.sync': 11, 'fx.delay.feedback': 0.3, 'fx.delay.mix': 0.18,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.35, 'fx.reverb.mix': 0.32,
    'mixer.level': 5.5,
  },
  // A choir pad: two vowel shapes opening from a hum, breathing on LFO 2.
  aria: {
    ...PLAIN_VOICE,
    'osc1.wave': 5, 'osc1.detune': -6, 'osc1.level': 0.65, 'osc1.morph': 0.3,
    'osc2.wave': 5, 'osc2.octave': 0, 'osc2.detune': 7, 'osc2.level': 0.6, 'osc2.morph': 0.3,
    'mod.0.src': MOD_SRC.filEnv, 'mod.0.dst': MOD_DST.morph1, 'mod.0.amt': 0.55,
    'mod.1.src': MOD_SRC.filEnv, 'mod.1.dst': MOD_DST.morph2, 'mod.1.amt': 0.55,
    'mod.2.src': MOD_SRC.lfo2, 'mod.2.dst': MOD_DST.morph2, 'mod.2.amt': 0.15,
    'analog.drift': 0.15, 'mixer.noise': 0.01,
    'filter.cutoff': 104, 'filter.resonance': 0.2, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.5, 'env.amp.decay': 0.8, 'env.amp.sustain': 0.9, 'env.amp.release': 1.4,
    'env.fil.attack': 1.2, 'env.fil.decay': 1.5, 'env.fil.sustain': 0.7, 'env.fil.release': 1.2,
    'lfo.rate': 5, 'lfo.amount': 0.06, 'lfo.dest': 2,
    'lfo2.rate': 0.2, 'lfo2.amount': 0,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.75, 'fx.reverb.damp': 0.4, 'fx.reverb.mix': 0.38,
    'mixer.level': 5,
  },
  // A church organ: a drawn drawbar cycle and a drawn reed, with no envelope to speak
  // of, in a big room. Both are drawings, so the wave editor opens on them.
  pipes: {
    ...PLAIN_VOICE,
    'osc1.wave': DRAW_WAVE, 'osc1.level': 0.7,
    ...drawing('osc1', [479, 1000, 871, 686, 694, 547, 213, 119, 295, 324, 184, 218, 303, 29, -368, -251]),
    'osc2.wave': DRAW_WAVE, 'osc2.octave': 0, 'osc2.detune': 4, 'osc2.level': 0.3,
    ...drawing('osc2', [720, 1000, 438, 48, 139, 341, 354, 307, 280, 302, 269, 155, 78, 283, 558, 401]),
    'sub.level': 0.3,
    'filter.cutoff': 112, 'filter.resonance': 0.1, 'filter.drive': 1.0, 'filter.envAmount': 0,
    'env.amp.attack': 0.03, 'env.amp.decay': 0.1, 'env.amp.sustain': 1, 'env.amp.release': 0.18,
    'env.fil.decay': 0.1, 'env.fil.sustain': 1, 'env.fil.release': 0.2,
    'fx.reverb.on': 1, 'fx.reverb.size': 0.9, 'fx.reverb.damp': 0.45, 'fx.reverb.mix': 0.35,
    
  },
};
