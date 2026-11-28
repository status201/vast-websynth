import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installLocalStorageMock } from '../storage-mock';

/**
 * presets.md REQ-the-factory-bank-loads-after-boot: the factory sounds sit
 * behind an import(); the names and the boot patch do not. Each case loads a
 * fresh copy of the preset module, so "before the bank loaded" is real.
 */

beforeEach(() => {
  installLocalStorageMock();
  vi.resetModules();
});
afterEach(() => {
  vi.doUnmock('../../src/state/factory-presets');
});

const fresh = async () => (await import('../../src/state/preset')).Presets;

describe('the factory bank loads after boot (presets.md REQ-the-factory-bank-loads-after-boot)', () => {
  it('FACTORY_NAMES are the bank\'s keys, in bank order', async () => {
    const { FACTORY_NAMES } = await import('../../src/state/preset');
    const { FACTORY } = await import('../../src/state/factory-presets');
    expect([...FACTORY_NAMES]).toEqual(Object.keys(FACTORY));
  });

  it('the boot patch is the bank\'s basic sound', async () => {
    const { BASIC_PRESET } = await import('../../src/state/preset-basic');
    const { FACTORY } = await import('../../src/state/factory-presets');
    expect(FACTORY['basic']).toBe(BASIC_PRESET);
  });

  it('names, isFactory and basic need nothing loaded; other sounds wait for ready()', async () => {
    const Presets = await fresh();
    expect(Presets.list()).toContain('ember');
    expect(Presets.isFactory('ember')).toBe(true);
    expect(Presets.load('basic')).not.toBeNull();
    expect(Presets.load('ember')).toBeNull();
    expect(() => Presets.factory()).toThrow(/ready/);

    await Presets.ready();
    expect(Presets.load('ember')).toEqual(Presets.factory()['ember']);
  });

  it('ready() imports once, however many callers ask', async () => {
    const Presets = await fresh();
    const [a, b] = await Promise.all([Presets.ready(), Presets.ready()]);
    expect(a).toBe(b);
  });

  it('a failed load seeds nothing, never rejects, and the next call retries', async () => {
    let fail = true;
    vi.doMock('../../src/state/factory-presets', async (orig) => {
      if (fail) throw new Error('chunk missing');
      return orig();
    });
    const Presets = await fresh();
    await expect(Presets.ensureFactoryPresets()).resolves.toBeUndefined();
    expect(localStorage.length).toBe(0);
    await expect(Presets.ready()).rejects.toThrow();

    fail = false;
    vi.resetModules(); // the module registry caches the failed import; a reload retries for real
    const bank = await Presets.ready();
    expect(Object.keys(bank)).toContain('ember');
  });

  it('without the bank, modified() counts only non-factory names, never a false edit', async () => {
    vi.doMock('../../src/state/factory-presets', () => { throw new Error('chunk missing'); });
    const Presets = await fresh();
    Presets.save('My Lead', { 'filter.cutoff': 50 });
    Presets.save('bass', { 'filter.cutoff': 12.5 }); // an edited factory slot: unknowable without the bank
    expect(Presets.modified()).toEqual(['My Lead']);
  });
});
