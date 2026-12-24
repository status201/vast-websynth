import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { DrumKits } from '../../src/state/drum-kit-store';
import { DRUM_KITS, KIT_CUSTOM, ownKitName } from '../../src/state/drum-kits';
import { MAX_NAME_CHARS } from '../../src/state/limits';
import { installLocalStorageMock } from '../storage-mock';

/** The saved drum kits (specs/features/drum-kits.md). */
let store: Map<string, string>;
beforeEach(() => { store = installLocalStorageMock(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('DrumKits', () => {
  it('saves rounded, lists by name, loads and removes', () => {
    DrumKits.save('kit 10', { 'drum.t0.tune': 1.23456789 });
    DrumKits.save('Kit 2', { 'drum.choke': 1 });
    expect(DrumKits.list()).toEqual(['Kit 2', 'kit 10']);
    expect(DrumKits.load('kit 10')).toEqual({ 'drum.t0.tune': 1.235 });
    DrumKits.remove('kit 10');
    expect(DrumKits.list()).toEqual(['Kit 2']);
    expect(DrumKits.load('kit 10')).toBeNull();
  });

  it('never takes a factory name or Custom (REQ-a-saved-kit-never-takes-a-factory-name)', () => {
    for (const name of [...Object.keys(DRUM_KITS), KIT_CUSTOM]) expect(ownKitName(name)).toBe(`${name} 2`);
    expect(DrumKits.save(' 808 ', {})).toBe('808 2');
    expect(DrumKits.list()).toEqual(['808 2']);
    expect(ownKitName('   ')).toBe('');
    expect(ownKitName('x'.repeat(500)).length).toBeLessThanOrEqual(MAX_NAME_CHARS);
  });

  it('a slot that cannot be read is left out of the entries', () => {
    DrumKits.save('good', { 'drum.choke': 1 });
    DrumKits.save('bad', {});
    store.set('websynth.drumkit.bad', '{"drum.choke":');
    expect(DrumKits.entries(DrumKits.list())).toEqual({ good: { 'drum.choke': 1 } });
    store.set('websynth.drumkit.bad', '{"drum.choke":"loud","drum.level":0.5}');
    expect(DrumKits.load('bad')).toEqual({ 'drum.level': 0.5 });
  });

  it('a refused write throws and lists nothing', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => DrumKits.save('Dub', {})).toThrow();
    expect(DrumKits.list()).toEqual([]);
  });
});
