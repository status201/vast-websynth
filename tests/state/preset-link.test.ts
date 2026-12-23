import { describe, it, expect } from 'vitest';
import {
  parsePresetLink, sparsePresetLinkFile, encodePresetLink, decodePresetLink, readPresetLink, buildPresetShareUrl,
} from '../../src/state/preset-link';
import { parseSongLink } from '../../src/state/song-link';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { FACTORY } from '../../src/state/factory-presets';
import { defaultPatchParams } from '../../src/state/preset-validate';
import { sameSnapshot } from '../../src/state/preset-file';
import type { PresetFile, PresetBankFile } from '../../src/state/preset-file';

/** preset-share-link.md — the pure half of a sound link. */

const mkBus = (): ParamBus => { const b = new ParamBus(); registerDefaults(b); return b; };

describe('parsePresetLink', () => {
  it('recognises #preset= and nothing else', () => {
    expect(parsePresetLink('#preset=abc-_1')).toEqual({ payload: 'abc-_1' });
    expect(parsePresetLink('#song=abc')).toBeNull();
    expect(parsePresetLink('')).toBeNull();
  });

  it('a hash carrying both is a song link first (REQ-a-preset-link-opens-the-import-wizard, edge)', () => {
    // The boot asks parsePresetLink only when parseSongLink found nothing.
    expect(parseSongLink('#song=a&preset=b')).toEqual({ kind: 'data', payload: 'a' });
  });

  it('builds <origin>/#preset=<payload>', () => {
    expect(buildPresetShareUrl('https://synth.example', 'xyz')).toBe('https://synth.example/#preset=xyz');
  });
});

describe('a sparse link (REQ-a-preset-link-carries-a-sparse-preset)', () => {
  it('names only the params off their defaults', () => {
    const bus = mkBus();
    const snap = { ...defaultPatchParams(bus), 'filter.cutoff': 40 };
    const file = sparsePresetLinkFile(bus, 'One', { One: snap }) as PresetFile;
    expect(file.format).toBe('websynth-preset');
    expect(file.params).toEqual({ 'filter.cutoff': 40 });
  });

  it('keeps an id this build does not know (forward compatible)', () => {
    const bus = mkBus();
    const file = sparsePresetLinkFile(bus, 'One', { One: { 'future.knob': 0.5 } }) as PresetFile;
    expect(file.params).toEqual({ 'future.knob': 0.5 });
  });

  it('a bank stays a bank, each sound sparse', () => {
    const bus = mkBus();
    const file = sparsePresetLinkFile(bus, 'Two', {
      a: { ...defaultPatchParams(bus), 'filter.cutoff': 40 },
      b: { ...defaultPatchParams(bus), 'filter.resonance': 2 },
    }) as PresetBankFile;
    expect(file.format).toBe('websynth-preset-bank');
    expect(file.presets).toEqual({ a: { 'filter.cutoff': 40 }, b: { 'filter.resonance': 2 } });
  });

  it('every factory sound round-trips to itself through a link', async () => {
    const bus = mkBus();
    for (const [name, sound] of Object.entries(FACTORY)) {
      const full = { ...defaultPatchParams(bus), ...sound };
      const parse = readPresetLink(await decodePresetLink(await encodePresetLink(bus, name, full)), bus);
      expect(parse.ok, name).toBe(true);
      if (!parse.ok) continue;
      expect(sameSnapshot(parse.presets[name]!, full), name).toBe(true);
    }
  });
});

describe('readPresetLink', () => {
  it('refuses what a preset file would refuse, with its reasons', () => {
    const parse = readPresetLink('{"format":"websynth-song"}', mkBus());
    expect(parse.ok).toBe(false);
  });
});

describe('the boot check (REQ-the-decoder-loads-only-for-a-sound-link)', () => {
  it('the boot reads the hash with the import-free check and imports the decoder only on demand', async () => {
    const { readFileSync } = await import('node:fs');
    const boot = readFileSync('src/boot/shared-links.ts', 'utf8');
    expect(boot).toMatch(/import \{ parsePresetLink \} from '\.\.\/state\/preset-link-hash';/);
    expect(boot).not.toMatch(/from '\.\.\/state\/preset-link';/);
    expect(boot).toMatch(/await import\('\.\.\/state\/preset-link'\)/);
    // The hash module imports nothing, so the check pulls nothing into the boot set.
    expect(readFileSync('src/state/preset-link-hash.ts', 'utf8')).not.toMatch(/^import /m);
  });
});
