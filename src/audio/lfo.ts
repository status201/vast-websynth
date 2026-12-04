import type { ParamBus } from '../state/params';
import { rampTo, RAMP_MEDIUM } from './param-utils';
import { ModFeed } from './edges';
import { bindTempoLocked } from './tempo-bind';
import { clamp01 } from '../utils/math';
import { LFO_DEST_SCALE } from '../state/lfo-routing';
import { WAVE_TYPES, waveIndex } from './waves';


/**
 * The slice of `PwmDriver` an LFO is allowed to drive (oscillators.md REQ-set-periodic-wave-is-immediate).
 *
 * Structural rather than an import of the class, so `lfo.ts` pulls nothing from
 * `pwm.ts` and the existing `pwm.ts -> lfo.ts` dependency stays a one-way edge.
 */
export interface LfoPulseSink {
  setDest(src: number, d: number): void;
  setRate(src: number, hz: number): void;
  setWave(src: number, idx: number): void;
  setAmount(src: number, a: number): void;
}

export const enum LfoDest {
  Off = 0,
  Cutoff = 1,
  Pitch = 2,
  Amp = 3,
  Pulse = 4,
  Pan = 5,
  Shape = 6,
  /** The sync pair's slave pitch (oscillator-sync.md REQ-sync-is-a-modulation-destination). */
  Sync = 7,
}

/** Control-signal smoothing for the amplitude-domain outputs (lfo.md REQ-amplitude-destinations-are-smoothed).
 *  Linear Q = 0.5 is critically damped — a step settles without overshoot, so
 *  the smoothed depth never exceeds the depth that was asked for. Web Audio
 *  reads a lowpass Q in **dB**, so that 0.5 is written as its dB value: a bare
 *  `0.5` is linear ≈ 1.06, underdamped, and overshoots a step by ~19%. */
export const SMOOTH_HZ = 200;
export const SMOOTH_Q_DB = 20 * Math.log10(0.5);

/** The critically damped control-signal lowpass — the LFO's, and the
 *  sample-&-hold's (mod-matrix.md REQ-random-steps-are-smoothed). */
export function createControlSmoother(ctx: BaseAudioContext): BiquadFilterNode {
  const smooth = ctx.createBiquadFilter();
  smooth.type = 'lowpass';
  smooth.frequency.value = SMOOTH_HZ;
  smooth.Q.value = SMOOTH_Q_DB;
  return smooth;
}

/** One output: its gain, the destination that opens it, its full-scale depth, the params
 *  it reaches while open, and the depth it was last sent to. */
interface LfoOutput {
  readonly node: GainNode;
  readonly dest: LfoDest;
  readonly scale: number;
  readonly feed: ModFeed;
  depth: number;
}

/**
 * A global LFO. Exposes six pre-scaled output nodes: pitch (cents), cutoff
 * (semitones), amp (linear), pan (-1..1), shape (pole mix), sync (semitones),
 * scaled by `LFO_DEST_SCALE`. Only the active destination's gain is non-zero —
 * the others are silent and disconnected. Engine names the params each one drives
 * (`drive`): per voice the `pitchTargets()`, filter cutoffNote, tremolo gain, filter
 * shape and sync junction, and for pan the synth bus panner.
 *
 * `Engine` builds **two** of these (lfo.md REQ-there-are-two-lfos). Nothing here is shared or
 * static, and every output lands on a summing AudioParam, so two instances on
 * one destination simply add (REQ-duplicated-destinations-sum-and-stay-bounded). The single exception is `Pulse`, which is
 * a parameter write and has to be arbitrated — see `bind` and `PwmDriver`.
 *
 * `Pulse` is the fifth destination and has **no output node here**: a native
 * OscillatorNode has no width AudioParam to drive, so it is handled by
 * `PwmDriver` from a JS-side mirror of this shape (oscillators.md REQ-set-periodic-wave-is-immediate). Its
 * only effect on this class is that `update()` silences everything.
 *
 * `amp`, `pan` and `shape` are fed through a lowpass, `pitch` and `cutoff` are
 * not (lfo.md REQ-amplitude-destinations-are-smoothed/REQ-shape-destination-sweeps-the-pole-mix): on a square/saw waveform a stepped *gain* is a
 * click, while a stepped octave or filter jump is a musical event. `shape`
 * joins the smoothed group despite being frequency-domain in effect — it moves
 * filter *coefficients*, where a step is a click, not a musical event.
 */
export class LFO {
  readonly toPitch: GainNode;
  readonly toCutoff: GainNode;
  readonly toAmp: GainNode;
  readonly toPan: GainNode;
  readonly toShape: GainNode;
  /** Semitones into each voice's sync junction — inert until a pair is engaged. */
  readonly toSync: GainNode;
  /** Unit-amplitude tap for the mod matrix — see the constructor. */
  readonly modTap: GainNode;

  private readonly osc: OscillatorNode;
  /** Only the selected destination's gain is non-zero. `pulse` has no row: no node. */
  private readonly outputs: LfoOutput[] = [];

  /** The running rate in Hz — what the tempo-lock e2e reads instead of the
   *  private oscillator (lfo.md). */
  get rateHz(): number { return this.osc.frequency.value; }
  private amount = 0;
  private dest: LfoDest = LfoDest.Off;

  constructor(private readonly ctx: AudioContext) {
    this.osc = ctx.createOscillator();
    this.osc.type = 'sine';
    this.osc.frequency.value = 4;

    const silent = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      return g;
    };
    const output = (dest: LfoDest, scale: number): GainNode => {
      const node = silent();
      this.outputs.push({ node, dest, scale, feed: new ModFeed(node), depth: 0 });
      return node;
    };
    this.toPitch = output(LfoDest.Pitch, LFO_DEST_SCALE.pitch);
    this.toCutoff = output(LfoDest.Cutoff, LFO_DEST_SCALE.cutoff);
    this.toAmp = output(LfoDest.Amp, LFO_DEST_SCALE.amp);
    this.toPan = output(LfoDest.Pan, LFO_DEST_SCALE.pan);
    this.toShape = output(LfoDest.Shape, LFO_DEST_SCALE.shape);
    this.toSync = output(LfoDest.Sync, LFO_DEST_SCALE.sync);

    // Frequency-domain destinations: straight off the oscillator. Sync is one —
    // a stepped slave pitch is a timbre jump, the musical event, not a click.
    this.osc.connect(this.toPitch);
    this.osc.connect(this.toCutoff);
    this.osc.connect(this.toSync);

    // Amplitude-domain destinations: via the de-clicking lowpass.
    const smooth = createControlSmoother(ctx);
    this.osc.connect(smooth);
    smooth.connect(this.toAmp);
    smooth.connect(this.toPan);
    smooth.connect(this.toShape);

    // The mod matrix's tap: unit amplitude, ahead of this LFO's own `amount`, because
    // each matrix route carries its own depth (mod-matrix.md REQ-depth-is-in-the-destinations-unit). Taken from the
    // smoothed path so a square wave cannot click into an amplitude-domain
    // destination — at LFO rates the 200 Hz lowpass is otherwise transparent.
    this.modTap = ctx.createGain();
    this.modTap.gain.value = 1;
    smooth.connect(this.modTap);

    // Read all the time, silently: Chrome stops the clock of an oscillator nothing reads,
    // and a tempo-locked sweep would stall in every rest (lfo.md REQ-an-lfo-never-stops).
    const running = silent();
    smooth.connect(running);
    running.connect(ctx.destination);

    this.osc.start();
  }

  /**
   * Wire this LFO to its own `<prefix>.*` params — the house pattern (ADR-008,
   * as `Effect.bind(bus, prefix)`). Called once per LFO from
   * `Engine.subscribeParams()`, which necessarily runs after `init()` has built
   * the shared `PwmDriver`.
   *
   * `modWheelId` is passed for **LFO 1 only** (lfo.md REQ-the-mod-wheel-feeds-lfo-one-only): the wheel is a
   * performance gesture with one meaning, and opening a second unrelated
   * modulation with it would be one gesture with two outcomes (ADR-014 law 2).
   *
   * `src` is this LFO's index into the shared pulse driver. `dest` is subscribed
   * first so the driver knows who wants it before any rate/wave/amount arrives;
   * `subscribe` fires synchronously, so no tick can land mid-sequence.
   */
  bind(
    bus: ParamBus,
    prefix: string,
    pulse: LfoPulseSink | null,
    src: number,
    modWheelId?: string,
  ): void {
    const applyDest = (x: number): void => {
      this.setDest(x);
      pulse?.setDest(src, x);
    };
    const applyAmount = (): void => {
      const base = bus.get(`${prefix}.amount`);
      const a = modWheelId === undefined ? base : Math.min(1, base + bus.get(modWheelId));
      this.setAmount(a);
      pulse?.setAmount(src, a);
    };
    const applyWave = (x: number): void => {
      this.setWave(x);
      pulse?.setWave(src, x);
    };

    bus.subscribe(`${prefix}.dest`, applyDest);
    // Rate, tempo lock and BPM, in one place shared with the FX (tempo-lock.md
    // REQ-audio-resolves-the-lock-in-one-place). PWM rides the same effective rate (REQ-pulse-destination-sweeps-width/REQ-pulse-is-arbitrated), so it is driven
    // from the same callback rather than from a second subscription that could
    // disagree with this one.
    bindTempoLocked(bus, `${prefix}.rate`, `${prefix}.sync`, 'freq', (hz) => {
      this.setRate(hz);
      pulse?.setRate(src, hz);
    });
    bus.subscribe(`${prefix}.wave`, applyWave);
    bus.subscribe(`${prefix}.amount`, applyAmount);
    if (modWheelId !== undefined) bus.subscribe(modWheelId, applyAmount);
  }

  /**
   * Name the params destination `dest` reaches, at boot. They are connected only while
   * this LFO drives them (voice-render-cost.md REQ-an-unused-modulation-source-is-not-connected).
   */
  drive(dest: LfoDest, params: readonly AudioParam[]): void {
    this.outputs.find((o) => o.dest === dest)?.feed.add(params);
  }

  setRate(hz: number): void {
    rampTo(this.osc.frequency, hz, this.ctx, RAMP_MEDIUM);
  }

  setWave(idx: number): void {
    const t = WAVE_TYPES[waveIndex(idx)];
    if (t) this.osc.type = t;
  }

  setAmount(a: number): void {
    this.amount = clamp01(a);
    this.update();
  }

  setDest(d: number): void {
    this.dest = Math.round(d);
    this.update();
  }

  /** Open the selected destination at `amount` × its scale and close the rest. The
   *  depths are `LFO_DEST_SCALE`, the table the knob arcs are drawn from. Only a depth
   *  that moved is written: a disconnected output's timeline is never cleaned up. */
  private update(): void {
    for (const o of this.outputs) {
      const depth = this.dest === o.dest ? this.amount * o.scale : 0;
      if (depth === o.depth) continue;
      o.depth = depth;
      o.feed.set(depth > 0);
      rampTo(o.node.gain, depth, this.ctx, RAMP_MEDIUM);
    }
  }
}
