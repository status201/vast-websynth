import { LfoDest } from './lfo';
import { PWM_MAX_WIDTH, PWM_MIN_WIDTH, type Osc } from './oscillator';
import { clamp01 } from '../utils/math';
import { waveIndex } from './waves';

/** Control-loop rate. Smoothness is `PWM_CONTROL_HZ / lfoRate` duty updates per
 *  cycle — 240 at 1 Hz, ~24 at the PWM_RATE_MAX cap (oscillators.md REQ-set-periodic-wave-is-immediate). */
export const PWM_CONTROL_HZ = 240;

/** LFO rate ceiling on the PWM path (oscillators.md REQ-pwm-rate-is-clamped). Above this the duty
 *  steps audibly; `lfo.rate`'s own registered range is deliberately untouched,
 *  so no saved patch is invalidated. */
export const PWM_RATE_MAX = 10;

/** Cap on the phase advance one tick may make. A background tab throttles this
 *  timer to ~1 Hz while audio keeps playing (oscillators.md REQ-a-background-tab-throttles-pwm); without a
 *  cap the first tick back would jump the duty an arbitrary distance and click.
 *  With it, the sweep effectively freezes and resumes where it left off. */
const MAX_TICK_S = 4 / PWM_CONTROL_HZ;

/** A move of the LFO (0..1) this big in one tick is an edge, not a slope: a sine at
 *  `PWM_RATE_MAX` moves about half as far (REQ-width-swaps-take-turns-in-gecko). */
const EDGE = 0.25;

/** The pair of oscillators PWM applies to. The sub is deliberately excluded —
 *  PWM on the low anchor muddies the fundamental (oscillators.md REQ-oscillators-have-a-pulse-width). */
export interface PwmVoice {
  readonly osc1: Osc;
  readonly osc2: Osc;
}

/** What one LFO contributes to the shared driver (lfo.md REQ-pulse-is-arbitrated). */
interface PwmSource {
  pulse: boolean;
  amount: number;
  rate: number;
  wave: number;
}

/** One LFO cycle, evaluated in JS. Shapes mirror `WAVE_TYPES` in `waves.ts`:
 *  sine / triangle / sawtooth / square, each bipolar and starting at 0 (or +1
 *  for square), matching the phase convention of the native OscillatorNode. */
function shape(wave: number, p: number): number {
  switch (wave) {
    case 1: return 1 - 4 * Math.abs(((p + 0.25) % 1) - 0.5);   // triangle
    case 2: return 2 * ((p + 0.5) % 1) - 1;                     // sawtooth
    case 3: return p < 0.5 ? 1 : -1;                            // square
    default: return Math.sin(2 * Math.PI * p);                  // sine
  }
}

/**
 * Pulse-width modulation driver — oscillators.md REQ-width-swaps-a-precomputed-wave
 * through oscillators.md REQ-a-background-tab-throttles-pwm.
 *
 * PWM is the one modulation path that is *not* an audio-node connection: a
 * native `OscillatorNode` has no width `AudioParam`, and `setPeriodicWave` is an
 * immediate call rather than schedulable automation. So the LFO shape is
 * mirrored here in JS and applied as a parameter write on a timer.
 *
 * The timer exists **only while the destination is `pulse`** — every other patch
 * pays nothing. It owns its own interval rather than riding the render loop,
 * because the weak perf tier caps that at 15 fps (runtime-performance.md).
 *
 * There is **one driver and two LFOs** (lfo.md REQ-pulse-is-arbitrated), so every LFO-owned
 * setter takes a source index and the driver tracks an owner. Without that,
 * the LFO that is *not* doing PWM would stop the sweep of the one that is,
 * simply by moving its own destination — `setDest(cutoff)` would reach `stop()`.
 */
export class PwmDriver {
  /** `window.setInterval`, as `Polyphony`'s drift timer does: the bare global
   *  resolves to Node's under a test runner, whose `Timeout` holds the event
   *  loop open and stalls worker teardown. */
  private timer: number | null = null;
  private phase = 0;
  private lastT = 0;
  /** The LFO's last value; far off at the start, so the first tick is an edge. */
  private lastU = -Infinity;
  /** Whose turn is next, counted over the oscillators that swap. */
  private turn = 0;

  /** Which LFO index drives PWM, or null when nobody is on `pulse`. */
  private owner: number | null = null;
  /** Per-oscillator base width, straight from the `osc{N}.pulseWidth` knobs. */
  private base: [number, number] = [PWM_MIN_WIDTH, PWM_MIN_WIDTH];
  /**
   * One slot per LFO. Each source keeps its own slot current unconditionally and
   * `tick()` reads only the owner's, so ownership can change hands without
   * anyone re-pushing anything — including the case where the owner leaves
   * `pulse` while the other LFO is still on it.
   */
  private readonly srcs: PwmSource[] = [];

  constructor(
    private readonly voices: readonly PwmVoice[],
    private readonly now: () => number,
    /** Told when the owner changes hands: whether a width sweeps decides whether
     *  an FM'd pulse runs in the sync pair (cross-modulation.md
     *  REQ-an-fm-carrier-with-a-pulse-width-runs-in-the-pair). */
    private readonly onOwner?: () => void,
    /** Spread the wave swaps over the ticks: Gecko rebuilds a wave on its audio
     *  thread per swap (oscillators.md REQ-width-swaps-take-turns-in-gecko). */
    private readonly takeTurns = false,
  ) {}

  /** A source declares whether it is on `pulse`; the driver re-decides the owner. */
  setDest(src: number, d: number): void {
    this.slot(src).pulse = Math.round(d) === LfoDest.Pulse;
    this.reown();
  }

  setAmount(src: number, a: number): void {
    this.slot(src).amount = clamp01(a);
  }

  setRate(src: number, hz: number): void {
    if (Number.isFinite(hz)) this.slot(src).rate = hz;
  }

  setWave(src: number, idx: number): void {
    this.slot(src).wave = waveIndex(idx);
  }

  /** Which LFO is sweeping the width, or null. Exposed for tests + the specs. */
  get pwmOwner(): number | null {
    return this.owner;
  }

  private slot(src: number): PwmSource {
    let s = this.srcs[src];
    if (!s) {
      s = { pulse: false, amount: 0, rate: 4, wave: 0 };
      this.srcs[src] = s;
    }
    return s;
  }

  /**
   * **The lowest index on `pulse` wins**, rather than the last to claim:
   * `bus.restore()` walks a snapshot's own key order, which is JSON insertion
   * order and so not deterministic across hand-authored files. Lowest-index-wins
   * gives the same answer whichever order the two `dest` params arrive in, and
   * matches the "LFO 1 got there first" reading (lfo.md REQ-pulse-is-arbitrated).
   */
  private reown(): void {
    let next: number | null = null;
    for (let i = 0; i < this.srcs.length; i++) {
      if (this.srcs[i]?.pulse) { next = i; break; }
    }
    if (next === this.owner) return;
    this.owner = next;
    this.sync();
    this.onOwner?.();
  }

  /** `i` is 0 for osc1, 1 for osc2. Writing a base while PWM is idle applies it
   *  straight away — that is the knob's own behaviour, sweep or no sweep. */
  setBase(i: 0 | 1, width: number): void {
    if (!Number.isFinite(width)) return;
    this.base[i] = Math.max(PWM_MIN_WIDTH, Math.min(PWM_MAX_WIDTH, width));
    if (!this.timer) this.applyBase();
  }

  dispose(): void {
    this.stop();
  }

  /** Start or stop the loop to match whether anyone owns the driver. */
  private sync(): void {
    if (this.owner !== null) {
      if (this.timer) return;
      this.lastT = this.now();
      this.lastU = -Infinity;
      this.timer = window.setInterval(() => this.tick(), 1000 / PWM_CONTROL_HZ);
    } else {
      this.stop();
    }
  }

  private stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    // Leave the oscillators at their knob positions, not wherever the sweep
    // happened to stop.
    this.applyBase();
  }

  private applyBase(): void {
    for (const v of this.voices) {
      v.osc1.setPulseWidth(this.base[0]);
      v.osc2.setPulseWidth(this.base[1]);
    }
  }

  private tick(): void {
    // Only the owner's slot is read, so a non-owner keeping its own rate/wave/
    // amount up to date costs nothing and changes nothing (lfo.md REQ-pulse-is-arbitrated).
    const s = this.owner === null ? undefined : this.srcs[this.owner];
    if (!s) return;

    const t = this.now();
    const dt = Math.min(Math.max(t - this.lastT, 0), MAX_TICK_S);
    this.lastT = t;
    const rate = Math.min(s.rate, PWM_RATE_MAX);

    // Phase is accumulated rather than derived from absolute time, so changing
    // the rate bends the sweep instead of jumping it.
    this.phase = (this.phase + rate * dt) % 1;

    // Unipolar and upward from each base (oscillators.md REQ-pulse-destination-sweeps-unipolar): duty `d` and
    // `1-d` share a magnitude spectrum, so a bipolar sweep through 0.5 would
    // sound like double the LFO rate.
    const u = (shape(s.wave, this.phase) + 1) / 2;
    const w0 = this.base[0] + s.amount * u * (PWM_MAX_WIDTH - this.base[0]);
    const w1 = this.base[1] + s.amount * u * (PWM_MAX_WIDTH - this.base[1]);

    const edge = Math.abs(u - this.lastU) > EDGE;
    this.lastU = u;
    if (this.takeTurns && !edge) {
      this.sweepInTurns(w0, w1, rate);
      return;
    }
    for (const v of this.voices) {
      v.osc1.setPulseWidth(w0);
      v.osc2.setPulseWidth(w1);
    }
  }

  /** Hand every oscillator its width, but let only the next few swap their wave. */
  private sweepInTurns(w0: number, w1: number, rate: number): void {
    let n = 0;
    for (const v of this.voices) {
      if (v.osc1.swapsWaves) n++;
      if (v.osc2.swapsWaves) n++;
    }
    // Each gets PWM_CONTROL_HZ / PWM_RATE_MAX updates per cycle or more.
    const turns = Math.max(1, Math.ceil((n * rate) / PWM_RATE_MAX));
    const first = n > 0 ? this.turn % n : 0;
    let i = 0;
    for (const v of this.voices) {
      const due1 = v.osc1.swapsWaves && (i++ - first + n) % n < turns;
      v.osc1.setPulseWidth(w0, due1);
      const due2 = v.osc2.swapsWaves && (i++ - first + n) % n < turns;
      v.osc2.setPulseWidth(w1, due2);
    }
    this.turn = n > 0 ? (first + turns) % n : 0;
  }
}
