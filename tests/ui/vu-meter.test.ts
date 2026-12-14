// @vitest-environment jsdom
/**
 * vu-meter.md — the ballistics are pure and pinned here; the loop's duty cycle
 * (idle until seen, asleep on silence, awake on sound) is pinned on fake
 * analysers and a hand-driven frame clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VU_FLOOR_DB, VU_FRAME_MS, VU_PEAK_FALL_DB_S, VU_PEAK_HOLD_MS, VU_WAKE_POLL_MS,
  VuMeter, dbOf, hotDb, limitingStartsDb, measureWindow, peakNow, peakStep, vuSmooth,
} from '../../src/ui/components/vu-meter';

describe('the readings (REQ-two-bars-on-a-db-scale)', () => {
  it('a full-scale sine reads a peak of 1 and an RMS of about 0.707', () => {
    const buf = new Float32Array(1024);
    for (let i = 0; i < buf.length; i++) buf[i] = Math.sin((2 * Math.PI * i) / 64);
    const { rms, peak } = measureWindow(buf);
    expect(peak).toBeCloseTo(1, 6);
    expect(rms).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('the bar settles like a VU needle: 99 % in 300 ms, still under 90 % at 100 ms', () => {
    const run = (ms: number): number => {
      let level = 0;
      for (let t = 0; t < ms; t += VU_FRAME_MS) level = vuSmooth(level, 1, Math.min(VU_FRAME_MS, ms - t));
      return level;
    };
    expect(run(100)).toBeLessThan(0.9);
    expect(run(300)).toBeGreaterThanOrEqual(0.99);
    // …and it falls the same way.
    expect(vuSmooth(1, 0, 300)).toBeLessThanOrEqual(0.01);
  });

  it('the peak marker holds, then falls', () => {
    const p = peakStep({ db: VU_FLOOR_DB, at: 0 }, -6, 1000);
    expect(peakNow(p, 1000 + 1400)).toBe(-6);
    expect(peakNow(p, 1000 + VU_PEAK_HOLD_MS + 1000)).toBeCloseTo(-6 - VU_PEAK_FALL_DB_S, 6);
    // A lower peak does not take a held marker; a higher one does.
    expect(peakStep(p, -12, 1500)).toBe(p);
    expect(peakStep(p, -3, 1500).db).toBe(-3);
  });

  it('the limiter\'s ceiling is where it turns hot; 0 dB with the limiter off (REQ-the-meter-reads-the-output)', () => {
    const hot = (db: number, ceiling: number | null): boolean => db >= hotDb(ceiling);
    expect(hot(-0.5, -1)).toBe(true);
    expect(hot(-2, -1)).toBe(false);
    expect(hot(-0.5, null)).toBe(false);
    expect(hot(0, null)).toBe(true);
    // DRIVE pushes the mix in, so limiting starts DRIVE under the ceiling.
    expect(limitingStartsDb(true, -1, 0)).toBe(-1);
    expect(limitingStartsDb(true, -1, 3)).toBe(-4);
    expect(limitingStartsDb(false, -1, 3)).toBeNull();
  });

  it('dB is floored', () => {
    expect(dbOf(0)).toBe(VU_FLOOR_DB);
    expect(dbOf(1)).toBe(0);
    expect(dbOf(0.5)).toBeCloseTo(-6.02, 2);
  });
});

/** Analysers whose level the test sets. */
function analysers(): { left: AnalyserNode; right: AnalyserNode; set(v: number): void } {
  let level = 0;
  const make = (): AnalyserNode => ({
    fftSize: 64,
    getFloatTimeDomainData: (b: Float32Array) => { for (let i = 0; i < b.length; i++) b[i] = i % 2 ? -level : level; },
  }) as unknown as AnalyserNode;
  return { left: make(), right: make(), set: (v) => { level = v; } };
}

describe('the meter works only when seen (REQ-the-meter-works-only-when-seen)', () => {
  let queue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let id = 0;
  let now = 0;
  const frames = (n: number): void => {
    for (let i = 0; i < n; i++) {
      now += VU_FRAME_MS + 1;
      const due = queue;
      queue = [];
      for (const e of due) e.cb(now);
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    queue = [];
    now = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queue.push({ id: ++id, cb }); return id; });
    vi.stubGlobal('cancelAnimationFrame', (h: number) => { queue = queue.filter((e) => e.id !== h); });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('requests nothing until visible, sleeps on silence, and wakes on sound', () => {
    const a = analysers();
    const meter = new VuMeter({ left: a.left, right: a.right });
    expect(meter.state).toBe('off');
    expect(queue).toHaveLength(0);

    meter.setVisible(true);
    expect(meter.state).toBe('running');
    frames(1);
    expect(meter.state, 'silent from the start: straight to sleep').toBe('asleep');
    expect(queue).toHaveLength(0);

    a.set(0.5);
    vi.advanceTimersByTime(VU_WAKE_POLL_MS);
    expect(meter.state).toBe('running');

    // The held peak keeps it awake after the sound stops…
    frames(3);
    a.set(0);
    frames(Math.ceil(1000 / VU_FRAME_MS));
    expect(meter.state).toBe('running');
    // …until the marker has fallen off the scale.
    frames(Math.ceil((VU_PEAK_HOLD_MS + 4000) / VU_FRAME_MS));
    expect(meter.state).toBe('asleep');

    meter.setVisible(false);
    expect(meter.state, 'folded: not even the poll').toBe('off');
    meter.destroy();
  });

  it('stops while scrolled out of view, and resumes in view', () => {
    let seen: ((e: Array<{ isIntersecting: boolean }>) => void) | null = null;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) { seen = cb; }
      observe(): void {}
      disconnect(): void {}
    });
    const a = analysers();
    a.set(0.5);
    const meter = new VuMeter({ left: a.left, right: a.right });
    meter.setVisible(true);
    expect(meter.state).toBe('running');
    seen!([{ isIntersecting: false }]);
    expect(meter.state).toBe('off');
    expect(queue).toHaveLength(0);
    seen!([{ isIntersecting: true }]);
    expect(meter.state).toBe('running');
    meter.destroy();
  });

  it('a signal under the floor does not wake it', () => {
    const a = analysers();
    const meter = new VuMeter({ left: a.left, right: a.right });
    meter.setVisible(true);
    frames(1);
    a.set(10 ** ((VU_FLOOR_DB - 3) / 20));
    vi.advanceTimersByTime(VU_WAKE_POLL_MS * 4);
    expect(meter.state).toBe('asleep');
    meter.destroy();
  });

  it('reads the level at the output: the offset scales the peak and the bar (REQ-the-meter-reads-the-output)', () => {
    // A sine whose sample peak is -20 dBFS in the mix, over a whole number of periods.
    const amp = 10 ** (-20 / 20);
    const sine = (): AnalyserNode => ({
      fftSize: 1024,
      getFloatTimeDomainData: (b: Float32Array) => {
        for (let i = 0; i < b.length; i++) b[i] = amp * Math.sin((2 * Math.PI * i) / 64);
      },
    }) as unknown as AnalyserNode;
    const meter = new VuMeter({ left: sine(), right: sine() });
    meter.setOffsetDb(5);
    meter.setVisible(true);
    frames(Math.ceil(600 / VU_FRAME_MS));
    for (const r of meter.readings) {
      expect(r.peak.db).toBeCloseTo(-15, 3);
      expect(dbOf(r.level)).toBeCloseTo(-15 + 20 * Math.log10(Math.SQRT1_2), 1);
    }
    meter.destroy();
  });

  it('wakes on a signal the offset lifts over the floor', () => {
    const a = analysers();
    const meter = new VuMeter({ left: a.left, right: a.right });
    meter.setVisible(true);
    frames(1);
    a.set(10 ** ((VU_FLOOR_DB - 3) / 20));
    vi.advanceTimersByTime(VU_WAKE_POLL_MS * 2);
    expect(meter.state).toBe('asleep');
    meter.setOffsetDb(6);
    vi.advanceTimersByTime(VU_WAKE_POLL_MS);
    expect(meter.state).toBe('running');
    meter.destroy();
  });

  it('follows a change of analyser size', () => {
    const a = analysers();
    const meter = new VuMeter({ left: a.left, right: a.right });
    meter.setVisible(true);
    a.set(0.5);
    (a.left as { fftSize: number }).fftSize = 256;
    expect(() => frames(2)).not.toThrow();
    expect(meter.state).toBe('running');
    meter.destroy();
  });
});
