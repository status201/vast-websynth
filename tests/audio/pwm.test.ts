// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PwmDriver, PWM_CONTROL_HZ, PWM_RATE_MAX, type PwmVoice } from '../../src/audio/pwm';
import { PWM_MIN_WIDTH, PWM_MAX_WIDTH } from '../../src/audio/oscillator';

/**
 * The PWM control loop — oscillators.md REQ-pulse-destination-sweeps-unipolar
 * through oscillators.md REQ-a-background-tab-throttles-pwm.
 *
 * PWM is the one modulation path that is not an audio connection, so this is
 * where its cost contract lives: the timer exists only for the `pulse`
 * destination, and the sweep is unipolar-upward and rate-capped.
 */

const PULSE = 4;
const CUTOFF = 1;
const TICK_MS = 1000 / PWM_CONTROL_HZ;

/** Records every width each oscillator is asked for. */
function fakeVoices(n = 2) {
  const widths: [number[], number[]] = [[], []];
  const voices: PwmVoice[] = Array.from({ length: n }, () => ({
    osc1: { setPulseWidth: (w: number) => widths[0].push(w) } as unknown as PwmVoice['osc1'],
    osc2: { setPulseWidth: (w: number) => widths[1].push(w) } as unknown as PwmVoice['osc2'],
  }));
  return { voices, widths };
}

/** Audio time advances with the fake timers, as it would in the real context. */
function build(n = 2) {
  const { voices, widths } = fakeVoices(n);
  let t = 0;
  const pwm = new PwmDriver(voices, () => t);
  const advance = (ms: number) => {
    // Step tick-by-tick so `now()` moves between fires, as in the real context.
    const steps = Math.round(ms / TICK_MS);
    for (let i = 0; i < steps; i++) { t += TICK_MS / 1000; vi.advanceTimersByTime(TICK_MS); }
  };
  return { pwm, widths, advance };
}

describe('PwmDriver lifecycle (REQ-lfo-rate-is-exponentially-tapered)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('schedules nothing for any destination but pulse', () => {
    const { pwm, widths, advance } = build();
    pwm.setAmount(0, 1);
    pwm.setDest(0, CUTOFF);
    advance(500);
    expect(widths[0]).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts on pulse and stops again when the destination moves away', () => {
    const { pwm, widths, advance } = build();
    pwm.setAmount(0, 1);

    pwm.setDest(0, PULSE);
    expect(vi.getTimerCount()).toBe(1);
    advance(100);
    expect(widths[0].length).toBeGreaterThan(0);

    pwm.setDest(0, CUTOFF);
    expect(vi.getTimerCount()).toBe(0);
    const settled = widths[0].length;
    advance(500);
    expect(widths[0].length).toBe(settled); // no further writes
  });

  it('leaves the oscillators at the knob base, not mid-sweep', () => {
    const { pwm, widths, advance } = build();
    pwm.setBase(0, 0.7);
    pwm.setAmount(0, 1);
    pwm.setDest(0, PULSE);
    advance(200);

    pwm.setDest(0, CUTOFF);
    expect(widths[0].at(-1)).toBeCloseTo(0.7, 6);
  });

  it('re-entering pulse does not stack timers', () => {
    const { pwm } = build();
    pwm.setDest(0, PULSE);
    pwm.setDest(0, PULSE);
    expect(vi.getTimerCount()).toBe(1);
    pwm.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('applies a base written while idle straight away', () => {
    const { pwm, widths } = build();
    pwm.setBase(0, 0.8);
    expect(widths[0].at(-1)).toBeCloseTo(0.8, 6);
  });

  it('writes to every voice in the pool', () => {
    const { pwm, widths, advance } = build(4);
    pwm.setAmount(0, 1);
    pwm.setDest(0, PULSE);
    advance(TICK_MS * 3);
    expect(widths[0].length % 4).toBe(0);
    expect(widths[0].length).toBeGreaterThanOrEqual(4);
  });
});

describe('PwmDriver sweep shape (REQ-shape-destination-sweeps-the-pole-mix)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is unipolar and upward from the base, never below it', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setBase(0, PWM_MIN_WIDTH);
    pwm.setAmount(0, 1);
    pwm.setRate(0, 2);
    pwm.setWave(0, 0); // sine
    pwm.setDest(0, PULSE);
    advance(2000); // several full cycles

    const swept = widths[0];
    expect(Math.min(...swept)).toBeGreaterThanOrEqual(PWM_MIN_WIDTH - 1e-9);
    expect(Math.max(...swept)).toBeLessThanOrEqual(PWM_MAX_WIDTH + 1e-9);
    // A full-depth sweep from 0.5 should reach most of the way to the ceiling.
    expect(Math.max(...swept)).toBeGreaterThan(0.9);
  });

  it('narrows the sweep as the base rises, always ending at the ceiling', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setBase(0, 0.8);
    pwm.setAmount(0, 1);
    pwm.setRate(0, 2);
    pwm.setDest(0, PULSE);
    advance(2000);

    expect(Math.min(...widths[0])).toBeGreaterThanOrEqual(0.8 - 1e-9);
    expect(Math.max(...widths[0])).toBeLessThanOrEqual(PWM_MAX_WIDTH + 1e-9);
  });

  it('holds the base at zero depth', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setBase(0, 0.6);
    pwm.setAmount(0, 0);
    pwm.setDest(0, PULSE);
    advance(500);
    for (const w of widths[0]) expect(w).toBeCloseTo(0.6, 6);
  });

  it('crosses the whole range on a square wave (edge)', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setBase(0, PWM_MIN_WIDTH);
    pwm.setAmount(0, 1);
    pwm.setRate(0, 4);
    pwm.setWave(0, 3); // square — two values only
    pwm.setDest(0, PULSE);
    advance(1000);

    const uniq = [...new Set(widths[0].map((w) => w.toFixed(4)))].sort();
    expect(uniq).toEqual(['0.5000', '0.9500']);
  });
});

describe('PwmDriver rate cap (REQ-lfo-sync-locks-rate-to-tempo)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Rising zero-crossings of the sine sweep ≈ cycles completed. */
  function cycles(widths: number[], base: number, span: number): number {
    let n = 0;
    let above = false;
    for (const w of widths) {
      const hot = w > base + span * 0.5;
      if (hot && !above) n++;
      above = hot;
    }
    return n;
  }

  it('runs a 20 Hz LFO at the cap, not at 20 Hz', () => {
    const span = PWM_MAX_WIDTH - PWM_MIN_WIDTH;
    const fast = build(1);
    fast.pwm.setAmount(0, 1);
    fast.pwm.setRate(0, 20); // double the cap
    fast.pwm.setDest(0, PULSE);
    fast.advance(2000);

    const capped = build(1);
    capped.pwm.setAmount(0, 1);
    capped.pwm.setRate(0, PWM_RATE_MAX);
    capped.pwm.setDest(0, PULSE);
    capped.advance(2000);

    expect(cycles(fast.widths[0], PWM_MIN_WIDTH, span))
      .toBe(cycles(capped.widths[0], PWM_MIN_WIDTH, span));
  });

  it('leaves rates under the cap alone', () => {
    const span = PWM_MAX_WIDTH - PWM_MIN_WIDTH;
    const { pwm, widths, advance } = build(1);
    pwm.setAmount(0, 1);
    pwm.setRate(0, 2);
    pwm.setDest(0, PULSE);
    advance(2000); // 2 s at 2 Hz ≈ 4 cycles

    expect(cycles(widths[0], PWM_MIN_WIDTH, span)).toBe(4);
  });
});

describe('PwmDriver taking turns (REQ-width-swaps-take-turns-in-gecko)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Eight voices whose OSC 2 is a heard square; `ticks()` = per tick, who swapped. */
  function turns(opts: { rate: number; wave?: number; takeTurns?: boolean; asleep?: number[] }) {
    /** One entry per control tick. */
    let log: number[][] = [];
    let handed = 0;
    const asleep = new Set(opts.asleep ?? []);
    const osc = (i: number, square: boolean): PwmVoice['osc1'] => ({
      get swapsWaves() { return square && !asleep.has(i); },
      setPulseWidth: (_w: number, swap = true) => {
        if (!square) return;
        if (handed++ % 8 === 0) log.push([]);
        if (swap) log[log.length - 1]!.push(i);
      },
    }) as unknown as PwmVoice['osc1'];
    const voices: PwmVoice[] = Array.from({ length: 8 }, (_, i) => ({ osc1: osc(i, false), osc2: osc(i, true) }));
    let t = 0;
    const pwm = new PwmDriver(voices, () => t, undefined, opts.takeTurns ?? true);
    pwm.setAmount(0, 1);
    pwm.setRate(0, opts.rate);
    pwm.setWave(0, opts.wave ?? 0);
    pwm.setDest(0, PULSE);
    const ticks = (n: number): number[][] => {
      log = [];
      for (let i = 0; i < n; i++) { t += TICK_MS / 1000; vi.advanceTimersByTime(TICK_MS); }
      return log;
    };
    return { pwm, ticks, asleep, log: () => log };
  }
  const ALL = [0, 1, 2, 3, 4, 5, 6, 7];

  it('a slow sweep swaps one oscillator per tick, going round them all', () => {
    const r = turns({ rate: 1 });
    const seen = r.ticks(20);
    expect(seen[0]).toEqual(ALL); // the first tick lands everyone
    expect(seen.slice(1, 9).map((s) => s.length)).toEqual(Array(8).fill(1));
    expect(seen.slice(1, 9).flat().sort()).toEqual(ALL);
  });

  it('keeps 24 updates per cycle: half of them at half the cap, all of them at the cap', () => {
    const half = turns({ rate: PWM_RATE_MAX / 2 }).ticks(10).slice(1);
    expect(half.map((s) => s.length)).toEqual(half.map(() => 4));
    expect([...half[0]!, ...half[1]!].sort()).toEqual(ALL);
    const full = turns({ rate: PWM_RATE_MAX }).ticks(10);
    expect(full).toEqual(full.map(() => ALL));
  });

  it('a square LFO flips every oscillator in one tick', () => {
    const seen = turns({ rate: 1, wave: 3 }).ticks(200); // one flip, at half a cycle
    expect(seen.filter((s) => s.length === 8).length).toBe(2); // the start and the flip
  });

  it('gives no turn to an oscillator that would not swap', () => {
    const r = turns({ rate: 1, asleep: [0, 1, 2, 3, 4, 5] });
    const seen = r.ticks(12).slice(1);
    expect(new Set(seen.flat())).toEqual(new Set([6, 7]));
    expect(seen.map((s) => s.length)).toEqual(seen.map(() => 1));
    r.asleep.add(6).add(7);
    expect(r.ticks(5).flat()).toEqual([]);
  });

  it('stopping lands every oscillator at its knob', () => {
    const r = turns({ rate: 1 });
    r.ticks(5);
    r.pwm.setDest(0, CUTOFF);
    expect(r.log().at(-1)).toEqual(ALL);
  });

  it('hands every width to every oscillator, in turn or not', () => {
    const { voices, widths } = fakeVoices(8);
    let t = 0;
    const pwm = new PwmDriver(voices, () => t, undefined, true);
    pwm.setAmount(0, 1);
    pwm.setDest(0, PULSE);
    for (let i = 0; i < 10; i++) { t += TICK_MS / 1000; vi.advanceTimersByTime(TICK_MS); }
    expect(widths[1].length % 8).toBe(0);
    expect(new Set(widths[1]).size).toBe(widths[1].length / 8);
  });

  it('is off unless asked for: every oscillator swaps every tick', () => {
    const seen = turns({ rate: 1, takeTurns: false }).ticks(20);
    expect(seen).toEqual(seen.map(() => ALL));
  });
});

describe('PwmDriver background throttling (REQ-there-are-two-lfos)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('caps a stalled tick so the duty freezes instead of jumping', () => {
    const { voices, widths } = fakeVoices(1);
    let t = 0;
    const pwm = new PwmDriver(voices, () => t);
    pwm.setBase(0, PWM_MIN_WIDTH);
    pwm.setAmount(0, 1);
    pwm.setRate(0, PWM_RATE_MAX);
    pwm.setDest(0, PULSE);

    t += TICK_MS / 1000;
    vi.advanceTimersByTime(TICK_MS);
    const before = widths[0].at(-1)!;

    // A backgrounded tab: audio time ran on for a minute, the timer did not.
    t += 60;
    vi.advanceTimersByTime(TICK_MS);
    const after = widths[0].at(-1)!;

    // Without the cap this would land at an arbitrary phase and click.
    const maxStep = PWM_RATE_MAX * (4 / PWM_CONTROL_HZ) * (PWM_MAX_WIDTH - PWM_MIN_WIDTH) * Math.PI;
    expect(Math.abs(after - before)).toBeLessThan(maxStep);
  });
});

/**
 * One driver, two LFOs (lfo.md REQ-pulse-is-arbitrated / oscillators.md REQ-set-periodic-wave-is-immediate).
 *
 * PWM is a parameter write rather than a summed connection, so it is the one
 * destination two LFOs cannot share. The first test here is the regression the
 * whole owner mechanism exists for, and it is otherwise only audible.
 */
describe('PwmDriver arbitration (REQ-lfo-rate-is-exponentially-tapered)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const LFO1 = 0;
  const LFO2 = 1;

  it('lets the other LFO change destination without stopping the sweep', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setAmount(LFO1, 1);
    pwm.setRate(LFO1, 2);
    pwm.setDest(LFO1, PULSE);
    advance(100);
    const swept = widths[0].length;

    // LFO 2 was never on pulse, so this must not reach stop().
    pwm.setDest(LFO2, CUTOFF);
    expect(vi.getTimerCount()).toBe(1);
    expect(pwm.pwmOwner).toBe(LFO1);

    advance(100);
    expect(widths[0].length).toBeGreaterThan(swept);
  });

  it('gives the driver to the lower index when both want it', () => {
    const { pwm } = build(1);
    pwm.setDest(LFO2, PULSE);
    expect(pwm.pwmOwner).toBe(LFO2);

    pwm.setDest(LFO1, PULSE);
    expect(pwm.pwmOwner).toBe(LFO1);
  });

  it('ignores the same claim arriving in the other order (edge)', () => {
    const { pwm } = build(1);
    pwm.setDest(LFO1, PULSE);
    pwm.setDest(LFO2, PULSE);
    expect(pwm.pwmOwner).toBe(LFO1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('sweeps at the owner rate, not the loser one', () => {
    const span = PWM_MAX_WIDTH - PWM_MIN_WIDTH;
    const { pwm, widths, advance } = build(1);
    pwm.setAmount(LFO1, 1);
    pwm.setRate(LFO1, 2);
    pwm.setAmount(LFO2, 1);
    pwm.setRate(LFO2, 8);        // stored, but LFO 2 does not own the driver
    pwm.setDest(LFO2, PULSE);
    pwm.setDest(LFO1, PULSE);    // LFO 1 takes it
    advance(2000);

    let n = 0;
    let above = false;
    for (const w of widths[0]) {
      const hot = w > PWM_MIN_WIDTH + span * 0.5;
      if (hot && !above) n++;
      above = hot;
    }
    expect(n).toBe(4);           // 2 s at LFO 1's 2 Hz, not LFO 2's 8 Hz
  });

  it('hands over when the owner leaves and the other still wants it', () => {
    const { pwm } = build(1);
    pwm.setDest(LFO1, PULSE);
    pwm.setDest(LFO2, PULSE);
    expect(pwm.pwmOwner).toBe(LFO1);

    pwm.setDest(LFO1, CUTOFF);
    expect(pwm.pwmOwner).toBe(LFO2);   // still on pulse, so it picks up
    expect(vi.getTimerCount()).toBe(1);
  });

  it('stops and restores the base once nobody is on pulse', () => {
    const { pwm, widths, advance } = build(1);
    pwm.setBase(0, 0.7);
    pwm.setAmount(LFO2, 1);
    pwm.setDest(LFO2, PULSE);
    advance(200);

    pwm.setDest(LFO2, CUTOFF);
    expect(pwm.pwmOwner).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(widths[0].at(-1)).toBeCloseTo(0.7, 6);
  });
});

describe('the owner change is announced (cross-modulation.md REQ-an-fm-carrier-with-a-pulse-width-runs-in-the-pair)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('tells its listener each time the owner changes hands, and only then', () => {
    const { voices } = fakeVoices();
    const onOwner = vi.fn();
    const pwm = new PwmDriver(voices, () => 0, onOwner);
    pwm.setDest(1, PULSE);
    expect(onOwner).toHaveBeenCalledTimes(1);
    pwm.setDest(0, PULSE); // the lower index takes it over
    expect(onOwner).toHaveBeenCalledTimes(2);
    pwm.setDest(1, CUTOFF); // not the owner: nothing changes hands
    expect(onOwner).toHaveBeenCalledTimes(2);
    pwm.setDest(0, CUTOFF);
    expect(onOwner).toHaveBeenCalledTimes(3);
    expect(pwm.pwmOwner).toBeNull();
    pwm.dispose();
  });
});
