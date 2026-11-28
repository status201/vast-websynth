// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createPresetPicker, type PresetPickDeps } from '../../src/ui/shell/preset-pick';
import { PresetSession } from '../../src/state/preset-session';

/**
 * The header's preset pick while the factory bank may still be loading
 * (presets.md REQ-the-factory-bank-loads-after-boot): a user preset never waits,
 * a factory name waits for the bank even when stored, a failed load falls back
 * to a stored slot or changes nothing, and a waiting pick yields to a later pick
 * or to a sound another route made active.
 */

const SNAP = { 'filter.cutoff': 50 };
const SEED = { 'filter.cutoff': 40 };   // an older stored seed
const FRESH = { 'filter.cutoff': 60 };  // what load() serves once the bank is in

function harness(over: Partial<PresetPickDeps> = {}) {
  let active = '';
  let generation = 0;
  let bankIn = false;
  let releaseBank: (v: unknown) => void = () => {};
  const bank = new Promise<unknown>((r) => { releaseBank = r; });
  const stored = new Map<string, Record<string, number>>([['mine', SNAP]]);
  const deps: PresetPickDeps = {
    songSound: () => null,
    load: (name) => (bankIn && name !== 'mine' ? FRESH : stored.get(name) ?? null),
    isFactory: (name) => name !== 'mine',
    bankLoaded: () => bankIn,
    loadBank: vi.fn(() => bank),
    settleBank: vi.fn(() => bank),
    generation: () => generation,
    apply: vi.fn(),
    setActive: (name) => { active = name; generation++; },
    restoreDisplay: vi.fn(),
    ...over,
  };
  const pick = createPresetPicker(deps);
  return {
    deps, pick, stored,
    land: (v: unknown = {}) => { if (v) bankIn = true; releaseBank(v); },
    /** Another route (a song load, a Save) makes a sound active. */
    elsewhere: (name: string) => { active = name; generation++; },
    active: () => active,
  };
}

describe('the header preset pick (presets.md REQ-the-factory-bank-loads-after-boot)', () => {
  it('a later pick wins over a factory pick still waiting for the bank', async () => {
    const h = harness();
    const slow = h.pick('squelch');           // factory name: waits
    await h.pick('mine');                     // user preset: applied at once
    expect(h.active()).toBe('mine');
    h.land();
    await slow;
    expect(h.active()).toBe('mine');          // the stale pick was dropped
    expect(h.deps.apply).toHaveBeenCalledTimes(1);
  });

  it('a user preset needs nothing loaded', async () => {
    const h = harness();
    await h.pick('mine');
    expect(h.deps.loadBank).not.toHaveBeenCalled();
    expect(h.deps.settleBank).not.toHaveBeenCalled();
    expect(h.deps.apply).toHaveBeenCalledWith(SNAP);
  });

  it('once the bank is in, a factory pick waits for nothing', async () => {
    const h = harness();
    h.land();
    await h.pick('bass');
    expect(h.deps.loadBank).not.toHaveBeenCalled();
    expect(h.deps.settleBank).not.toHaveBeenCalled();
    expect(h.active()).toBe('bass');
  });

  it('an unstored factory name waits for the bank, then applies', async () => {
    const h = harness();
    const p = h.pick('ember');
    h.land();
    await p;
    expect(h.deps.loadBank).toHaveBeenCalledTimes(1);
    expect(h.deps.apply).toHaveBeenCalledWith(FRESH);
    expect(h.active()).toBe('ember');
  });

  it('a failed bank load changes nothing and restores the selector', async () => {
    const h = harness({ loadBank: vi.fn(async () => null) });
    await h.pick('ember');
    expect(h.deps.apply).not.toHaveBeenCalled();
    expect(h.active()).toBe('');
    expect(h.deps.restoreDisplay).toHaveBeenCalledTimes(1);
  });

  // Regression: a stored factory slot used to apply at once, so an older seed
  // played before the bank could correct it.
  it('a stored factory slot waits for the bank, then applies the corrected sound', async () => {
    const h = harness();
    h.stored.set('ember', SEED);
    const p = h.pick('ember');
    expect(h.deps.apply).not.toHaveBeenCalled();
    h.land();
    await p;
    expect(h.deps.settleBank).toHaveBeenCalledTimes(1);
    expect(h.deps.loadBank).not.toHaveBeenCalled(); // quiet: there is a fallback
    expect(h.deps.apply).toHaveBeenCalledWith(FRESH);
    expect(h.active()).toBe('ember');
  });

  it('a stored factory slot still plays if the bank fails', async () => {
    const h = harness();
    h.stored.set('ember', SEED);
    const p = h.pick('ember');
    h.land(null);
    await p;
    expect(h.deps.apply).toHaveBeenCalledWith(SEED);
    expect(h.deps.restoreDisplay).not.toHaveBeenCalled();
    expect(h.active()).toBe('ember');
  });

  // Regression: `seq` only counted header picks, so a song loaded while the
  // pick waited was overwritten when the bank landed.
  it('a waiting pick is dropped when another route makes a sound active', async () => {
    const h = harness();
    const p = h.pick('ember');
    h.elsewhere('Some Demo');
    h.land();
    await p;
    expect(h.deps.apply).not.toHaveBeenCalled();
    expect(h.active()).toBe('Some Demo');
  });

  it('an edit while waiting does not drop the pick, but a song load does', async () => {
    const session = new PresetSession();
    const h = harness({ generation: () => session.generation });
    const p = h.pick('ember');
    session.markDirty();                      // the player nudges a knob meanwhile
    h.land();
    await p;
    expect(h.deps.apply).toHaveBeenCalledWith(FRESH);
    expect(h.active()).toBe('ember');

    const before = session.generation;
    session.setActiveSong('Some Demo', SNAP);
    expect(session.generation).toBeGreaterThan(before);
  });
});
