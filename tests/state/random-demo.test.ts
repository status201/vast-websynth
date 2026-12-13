import { describe, it, expect } from 'vitest';
import { demoNames, randomDemoName } from '../../src/state/song';

/**
 * empty-play-hint.md REQ-the-random-demo-is-a-showcase — the empty-play modal's
 * dice skip the Illusion series. Names are injected, never read from the shipped
 * demos, so renaming a demo cannot break this test.
 */

/** A random source that returns each of `n` evenly spaced values in turn. */
const sweep = (n: number): number[] => Array.from({ length: n }, (_, i) => i / n);

describe('randomDemoName (REQ-the-random-demo-is-a-showcase)', () => {
  const names = ['Alpha', 'Illusion 40', 'Beta', 'Illusion 99', 'Gamma', 'Illusion 12'];

  it('never picks an Illusion demo, whatever the random source returns', () => {
    const picks = new Set(sweep(60).map((r) => randomDemoName(names, () => r)));
    expect([...picks].sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('keeps a name that merely contains the word', () => {
    expect(randomDemoName(['Grand Illusion'], () => 0)).toBe('Grand Illusion');
    expect(randomDemoName(['Illusionist', 'Illusion 40'], () => 0)).toBe('Illusionist');
  });

  it('falls back to every demo when only Illusions exist', () => {
    expect(randomDemoName(['Illusion 40', 'Illusion 99'], () => 0.99)).toBe('Illusion 99');
  });

  it('yields nothing for an empty library', () => {
    expect(randomDemoName([], () => 0.5)).toBeUndefined();
  });

  it('defaults to the real demo list and returns one of it', () => {
    // No assumption about which demos ship: only that the pick is one of them.
    expect(demoNames()).toContain(randomDemoName());
  });
});
