// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Clock } from '../../../src/audio/transport/clock';
import { TimeoutTimer } from '../../../src/audio/transport/tick-timer';
import { TransportLoop } from '../../../src/audio/transport/transport-loop';
import { LoopDriver } from '../../../src/audio/transport/loop-driver';
import { StepRouterChain } from '../../../src/audio/transport/step-router-chain';
import { SongHandover } from '../../../src/audio/transport/song-handover';

/**
 * playlist-playback.md — the handover against a REAL `Clock` on the injected
 * `TimeoutTimer` (the loop-driver.test.ts rig), sharing the router slot with a
 * real loop driver exactly as the Engine wires them.
 */
function rig(over: { songBars?: number; canSeek?: boolean } = {}) {
  vi.useFakeTimers();
  const ctx = { currentTime: 0 } as { currentTime: number };
  const clock = new Clock(ctx as unknown as AudioContext, { timer: new TimeoutTimer() });
  clock.setBpm(120); // one 16th = 0.125 s
  const ev: Array<{ step: number; when: number }> = [];
  clock.onTick((step, when) => ev.push({ step, when }));
  const state = { songBars: over.songBars ?? 2, canSeek: over.canSeek ?? true };
  const loop = new TransportLoop();
  const chain = new StepRouterChain(clock);
  new LoopDriver({
    clock: { setStepRouter: chain.slot(), get playing() { return clock.playing; }, get cue() { return clock.cue; } },
    loop,
    songBars: () => state.songBars,
    canSeek: () => state.canSeek,
    seekTo: (s) => { clock.seek(s); return true; },
  });
  const handover = new SongHandover({
    clock,
    setRouter: chain.slot(),
    songBars: () => state.songBars,
    canSeek: () => state.canSeek,
    loopEngaged: () => loop.engaged,
    barTicks: () => 16,
  });
  /** What a landing does: the apply funnel's seekTo(0). */
  const landing = (ok: () => boolean = () => true) => vi.fn(() => {
    if (!ok()) return false;
    clock.seek(0);
    return true;
  });
  const wake = (n = 1): void => {
    for (let i = 0; i < n; i++) { ctx.currentTime += 0.125; vi.advanceTimersByTime(25); }
  };
  return { clock, ev, loop, handover, state, landing, wake };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('SongHandover', () => {
  // REQ-a-song-changes-on-its-last-bar-line, REQ-passes-are-counted-at-the-wrap
  it('lands on the wrap after its passes, and step 0 follows on the same grid', () => {
    const { clock, ev, handover, landing, wake } = rig();
    const land = landing();
    handover.arm({ at: 'wrap', passes: 2, land });
    clock.start();
    wake(70);
    clock.stop();

    expect(land).toHaveBeenCalledTimes(1);
    const steps = ev.map((e) => e.step);
    const i63 = steps.indexOf(63);
    expect(steps.slice(0, i63 + 1)).toEqual([...Array(64).keys()]); // two whole passes
    expect(steps[i63 + 1]).toBe(0);
    expect(ev[i63 + 1]!.when - ev[i63]!.when).toBeCloseTo(0.125, 9);
    expect(handover.armed).toBe(false);
  });

  it('a land that arms the next song keeps the router installed', () => {
    const { clock, handover, wake } = rig({ songBars: 1 });
    const lands: number[] = [];
    const land = (): boolean => {
      lands.push(clock.step);
      clock.seek(0);
      handover.arm({ at: 'wrap', passes: 1, land });
      return true;
    };
    handover.arm({ at: 'wrap', passes: 1, land });
    clock.start();
    wake(40);
    clock.stop();
    expect(lands.length).toBeGreaterThanOrEqual(2);
    expect(handover.armed).toBe(true);
  });

  // REQ-passes-are-counted-at-the-wrap — not ready plays the song again
  it('a land that is not ready is tried again at the next wrap', () => {
    const { clock, ev, handover, landing, wake } = rig();
    let ready = false;
    const land = landing(() => {
      const was = ready;
      ready = true;
      return was;
    });
    handover.arm({ at: 'wrap', passes: 1, land });
    clock.start();
    wake(70);
    clock.stop();

    expect(land).toHaveBeenCalledTimes(2);
    const steps = ev.map((e) => e.step);
    expect(steps).toContain(32); // the first wrap played on: the song again, from its own step 32
    expect(steps[steps.indexOf(63) + 1]).toBe(0);
  });

  // REQ-a-loop-holds-the-playlist
  it('an engaged loop holds the playlist', () => {
    const { clock, loop, handover, landing, wake } = rig();
    const land = landing();
    handover.arm({ at: 'wrap', passes: 1, land });
    clock.seek(16);
    loop.setEnabled(true);
    loop.pick(1);
    loop.pick(1);
    clock.start();
    wake(80);
    clock.stop();
    expect(land).not.toHaveBeenCalled();
  });

  // REQ-no-handover-while-a-seek-is-refused
  it('counts nothing and lands nothing while a seek is refused', () => {
    const { clock, ev, state, handover, landing, wake } = rig({ canSeek: false });
    const land = landing();
    handover.arm({ at: 'wrap', passes: 1, land });
    clock.start();
    wake(40);
    expect(land).not.toHaveBeenCalled();
    expect(ev.map((e) => e.step)).toContain(40);
    state.canSeek = true;
    wake(40);
    clock.stop();
    expect(land).toHaveBeenCalledTimes(1); // the first wrap after the refusal ended — none counted before
  });

  // REQ-next-and-prev-start-the-transition-now
  it('a step plan lands on the first bar line at or after its step', () => {
    const { clock, ev, handover, landing, wake } = rig({ songBars: 8 });
    const land = landing();
    clock.start();
    wake(5); // mid-bar 1
    handover.arm({ at: 'step', step: clock.step, land });
    expect(handover.ticksLeft()).toBe(16 - clock.step);
    wake(30);
    clock.stop();
    const steps = ev.map((e) => e.step);
    expect(land).toHaveBeenCalledTimes(1);
    expect(steps[steps.indexOf(15) + 1]).toBe(0);
  });

  it('ticksLeft counts the passes still to play', () => {
    const { clock, handover, landing } = rig();
    handover.arm({ at: 'wrap', passes: 3, land: landing() });
    clock.seek(8);
    expect(handover.ticksLeft()).toBe(24 + 2 * 32);
    handover.disarm();
    expect(handover.ticksLeft()).toBeNull();
  });
});
