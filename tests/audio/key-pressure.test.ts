import { describe, it, expect } from 'vitest';
import { KeyPressure } from '../../src/audio/key-pressure';

/** midi-input.md REQ-pressure-belongs-to-its-keys. Keys are `channel * 128 + note`. */
const key = (channel: number, note: number): number => channel * 128 + note;

describe('KeyPressure', () => {
  it('reads the larger of a key\'s own pressure and its channel\'s', () => {
    const p = new KeyPressure();
    p.setChannel('a', 1, 0.4);
    p.setKey('a', key(1, 60), 0.9);
    expect(p.of('a', key(1, 60))).toBe(0.9);
    expect(p.of('a', key(1, 64))).toBe(0.4);
    p.setKey('a', key(1, 60), 0.1);
    expect(p.of('a', key(1, 60))).toBe(0.4);
  });

  it('keeps channels and ports apart', () => {
    const p = new KeyPressure();
    p.setChannel('a', 1, 0.5);
    expect(p.of('a', key(2, 60))).toBe(0);
    expect(p.of('b', key(1, 60))).toBe(0);
    expect(p.channelPressed('a', 1)).toBe(true);
    expect(p.channelPressed('a', 2)).toBe(false);
  });

  it('a press back at 0 is forgotten', () => {
    const p = new KeyPressure();
    p.setChannel('a', 1, 0.5);
    p.setChannel('a', 1, 0);
    expect(p.channelPressed('a', 1)).toBe(false);
    expect(p.clearPort('a')).toBe(false);
  });

  it('strongest spans everything, and each way of letting go says whether it was pressing', () => {
    const p = new KeyPressure();
    p.setKey('a', key(1, 60), 0.3);
    p.setKey('a', key(2, 62), 0.6);
    p.setChannel('b', 1, 0.8);
    expect(p.strongest()).toBe(0.8);
    expect(p.clearPort('b')).toBe(true);
    expect(p.strongest()).toBe(0.6);
    expect(p.clearChannel('a', 2)).toBe(true);
    expect(p.clearChannel('a', 2)).toBe(false);
    expect(p.strongest()).toBe(0.3);
    expect(p.releaseKey('a', key(1, 60))).toBe(true);
    expect(p.releaseKey('a', key(1, 60))).toBe(false);
    expect(p.strongest()).toBe(0);
  });
});
