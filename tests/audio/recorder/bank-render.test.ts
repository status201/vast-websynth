// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  bankCropRange,
  BankRenderController,
  RENDER_BARS,
  RENDER_TAIL_MS,
  type BankSource,
} from '../../../src/audio/recorder/bank-render';
import type { CapturedAudio } from '../../../src/dsp/captured-audio';
import type { RecorderNode } from '../../../src/audio/recorder/node';
import { Clock } from '../../../src/audio/transport/clock';
import { TimeoutTimer } from '../../../src/audio/transport/tick-timer';
import { SEQ_LENGTH } from '../../../src/state/patterns';

// ---------- bankCropRange (pure crop math — render-to-sampler
// REQ-the-rendered-buffer-has-exact-length/REQ-the-buffer-starts-exactly-on-a-bar,
// render-to-sampler REQ-a-two-pass-loop-bake) ----------

describe('bankCropRange', () => {
  it('window is exactly one bar and starts at the second bar boundary', () => {
    // 120 BPM @ 44.1 kHz: sixteenth = 0.125 s, bar = 2 s = 88200 samples.
    const r = bankCropRange(0.05, 0.125, 44100, 1000);
    expect(r.end - r.start).toBe(88200);
    // step0 sample (2205) − firstFrame (1000) + one bar (pass 1 skipped).
    expect(r.start).toBe(2205 - 1000 + 88200);
  });

  it('rounds fractional bars to a whole sample count', () => {
    // 133 BPM @ 48 kHz: 16 × (60/133/4) × 48000 = 86616.54… → 86617.
    const sixteenthS = 60 / 133 / 4;
    const r = bankCropRange(0.05, sixteenthS, 48000, 0);
    expect(r.end - r.start).toBe(Math.round(16 * sixteenthS * 48000));
    expect(Number.isInteger(r.start)).toBe(true);
    expect(Number.isInteger(r.end)).toBe(true);
  });

  it('length is independent of where capture began', () => {
    const a = bankCropRange(0.05, 0.125, 48000, 0);
    const b = bankCropRange(0.05, 0.125, 48000, 731);
    expect(a.end - a.start).toBe(b.end - b.start);
    expect(a.start - b.start).toBe(731);
  });
});

// ---------- BankRenderController (transport + capture orchestration) ----------

/** Duck-typed RecorderNode: start/stop/firstFrame, with a scripted capture. */
function fakeNode(opts: { firstFrame: number | null; length: number; sampleRate: number }) {
  const calls: string[] = [];
  const left = new Float32Array(opts.length);
  const right = new Float32Array(opts.length);
  for (let i = 0; i < opts.length; i++) {
    left[i] = i;
    right[i] = -i;
  }
  const node = {
    calls,
    start: () => { calls.push('node.start'); },
    stop: (): CapturedAudio => {
      calls.push('node.stop');
      return { left, right, sampleRate: opts.sampleRate };
    },
    get firstFrame() { return opts.firstFrame; },
  };
  return node as typeof node & RecorderNode;
}

/**
 * Fake-timer harness: both clocks are advanced together in look-ahead-sized
 * wakeups until the controller stops the transport, then the tail timeout
 * fires. step 0 is always emitted at 0.05 (Clock.start's pre-roll).
 *
 * Deliberately not one jump past the window: the drain is bounded, so a grid
 * left far behind `currentTime` reads as a dropout and emits nothing
 * (transport.md REQ-the-transport-catch-up-is-bounded).
 */
function harness(opts?: {
  firstFrame?: number | null;
  length?: number;
  swing?: number;
  blocked?: () => boolean;
}) {
  vi.useFakeTimers();
  const sampleRate = 8000; // small numbers: 120 BPM bar = 2 s = 16000 samples
  const ctx = { currentTime: 0 } as { currentTime: number };
  const clock = new Clock(ctx as unknown as AudioContext, { timer: new TimeoutTimer() });
  clock.setBpm(120);
  if (opts?.swing) clock.setSwing(opts.swing);
  const node = fakeNode({
    firstFrame: opts?.firstFrame === undefined ? 0 : opts.firstFrame,
    length: opts?.length ?? 40000,
    sampleRate,
  });
  const restore = vi.fn(() => { node.calls.push('restore'); });
  const prepare = vi.fn((_source: BankSource) => { node.calls.push('prepare'); return restore; });
  const ctrl = new BankRenderController(clock, node, prepare, opts?.blocked);
  /** Run the transport until the controller stops it (RENDER_BARS bars). */
  const runTransport = (): void => {
    for (let i = 0; i < 4000 && clock.playing; i++) {
      ctx.currentTime += 0.025;
      vi.advanceTimersByTime(25);
    }
  };
  const run = (p: Promise<CapturedAudio>) => {
    runTransport();
    vi.advanceTimersByTime(RENDER_TAIL_MS); // tail → finish
    return p;
  };
  return { ctx, clock, node, prepare, restore, ctrl, run };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('BankRenderController', () => {
  it('renders exactly one bar, cropped to the second pass', async () => {
    const { ctrl, run } = harness();
    const out = await run(ctrl.render('seq'));
    // 120 BPM @ 8 kHz: bar = 16000 samples; step0 at 0.05 → sample 400.
    expect(out.left.length).toBe(16000);
    expect(out.right.length).toBe(16000);
    const start = 400 + 16000; // step0 sample − firstFrame(0) + bar 1 skipped
    // Mid-buffer samples carry their source index → the crop offset is exact.
    expect(out.left[100]).toBe(start + 100);
    expect(out.right[100]).toBe(-(start + 100));
    // Anti-click fades at both boundaries.
    expect(out.left[0]).toBe(0);
    expect(out.left[out.left.length - 1]).toBe(0);
  });

  it('is swing-blind: same window with heavy swing', async () => {
    const { ctrl, run } = harness({ swing: 0.6 });
    const out = await run(ctrl.render('seq'));
    expect(out.left.length).toBe(16000);
    expect(out.left[100]).toBe(400 + 16000 + 100); // step 0 is even → unswung
  });

  it('arms the node before starting the clock, restores after', async () => {
    const { ctrl, run, node, prepare, restore } = harness();
    // node.start must come before the clock emits anything.
    const out = run(ctrl.render('seq'));
    expect(node.calls.slice(0, 2)).toEqual(['prepare', 'node.start']);
    await out;
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(node.calls.indexOf('restore')).toBeGreaterThan(node.calls.indexOf('node.stop'));
  });

  // render-to-sampler REQ-a-render-has-a-source: the source reaches prepare and is
  // readable while the render runs, so the UI can tell whose button is busy.
  it('passes the source to prepare and reports it while rendering', async () => {
    const { ctrl, run, prepare } = harness();
    expect(ctrl.renderingSource()).toBeNull();
    const p = ctrl.render('drum');
    expect(prepare).toHaveBeenCalledWith('drum');
    expect(ctrl.renderingSource()).toBe('drum');
    expect(ctrl.isRendering()).toBe(true);
    await run(p);
    expect(ctrl.renderingSource()).toBeNull();
  });

  it('a throwing prepare still frees the controller', async () => {
    const { ctrl, prepare } = harness();
    prepare.mockImplementationOnce(() => { throw new Error('boom'); });
    await expect(ctrl.render('seq')).rejects.toThrow(/boom/);
    expect(ctrl.isRendering()).toBe(false);
  });

  it('reports state to onState listeners', async () => {
    const { ctrl, run } = harness();
    const states: boolean[] = [];
    ctrl.onState((r) => states.push(r));
    await run(ctrl.render('seq'));
    expect(states).toEqual([true, false]);
  });

  it('refuses re-entry while a render is in flight', async () => {
    const { ctrl, run } = harness();
    const first = ctrl.render('seq');
    await expect(ctrl.render('seq')).rejects.toThrow(/already in flight/);
    await run(first); // the in-flight render still completes
  });

  it('refuses while the song recorder is capturing', async () => {
    const { ctrl } = harness({ blocked: () => true });
    await expect(ctrl.render('seq')).rejects.toThrow(/song recorder/);
  });

  it('rejects and still restores when no frames were tagged', async () => {
    const { ctrl, run, restore } = harness({ firstFrame: null });
    await expect(run(ctrl.render('seq'))).rejects.toThrow(/captured no audio/);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('rejects when the capture is too short for the bar window', async () => {
    const { ctrl, run, restore } = harness({ length: 20000 }); // < 400 + 2 bars
    await expect(run(ctrl.render('seq'))).rejects.toThrow(/missed the bar window/);
    expect(restore).toHaveBeenCalledTimes(1);
  });

  // render-to-sampler REQ-an-outside-stop-aborts-the-render — the promise used
  // to wait forever for a tick a stopped clock never sends.
  it('a stop from outside aborts the render, restores, and frees it for the next one', async () => {
    const { ctrl, run, clock, ctx, node, restore } = harness();
    const p = ctrl.render('seq');
    for (let i = 0; i < 20; i++) { ctx.currentTime += 0.025; vi.advanceTimersByTime(25); }
    clock.stop(); // Esc / Panic / a media-key pause mid-render
    await expect(p).rejects.toThrow(/interrupted/);
    expect(node.calls).toContain('node.stop'); // the tap is disarmed
    expect(restore).toHaveBeenCalledTimes(1);
    expect(ctrl.isRendering()).toBe(false);
    const out = await run(ctrl.render('seq')); // nothing stranded: a fresh render works
    expect(out.left.length).toBe(16000);
  });

  // REQ-play-in-the-tail-ends-the-render, regression #261
  it('Play in the tail finishes the render at once, and only once', async () => {
    const { ctrl, clock, ctx, node, restore } = harness();
    const p = ctrl.render('seq');
    while (clock.playing) { ctx.currentTime += 0.025; vi.advanceTimersByTime(25); }
    // The lanes must not hand out a step under the render's forced state.
    const restoredAtStep: number[] = [];
    clock.onTick(() => restoredAtStep.push(restore.mock.calls.length));
    clock.start(0);
    expect(restoredAtStep[0]).toBe(1);
    expect(node.calls).toContain('node.stop');
    expect((await p).left.length).toBe(16000);
    expect(restore).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RENDER_TAIL_MS);
    expect(node.calls.filter((c) => c === 'node.stop')).toHaveLength(1);
    expect(clock.playing).toBe(true);
    clock.stop();
  });

  // REQ-a-two-pass-loop-bake, regression: the render stopped the clock from its
  // own tick listener, the last registered, so every lane had already scheduled
  // the third pass's first step, and it sounded live in the render's tail.
  it('stops after exactly RENDER_BARS bars, never handing out the next step (regression)', async () => {
    const { ctrl, run, clock } = harness();
    const steps: number[] = [];
    clock.onTick((s) => steps.push(s)); // registered first, like every lane at boot
    await run(ctrl.render('seq'));
    expect(steps).toEqual(Array.from({ length: RENDER_BARS * SEQ_LENGTH }, (_, i) => i));
    expect(clock.playing).toBe(false); // transport left stopped
  });
});
