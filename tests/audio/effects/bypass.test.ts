// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { BypassWrapper, DISCONNECT_DELAY_MS, DRAIN_DEFAULT_S } from '../../../src/audio/effects/effect';
import { RAMP_BYPASS } from '../../../src/audio/param-utils';
import { Compressor } from '../../../src/audio/effects/compressor';
import { Delay } from '../../../src/audio/effects/delay';
import { Reverb } from '../../../src/audio/effects/reverb';
import { Phaser } from '../../../src/audio/effects/phaser';
import { Dirt } from '../../../src/audio/effects/dirt';
import { makeMockAudioContext, installMockAudioWorkletNode, MockAudioWorkletNode } from '../mock-audio-context';

// An effect boots bypassed, so its constructor arms a real 300 ms disconnect
// timer whose callback calls `window.setTimeout` — on the real clock it can fire
// after this file's jsdom environment is torn down (`window is not defined`, an
// unhandled error that fails the run). Fake timers keep it inside the test.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

/**
 * True bypass (ADR-012, effects.md REQ-bypass-and-mix-are-a-crossfade/REQ-a-bypassed-effect-drains-before-disconnect): a bypassed wrapper disconnects
 * its own two edges so the processed DSP stops being rendered; un-bypassing
 * reconnects them *before* ramping.
 *
 * Since v8 the two edges go down in **two stages**, because dropping both at
 * once freezes the DSP rather than clearing it — a delay line keeps its ring
 * buffer, and re-enabling replays the previous song. So the input edge goes at
 * `DISCONNECT_DELAY_MS`, the effect quiesces any feedback loop, and the output
 * edge follows only after `drainSeconds()` of silence has washed through.
 */
describe('BypassWrapper true bypass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  type Spy = Mock<(...args: unknown[]) => unknown>;
  const DRAIN_MS = DRAIN_DEFAULT_S * 1000;

  function build(hooks?: { drainSeconds?: number; quiesce?: Spy }) {
    const ctx = makeMockAudioContext();
    const quiesce = hooks?.quiesce ?? vi.fn();
    const wrap = new BypassWrapper(ctx as unknown as AudioContext, 1, {
      drainSeconds: () => hooks?.drainSeconds ?? DRAIN_DEFAULT_S,
      quiesce: (on: boolean) => quiesce(on),
    });
    return {
      wrap,
      quiesce,
      inConnect: wrap.input.connect as unknown as Spy,
      inDisconnect: wrap.input.disconnect as unknown as Spy,
      outDisconnect: wrap.processedOut.disconnect as unknown as Spy,
      outConnect: wrap.processedOut.connect as unknown as Spy,
    };
  }

  /** Past both stages: the input cut, then the drain. */
  const settleTeardown = (drainMs = DRAIN_MS): void => {
    vi.advanceTimersByTime(DISCONNECT_DELAY_MS);
    vi.advanceTimersByTime(drainMs);
  };

  it('crossfades over RAMP_BYPASS, and disconnects well after it has settled', () => {
    const { wrap } = build();
    // effects.md REQ-toggling-an-effect-must-not-step-the-level: the swap gets its own constant, not RAMP_MEDIUM's 10 ms.
    const dryRamp = (wrap.dry.gain.setTargetAtTime as unknown as Spy).mock.calls.at(-1)!;
    const wetRamp = (wrap.wet.gain.setTargetAtTime as unknown as Spy).mock.calls.at(-1)!;
    expect(dryRamp[2]).toBe(RAMP_BYPASS);
    expect(wetRamp[2]).toBe(RAMP_BYPASS);

    // ADR-012's margin: the edge must not be cut while wet is still audible.
    // Ten time constants is e^-10 ~ -87 dB; we ship twelve.
    expect(DISCONNECT_DELAY_MS / 1000).toBeGreaterThanOrEqual(10 * RAMP_BYPASS);
  });

  it('boots bypassed and cuts the input first, the output only after the drain', () => {
    const { wrap, inDisconnect, outDisconnect, quiesce } = build({ drainSeconds: 2 });
    expect(inDisconnect).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DISCONNECT_DELAY_MS);
    expect(inDisconnect).toHaveBeenCalledExactlyOnceWith(wrap.processedIn);
    // The output edge is still up: the DSP has to keep rendering to empty itself.
    expect(outDisconnect).not.toHaveBeenCalled();
    expect(quiesce).toHaveBeenCalledExactlyOnceWith(true);

    vi.advanceTimersByTime(2000);
    expect(outDisconnect).toHaveBeenCalledExactlyOnceWith(wrap.wet);
  });

  it('a re-enable during the drain cancels it and undoes the quiesce (REQ-a-bypassed-effect-drains-before-disconnect)', () => {
    const { wrap, inConnect, outDisconnect, quiesce } = build({ drainSeconds: 2 });
    vi.advanceTimersByTime(DISCONNECT_DELAY_MS);      // input cut, draining
    vi.advanceTimersByTime(500);                      // still mid-drain

    wrap.setBypass(false);
    expect(inConnect).toHaveBeenLastCalledWith(wrap.processedIn);
    expect(quiesce).toHaveBeenLastCalledWith(false);

    // The pending output disconnect must not land afterwards.
    vi.advanceTimersByTime(5000);
    expect(outDisconnect).not.toHaveBeenCalled();
  });

  it('a fully drained effect reconnects both edges, in wiring order', () => {
    const { wrap, inConnect, outConnect, outDisconnect } = build();
    settleTeardown();
    expect(outDisconnect).toHaveBeenCalledExactlyOnceWith(wrap.wet);

    wrap.setBypass(false);
    // Output first, then input: the path is whole before anything can enter it.
    const outIdx = outConnect.mock.invocationCallOrder.at(-1)!;
    const inIdx = inConnect.mock.invocationCallOrder.at(-1)!;
    expect(outIdx).toBeLessThan(inIdx);
  });

  it('un-bypass reconnects both edges (before the ramp), bypass re-disconnects', () => {
    const { wrap, inConnect, inDisconnect, outConnect } = build();
    settleTeardown(); // fully torn down

    wrap.setBypass(false);
    expect(inConnect).toHaveBeenLastCalledWith(wrap.processedIn);
    expect(outConnect).toHaveBeenLastCalledWith(wrap.wet);

    wrap.setBypass(true);
    expect(inDisconnect).toHaveBeenCalledTimes(1); // not yet — ramp first
    vi.advanceTimersByTime(DISCONNECT_DELAY_MS);
    expect(inDisconnect).toHaveBeenCalledTimes(2);
  });

  it('a rapid bypass→un-bypass toggle never disconnects mid-ramp', () => {
    const { inDisconnect, wrap } = build();
    wrap.setBypass(false); // cancels the boot-time disconnect

    wrap.setBypass(true);
    vi.advanceTimersByTime(DISCONNECT_DELAY_MS / 2);
    wrap.setBypass(false); // re-enabled before the delay elapsed

    vi.advanceTimersByTime(DISCONNECT_DELAY_MS * 4);
    expect(inDisconnect).not.toHaveBeenCalled();
  });

  it('setMix while bypassed-and-disconnected does not reconnect', () => {
    const { wrap, inConnect } = build();
    settleTeardown(); // fully torn down
    const connectsBefore = inConnect.mock.calls.length;

    wrap.setMix(0.5);
    expect(inConnect.mock.calls.length).toBe(connectsBefore);
  });

  it('compressor attach while bypassed-and-disconnected stays intact on enable', () => {
    installMockAudioWorkletNode();
    const ctx = makeMockAudioContext();
    const comp = new Compressor(ctx as unknown as AudioContext, 'vca');
    const inConnect = comp.input.connect as unknown as ReturnType<typeof vi.fn>;
    const inDisconnect = comp.input.disconnect as unknown as ReturnType<typeof vi.fn>;
    // Constructor wired input→dry then input→processedIn.
    const processedIn = inConnect.mock.calls[1]![0];

    vi.advanceTimersByTime(DISCONNECT_DELAY_MS);
    expect(inDisconnect).toHaveBeenCalledWith(processedIn);
    vi.advanceTimersByTime(DRAIN_MS);

    comp.attachWorklet(); // splices processedIn → worklet → processedOut internally
    const worklet = MockAudioWorkletNode.instances[0]!;
    expect(worklet.connect).toHaveBeenCalled(); // node.output → processedOut held

    comp.setBypass(false);
    expect(inConnect).toHaveBeenLastCalledWith(processedIn); // wrapper edge back
  });
});

/**
 * The per-effect drain declarations (effects.md REQ-a-bypassed-effect-drains-before-disconnect). These are the numbers
 * that decide whether a re-enabled effect is silent or replays the last song, so
 * they are pinned against the real classes rather than the wrapper's default.
 */
describe('what each effect declares about its own memory (REQ-a-bypassed-effect-drains-before-disconnect)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  type Drainable = { drainSeconds(): number; quiesce(on: boolean): void };
  const asDrainable = (fx: object): Drainable => fx as unknown as Drainable;

  it('the delay declares its whole buffer, and zeroes feedback to empty it', () => {
    const ctx = makeMockAudioContext();
    const delay = new Delay(ctx as unknown as AudioContext);
    // The DelayNode is created with a 2 s maximum; silence in for that long is
    // silence throughout, whatever the read pointer is doing.
    expect(asDrainable(delay).drainSeconds()).toBe(2);

    const fb = (delay as unknown as { feedback: GainNode }).feedback.gain as unknown as {
      setValueAtTime: ReturnType<typeof vi.fn>;
    };
    delay.setFeedback(0.9);
    asDrainable(delay).quiesce(true);
    expect(fb.setValueAtTime).toHaveBeenLastCalledWith(0, expect.any(Number));

    // A knob move while quiesced is recorded, not applied …
    delay.setFeedback(0.4);
    expect(fb.setValueAtTime).toHaveBeenLastCalledWith(0, expect.any(Number));
    // … and the restore lands on what the knob says NOW, not on 0.9.
    asDrainable(delay).quiesce(false);
    expect(fb.setValueAtTime).toHaveBeenLastCalledWith(0.4, expect.any(Number));
  });

  it('the reverb declares its IR length, which a perf tier caps', () => {
    const ctx = makeMockAudioContext();
    expect(asDrainable(new Reverb(ctx as unknown as AudioContext)).drainSeconds()).toBe(4);
    expect(asDrainable(new Reverb(ctx as unknown as AudioContext, { maxIrS: 1.5 })).drainSeconds())
      .toBe(1.5);
  });

  it('the phaser declares its short feedback loop', () => {
    const ctx = makeMockAudioContext();
    expect(asDrainable(new Phaser(ctx as unknown as AudioContext)).drainSeconds()).toBe(0.1);
  });

  it('a stateless effect takes the default and quiesces nothing', () => {
    const ctx = makeMockAudioContext();
    const dist = new Dirt(ctx as unknown as AudioContext);
    expect(asDrainable(dist).drainSeconds()).toBe(DRAIN_DEFAULT_S);
    expect(() => asDrainable(dist).quiesce(true)).not.toThrow();
  });
});
