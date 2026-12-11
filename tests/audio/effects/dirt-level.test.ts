// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Dirt } from '../../../src/audio/effects/dirt';
import { DISCONNECT_DELAY_MS } from '../../../src/audio/effects/effect';
import { ParamBus, registerDefaults } from '../../../src/state/params';
import { makeMockAudioContext, type MockAudioParam } from '../mock-audio-context';

/**
 * dirt-types.md REQ-dirt-has-an-output-level: LEVEL scales Dirt's whole output
 * (after the wrapper's wet/dry sum), only while Dirt is on, and touches nothing
 * that shapes the sound. Whether it *sounds* unchanged is heard, not asserted
 * (ADR-010); this pins the wiring and the gains.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

function bound(prefix: 'fx.dist' | 'fx.sampler.dist' = 'fx.dist') {
  const ctx = makeMockAudioContext(48000);
  const dirt = new Dirt(ctx as unknown as AudioContext);
  const bus = new ParamBus();
  registerDefaults(bus);
  bus.set(`${prefix}.on`, 1);
  dirt.bind(bus, prefix);
  vi.advanceTimersByTime(DISCONNECT_DELAY_MS + 100);
  const d = dirt as any;
  const gain = (n: { gain: MockAudioParam }) => n.gain.setTargetAtTime.mock.lastCall?.[0] as number | undefined;
  return { dirt, bus, d, gain };
}

describe('Dirt LEVEL (REQ-dirt-has-an-output-level)', () => {
  it('is the output: the node after the wrapper sums wet and dry', () => {
    const { dirt, d } = bound();
    expect(dirt.output).toBe(d.level);
    expect(dirt.output).not.toBe(d.wrap.output);
    expect(d.wrap.output.connect).toHaveBeenCalledWith(d.level);
  });

  it('defaults to 0 dB on both buses, so an older song sounds the same', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    for (const p of ['fx.dist', 'fx.sampler.dist']) {
      expect(bus.get(`${p}.level`)).toBe(0);
      expect(bus.def(`${p}.level`)).toMatchObject({ min: -24, max: 6 });
    }
    const { d, gain } = bound();
    expect(gain(d.level) ?? d.level.gain.value).toBe(1);
  });

  it('sets the output gain in dB and leaves every sound-shaping gain alone', () => {
    const { bus, d, gain } = bound();
    const before = {
      pre: gain(d.nodes.preGain), post: gain(d.nodes.postGain),
      wet: gain(d.wrap.wet), dry: gain(d.wrap.dry),
    };
    bus.set('fx.dist.level', -12);
    expect(gain(d.level)).toBeCloseTo(10 ** (-12 / 20), 10);
    expect({
      pre: gain(d.nodes.preGain), post: gain(d.nodes.postGain),
      wet: gain(d.wrap.wet), dry: gain(d.wrap.dry),
    }).toEqual(before);
  });

  it('is unity while Dirt is off, and comes back when it is switched on', () => {
    const { bus, d, gain } = bound();
    bus.set('fx.dist.level', -12);
    bus.set('fx.dist.on', 0);
    expect(gain(d.level)).toBe(1);
    bus.set('fx.dist.level', -6); // moved while off: still a passthrough
    expect(gain(d.level)).toBe(1);
    bus.set('fx.dist.on', 1);
    expect(gain(d.level)).toBeCloseTo(10 ** (-6 / 20), 10);
  });

  it('works the same on the sampler\'s Dirt', () => {
    const { bus, d, gain } = bound('fx.sampler.dist');
    bus.set('fx.sampler.dist.level', 3);
    expect(gain(d.level)).toBeCloseTo(10 ** (3 / 20), 10);
  });
});
