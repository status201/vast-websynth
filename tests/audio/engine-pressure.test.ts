// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { Engine } from '../../src/audio/engine';

/**
 * The Engine's share of key pressure (mod-matrix.md
 * REQ-pressure-is-a-per-voice-source): a key reaches the notes it sounded, and the
 * arp's voices get the strongest. On a structural stub, as `handleNote` is tested.
 */
function engineLike(arpOn: boolean) {
  const polyphony = { setNotePressure: vi.fn(), setPoolPressure: vi.fn() };
  const stub = {
    polyphony,
    heldIn: new Map([[60, { notes: [60, 64, 67], holders: new Set(['midi']) }]]),
    arpPassthroughSuppressed: arpOn,
    setKeyPressure: Engine.prototype.setKeyPressure,
    setPoolPressure: Engine.prototype.setPoolPressure,
  } as unknown as Engine;
  return { polyphony, stub };
}

describe('Engine key pressure', () => {
  it('a key presses every note chord memory gave it', () => {
    const { polyphony, stub } = engineLike(false);
    stub.setKeyPressure(60, 0.5);
    expect(polyphony.setNotePressure).toHaveBeenCalledWith([60, 64, 67], 0.5);
  });

  it('a key that sounds nothing presses nothing', () => {
    const { polyphony, stub } = engineLike(false);
    stub.setKeyPressure(61, 0.5);
    expect(polyphony.setNotePressure).not.toHaveBeenCalled();
  });

  it('the strongest pressure reaches the pool only while the arp owns the notes', () => {
    const on = engineLike(true);
    on.stub.setPoolPressure(0.7);
    expect(on.polyphony.setPoolPressure).toHaveBeenCalledWith(0.7);
    const off = engineLike(false);
    off.stub.setPoolPressure(0.7);
    expect(off.polyphony.setPoolPressure).toHaveBeenCalledWith(0);
  });
});
