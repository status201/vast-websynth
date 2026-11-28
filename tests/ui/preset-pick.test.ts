// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createPresetPicker, type PresetPickDeps } from '../../src/ui/shell/preset-pick';

/**
 * The header's preset pick while the factory bank may still be loading
 * (presets.md REQ-the-factory-bank-loads-after-boot): a stored slot never waits,
 * a failed load changes nothing, and the latest pick wins.
 */

const SNAP = { 'filter.cutoff': 50 };

function harness(over: Partial<PresetPickDeps> = {}) {
  let active = '';
  let releaseBank: (v: unknown) => void = () => {};
  const bank = new Promise<unknown>((r) => { releaseBank = r; });
  const loaded = new Set<string>(['mine']); // stored slots, or factory sounds once the bank is in
  const deps: PresetPickDeps = {
    songSound: () => null,
    load: (name) => (loaded.has(name) ? SNAP : null),
    isFactory: (name) => name !== 'mine',
    loadBank: vi.fn(() => bank),
    apply: vi.fn(),
    setActive: (name) => { active = name; },
    restoreDisplay: vi.fn(),
    ...over,
  };
  const pick = createPresetPicker(deps);
  return { deps, pick, loaded, releaseBank, active: () => active };
}

describe('the header preset pick (presets.md REQ-the-factory-bank-loads-after-boot)', () => {
  it('a later pick wins over a factory pick still waiting for the bank', async () => {
    const h = harness();
    const slow = h.pick('squelch');           // unstored factory name: waits
    await h.pick('mine');                     // stored: applied at once
    expect(h.active()).toBe('mine');
    h.loaded.add('squelch');
    h.releaseBank({});
    await slow;
    expect(h.active()).toBe('mine');          // the stale pick was dropped
    expect(h.deps.apply).toHaveBeenCalledTimes(1);
  });

  it('a stored factory slot needs nothing loaded', async () => {
    const h = harness();
    h.loaded.add('bass');
    await h.pick('bass');
    expect(h.deps.loadBank).not.toHaveBeenCalled();
    expect(h.active()).toBe('bass');
  });

  it('an unstored factory name waits for the bank, then applies', async () => {
    const h = harness();
    const p = h.pick('ember');
    h.loaded.add('ember');
    h.releaseBank({});
    await p;
    expect(h.deps.loadBank).toHaveBeenCalledTimes(1);
    expect(h.deps.apply).toHaveBeenCalledTimes(1);
    expect(h.active()).toBe('ember');
  });

  it('a failed bank load changes nothing and restores the selector', async () => {
    const h = harness({ loadBank: vi.fn(async () => null) });
    await h.pick('ember');
    expect(h.deps.apply).not.toHaveBeenCalled();
    expect(h.active()).toBe('');
    expect(h.deps.restoreDisplay).toHaveBeenCalledTimes(1);
  });
});
