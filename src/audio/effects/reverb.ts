import { WrappedEffect, bindBypassMix, butterworth } from './effect';
import { rampTo, RAMP_MEDIUM, MUTE_SETTLE_MS, afterFadeMs } from '../param-utils';
import { glideTo } from '../frequency-line';
import type { ParamBus } from '../../state/params';

/** The tail lengths (seconds) at sizes 0, 25, 50, 75 and 100%. */
export const IR_ANCHORS = [0.4, 0.8, 1.5, 2.5, 4.0];

/** Equal-ratio steps from one anchor to the next. */
const STEPS_PER_ANCHOR = 4;

/**
 * Every selectable tail length, shortest → longest: no step is more than a fifth
 * longer than the one before (effects.md REQ-the-reverb-size-moves-in-small-steps).
 */
export const IR_SECONDS: readonly number[] = Array.from(
  { length: (IR_ANCHORS.length - 1) * STEPS_PER_ANCHOR + 1 },
  (_, i) => {
    const from = IR_ANCHORS[Math.floor(i / STEPS_PER_ANCHOR)]!;
    const to = IR_ANCHORS[Math.ceil(i / STEPS_PER_ANCHOR)]!;
    return from * (to / from) ** ((i % STEPS_PER_ANCHOR) / STEPS_PER_ANCHOR);
  },
);

/** The tail length a 0..1 `size` plays, before a perf tier's cap. */
export function irSeconds(size: number): number {
  const last = IR_SECONDS.length - 1;
  return IR_SECONDS[Math.max(0, Math.min(last, Math.round(size * last)))]!;
}

/** How long the effect's own output is ducked around an IR swap (effects.md REQ-a-reverb-size-change-ducks). */
const IR_SWAP_MUTE_MS = MUTE_SETTLE_MS;

/** The least time from one swap's start to the next (REQ-a-reverb-swaps-at-most-four-times-a-second). */
const SWAP_SPACING_MS = 250;

/**
 * Process-wide IR cache (runtime-performance.md REQ-boot-cost-matches-the-request/REQ-immutable-artefacts-are-shared). An IR is a pure
 * function of (sampleRate, duration) and a `ConvolverNode` only ever *reads* its
 * buffer, so the three chains that each own a Reverb — synth, drum, sampler —
 * share one bank instead of generating identical noise three times over.
 *
 * Generation is also **lazy**: only a size that lands in a convolver is built. Before
 * this, each Reverb rendered all five up front in the Engine constructor —
 * 9.2 s of stereo noise per instance, 2.65 M samples and ~10.6 MB across the
 * three, synchronously, on the boot path, for sizes most sessions never touch.
 * The comment this replaces was right that re-rendering on a knob *drag* is too
 * slow to do live; caching keeps that true after the first touch of each size.
 */
const irCache = new Map<string, AudioBuffer>();

function irFor(ctx: AudioContext, durationSec: number): AudioBuffer {
  const key = `${ctx.sampleRate}|${durationSec}`;
  let buf = irCache.get(key);
  if (!buf) {
    buf = generateIR(ctx, durationSec, 2);
    irCache.set(key, buf);
  }
  return buf;
}

/**
 * Algorithmic-feel reverb built on a ConvolverNode with a procedurally
 * generated impulse response. `size` selects from a small bank of IRs, each
 * generated once on first use and shared across every Reverb (see `irCache`).
 */
export class Reverb extends WrappedEffect {
  private readonly convolver: ConvolverNode;
  private readonly damp: BiquadFilterNode;
  /** Longest tail this instance may use; weak perf tiers shorten it. */
  private readonly maxIrS: number;
  /** The tail the convolver holds, in seconds. Null until the reverb is first
   *  switched on (REQ-a-reverb-prepares-its-ir-on-first-use). */
  private heldS: number | null = null;
  /** The tail last asked for. A swap reads it after the writing turn, so the latest wins. */
  private targetS: number;
  /** A swap is under way, or the spacing after one is running; its end reads `targetS`. */
  private swapping = false;
  private bypassed = true;

  constructor(ctx: AudioContext, opts?: { maxIrS?: number }) {
    super(ctx, 0.25);

    this.convolver = ctx.createConvolver();
    this.damp = butterworth(ctx, 'lowpass', 8000);

    // Weak perf tiers cap the IR *durations*, never the bank size, so
    // irSeconds' 0..1 → length mapping and preset values keep their meaning
    // (performance-mode.md REQ-weak-tier-reduces-fx-cost). The cap is part of the cache key, so tiers
    // with different caps never share a buffer.
    this.maxIrS = opts?.maxIrS ?? 4;
    this.targetS = this.tailFor(0.5); // until `bind` writes the param's own size
    // No IR yet (effects.md REQ-a-reverb-prepares-its-ir-on-first-use): assigning
    // `convolver.buffer` prepares the convolution kernel synchronously, 12-34 ms
    // a time, and three chains each did it at boot for reverbs that may never
    // be switched on. A convolver with no buffer outputs silence.

    this.wrap.processedIn.connect(this.convolver).connect(this.damp).connect(this.wrap.processedOut);
  }

  /** The tail `size` plays on this tier. */
  private tailFor(size: number): number {
    return Math.min(irSeconds(size), this.maxIrS);
  }

  setMix(m: number): void { this.wrap.setMix(m); }

  /** The first switch-on builds and assigns the IR the size asks for, once the
   *  writing turn is over: a load writes `.on` before `.size`. Nothing has rung
   *  yet, so it needs no duck. */
  override setBypass(b: boolean): void {
    this.bypassed = b;
    super.setBypass(b);
    if (b || this.heldS !== null) return;
    window.setTimeout(() => {
      if (this.bypassed || this.heldS !== null) return;
      this.convolver.buffer = irFor(this.ctx, this.targetS);
      this.heldS = this.targetS;
    }, 0);
  }

  /**
   * A convolver is FIR: one IR length of silence in and it holds nothing of what
   * came before (effects.md REQ-a-bypassed-effect-drains-before-disconnect). `maxIrS` is this tier's cap, so it bounds
   * every IR in the bank.
   */
  protected override drainSeconds(): number { return this.maxIrS; }

  /**
   * Assigning `convolver.buffer` resets the node, severing whatever tail it was
   * ringing — audible when a song load changes the size under a tail still
   * sounding (effects.md REQ-a-reverb-size-change-ducks). So the swap goes
   * through the mute-then-edit idiom `ModMatrix.patch` uses: duck this effect's
   * own output, swap once it is inaudible, ramp back. A write that lands on the
   * step already held is completely free.
   */
  setSize(v: number): void {
    this.targetS = this.tailFor(v);
    // Never switched on: nothing has rung and there is no IR to swap, so the
    // size is only recorded (REQ-a-reverb-prepares-its-ir-on-first-use).
    if (this.heldS === null) return;
    this.swapIfMoved();
  }

  /**
   * Start a swap, unless one is under way: that one looks again when its spacing
   * ends (REQ-a-reverb-swaps-at-most-four-times-a-second). The size is read once
   * the writing turn is over, so of a song load's two writes (default, then the
   * song's) the second wins, and nothing is built for the first.
   *
   * Build, then duck, then assign: the build and the assignment each block the main
   * thread, so they are kept in tasks of their own, a mute window apart.
   */
  private swapIfMoved(): void {
    if (this.swapping || this.targetS === this.heldS) return;
    this.swapping = true;
    window.setTimeout(() => {
      const next = this.targetS;
      if (next === this.heldS) { this.swapping = false; return; }
      const ir = irFor(this.ctx, next);
      rampTo(this.wrap.processedOut.gain, 0, this.ctx, RAMP_MEDIUM);
      window.setTimeout(() => {
        this.convolver.buffer = ir;
        this.heldS = next;
        rampTo(this.wrap.processedOut.gain, 1, this.ctx, RAMP_MEDIUM);
        window.setTimeout(() => {
          this.swapping = false;
          this.swapIfMoved();
        }, SWAP_SPACING_MS - IR_SWAP_MUTE_MS);
      }, afterFadeMs(this.ctx, IR_SWAP_MUTE_MS));
    }, 0);
  }

  setDamp(d: number): void {
    // 0 = bright (12 kHz), 1 = dark (1 kHz)
    const hz = 12000 - d * 11000;
    glideTo(this.damp.frequency, hz, this.ctx, 0.05);
  }

  bind(bus: ParamBus, prefix: string): void {
    bindBypassMix(bus, prefix, this);
    bus.subscribe(`${prefix}.size`, (x) => this.setSize(x));
    bus.subscribe(`${prefix}.damp`, (x) => this.setDamp(x));
  }
}

function generateIR(ctx: AudioContext, durationSec: number, channels = 2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(channels, len, sr);
  // Early reflections + exponentially decaying noise tail
  for (let ch = 0; ch < channels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const u = 1 - i / len;
      const env = u * u * Math.sqrt(u); // u^2.5, without the cost of Math.pow
      // Mild stereo de-correlation
      const phase = ch === 1 ? 1 : 0;
      data[i] = (Math.random() * 2 - 1) * env * (0.9 + 0.1 * Math.sin(i * 0.001 + phase));
    }
  }
  return buf;
}
