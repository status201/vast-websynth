import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CustomWaves, REDRAW_MS } from '../../src/audio/custom-waves';
import { Osc } from '../../src/audio/oscillator';
import * as shapes from '../../src/state/wave-shapes';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { DRAW_WAVE, SHAPE_POINTS, drawPointId } from '../../src/state/osc-waves';
import { makeMockAudioContext } from './mock-audio-context';

/** specs/features/custom-waves.md — which wave the voices play, and when it is built. */

const SAW = 2;
const ORGAN = 5;

function build(importShapes = vi.fn(async () => shapes)) {
  const bus = new ParamBus();
  registerDefaults(bus);
  const osc = () => ({ setWave: vi.fn(), setShape: vi.fn() });
  const voices = [0, 1].map(() => ({ osc1: osc(), osc2: osc() }));
  const ctx = { createPeriodicWave: vi.fn(() => ({})) };
  const pairs = { setShape: vi.fn(), setWave: vi.fn() };
  const waves = new CustomWaves(ctx as unknown as BaseAudioContext, bus, voices as never, pairs, importShapes);
  const draw = (f: (i: number) => number) => {
    for (let i = 0; i < SHAPE_POINTS; i++) { bus.set(drawPointId('osc1', i), f(i)); waves.redraw('osc1'); }
  };
  return { bus, voices, pairs, ctx, waves, importShapes, draw };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('CustomWaves', () => {
  it('sends a basic wave straight to the voices, loading nothing (REQ-basic-waves-are-unchanged)', () => {
    const { waves, voices, importShapes, ctx } = build();
    for (const w of [0, 1, 2, 3]) waves.setWave('osc1', w);
    for (const v of voices) expect(v.osc1.setWave.mock.calls).toEqual([[0], [1], [2], [3]]);
    expect(importShapes).not.toHaveBeenCalled();
    expect(ctx.createPeriodicWave).not.toHaveBeenCalled();
  });

  it('builds a built-in shape once for every voice and oscillator (REQ-one-wave-serves-every-voice)', async () => {
    const { waves, voices, ctx } = build();
    waves.setWave('osc1', ORGAN);
    waves.setWave('osc2', ORGAN);
    await settle();
    expect(ctx.createPeriodicWave).toHaveBeenCalledTimes(1);
    expect(ctx.createPeriodicWave).toHaveBeenCalledWith(expect.anything(), expect.anything(), { disableNormalization: true });
    const wave = voices[0]!.osc1.setShape.mock.calls[0]![1];
    for (const v of voices) for (const o of [v.osc1, v.osc2]) expect(o.setShape).toHaveBeenCalledWith(ORGAN, wave);
  });

  it('keeps the old wave when the load fails, and retries (REQ-shapes-load-on-first-use)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const load = vi.fn(async () => shapes).mockRejectedValueOnce(new Error('offline'));
    const { waves, voices } = build(load);
    waves.setWave('osc1', ORGAN);
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(voices[0]!.osc1.setShape).not.toHaveBeenCalled();
    expect(voices[0]!.osc1.setWave).not.toHaveBeenCalled();
    waves.setWave('osc1', ORGAN);
    await settle();
    expect(voices[0]!.osc1.setShape).toHaveBeenCalledTimes(1);
  });

  it('drops a wave that was left while it loaded', async () => {
    const { waves, voices } = build();
    waves.setWave('osc1', ORGAN);
    waves.setWave('osc1', SAW);
    await settle();
    expect(voices[0]!.osc1.setShape).not.toHaveBeenCalled();
    expect(voices[0]!.osc1.setWave).toHaveBeenLastCalledWith(SAW);
  });

  it('turns a preset load into one wave, from its final points (REQ-redraws-are-coalesced)', async () => {
    const { waves, ctx, draw } = build();
    waves.setWave('osc1', DRAW_WAVE);
    draw((i) => (i < 16 ? 1 : -1));
    await settle();
    expect(ctx.createPeriodicWave).toHaveBeenCalledTimes(1);
  });

  it('paces a drag and always lands its last point', async () => {
    const { waves, ctx, draw } = build();
    waves.setWave('osc1', DRAW_WAVE);
    await settle();
    for (let ms = 0; ms < 10 * REDRAW_MS; ms += 8) { draw((i) => Math.sin(i + ms)); await vi.advanceTimersByTimeAsync(8); }
    const during = ctx.createPeriodicWave.mock.calls.length;
    expect(during).toBeGreaterThan(5);
    expect(during).toBeLessThanOrEqual(12);
    draw((i) => (i % 2 ? 1 : -1));
    await vi.advanceTimersByTimeAsync(REDRAW_MS);
    const last = ctx.createPeriodicWave.mock.calls.at(-1) as unknown as [Float32Array, Float32Array];
    expect(Math.hypot(last[0][16]!, last[1][16]!)).toBeGreaterThan(0.1); // the alternating points
  });

  it('builds nothing for a drawing that is not playing', async () => {
    const { waves, ctx, importShapes, draw } = build();
    waves.setWave('osc1', SAW);
    draw((i) => i / 32);
    await vi.advanceTimersByTimeAsync(REDRAW_MS);
    expect(importShapes).not.toHaveBeenCalled();
    expect(ctx.createPeriodicWave).not.toHaveBeenCalled();
  });
});

describe('the pair policy hears of a wave first (cross-modulation.md REQ-an-fm-carrier-with-a-pulse-width-runs-in-the-pair)', () => {
  it('before any voice does', () => {
    const { waves, pairs, voices } = build();
    waves.setWave('osc2', 3);
    expect(pairs.setWave).toHaveBeenCalledWith('osc2', 3);
    expect(pairs.setWave.mock.invocationCallOrder[0]).toBeLessThan(voices[0]!.osc2.setWave.mock.invocationCallOrder[0]!);
  });
});

describe('Osc.setShape', () => {
  function makeOsc() {
    const ctx = makeMockAudioContext();
    const osc = new Osc(ctx as unknown as AudioContext);
    const node = ctx.createOscillator.mock.results[0]!.value as { type: string; setPeriodicWave: ReturnType<typeof vi.fn> };
    node.setPeriodicWave = vi.fn();
    return { osc, node };
  }
  const A = {} as PeriodicWave;
  const B = {} as PeriodicWave;

  it('writes the node only when the shape moved, and a basic wave returns after it', () => {
    const { osc, node } = makeOsc();
    osc.setShape(ORGAN, A);
    osc.setShape(ORGAN, A);
    expect(node.setPeriodicWave).toHaveBeenCalledTimes(1);
    osc.setShape(ORGAN, B);
    expect(node.setPeriodicWave).toHaveBeenLastCalledWith(B);
    node.type = 'custom';
    osc.setWave(SAW);
    expect(node.type).toBe('sawtooth');
    osc.setShape(ORGAN, B);
    expect(node.setPeriodicWave).toHaveBeenCalledTimes(3);
  });

  it('waits for the voice to wake (oscillators.md REQ-wave-writes-reach-only-a-heard-oscillator)', () => {
    const { osc, node } = makeOsc();
    osc.setAwake(false);
    osc.setShape(ORGAN, A);
    expect(node.setPeriodicWave).not.toHaveBeenCalled();
    osc.setAwake(true);
    expect(node.setPeriodicWave).toHaveBeenCalledWith(A);
  });
});
