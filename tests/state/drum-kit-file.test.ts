import { describe, it, expect } from 'vitest';
import { buildKitsFile, kitsFilename, parseKitsPayload, validateKitsPayload } from '../../src/state/drum-kit-file';
import { KITS_FORMAT } from '../../src/state/file-formats';
import { captureKit } from '../../src/state/drum-kits';
import { sameSnapshot } from '../../src/state/snapshot';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { MAX_PARAM_KEYS } from '../../src/state/limits';

/** The kit file (specs/features/drum-kits.md REQ-a-kit-file-holds-one-or-many). */
const bus = new ParamBus();
registerDefaults(bus);

const parse = (file: unknown) => parseKitsPayload(typeof file === 'string' ? file : JSON.stringify(file), bus);
const kitsFile = (kits: unknown) => ({ format: KITS_FORMAT, version: 1, name: 'x', kits });
const errorsOf = (file: unknown): string[] => {
  const res = parse(file);
  expect(res.ok).toBe(false);
  return res.ok ? [] : res.errors;
};

describe('the drum-kit file', () => {
  it('makes the round trip, one kit or many', () => {
    const kit = captureKit(bus);
    const res = parse(buildKitsFile('Set', { A: kit, B: { ...kit, 'drum.t0.tune': 3.14159265 } }));
    expect(res).toMatchObject({ ok: true, name: 'Set' });
    if (!res.ok) return;
    expect(res.warnings).toBeUndefined();
    expect(Object.keys(res.kits)).toEqual(['A', 'B']);
    expect(sameSnapshot(res.kits['A']!, kit)).toBe(true);
    expect(res.kits['B']!['drum.t0.tune']).toBe(3.142);
    expect(kitsFilename('My: kit')).toMatch(/\.kits\.websynth\.json$/);
  });

  it('numbers a factory name, and keeps the first of two that become one', () => {
    const res = parse(kitsFile({ '808': { 'drum.choke': 1 }, ' 808': { 'drum.choke': 0 } }));
    expect(res).toMatchObject({ ok: true, kits: { '808 2': { 'drum.choke': 1 } } });
    expect(res.ok && res.warnings?.[0]).toContain('808 2');
  });

  it('numbers a factory name past the names the file holds (regression, drum-kit-authoring.md REQ-a-kit-takes-no-factory-name)', () => {
    const res = parse(kitsFile({ '808': { 'drum.choke': 1 }, '808 2': { 'drum.choke': 0 } }));
    expect(res).toEqual({ ok: true, name: 'x', kits: { '808 3': { 'drum.choke': 1 }, '808 2': { 'drum.choke': 0 } } });
  });

  it('only warns over what this version does not know, and drops what is no kit param', () => {
    const res = parse(kitsFile({ A: { 'drum.t0.tune': 9999, 'fx.drum.later': 1, 'transport.bpm': 200 } }));
    expect(res.ok && res.kits['A']).toEqual({ 'drum.t0.tune': 9999, 'fx.drum.later': 1 });
    expect(res.ok && res.warnings).toHaveLength(3);
  });

  it('refuses for its author what it only warns about on import (drum-kit-authoring.md REQ-a-kit-is-checked-strictly-for-its-author)', () => {
    const file = kitsFile({ A: { 'drum.t0.snap': 1, 'drum.t0.decay': 9, 'drum.t1.model': 1.5 } });
    const strict = validateKitsPayload(file, bus);
    expect(strict.ok).toBe(false);
    const said = strict.ok ? '' : strict.errors.join('\n');
    for (const id of ['drum.t0.snap', 'drum.t0.decay', 'drum.t1.model']) expect(said).toContain(id);
    expect(parse(file).ok).toBe(true);
    // No part of a kit: left out for both, never an error.
    const muted = validateKitsPayload(kitsFile({ A: { 'drum.t0.mute': 1, 'drum.choke': 1 } }), bus);
    expect(muted).toMatchObject({ ok: true, kits: { A: { 'drum.choke': 1 } } });
    expect(muted.ok && muted.warnings?.[0]).toContain('drum.t0.mute');
  });

  it('refuses a broken or hostile file with its reasons', () => {
    expect(errorsOf('{ nope')[0]).toContain('not valid JSON');
    expect(errorsOf({ format: 'elsewhere' })[0]).toContain(KITS_FORMAT);
    expect(errorsOf(kitsFile([]))[0]).toContain('kits');
    expect(errorsOf(kitsFile({}))).toEqual(['Drum-kit file contains no kits.']);
    expect(errorsOf(kitsFile({ A: { 'drum.choke': 'x' }, B: 4 }))).toHaveLength(2);
    expect(errorsOf(`{"format":"${KITS_FORMAT}","version":1,"kits":{"__proto__":{"drum.choke":1}}}`)).toHaveLength(1);
    expect(errorsOf(`{"format":"${KITS_FORMAT}","version":1,"kits":{"A":{"__proto__":1}}}`)).toHaveLength(1);
    const many = Object.fromEntries(Array.from({ length: MAX_PARAM_KEYS + 1 }, (_, i) => [`p${i}`, 1]));
    expect(errorsOf(kitsFile({ A: many }))[0]).toContain(String(MAX_PARAM_KEYS));
  });

  it('names the right door for our other files (REQ-every-door-knows-a-kit-file)', () => {
    expect(errorsOf({ format: 'websynth-song' })[0]).toContain('Song tab');
    expect(errorsOf({ format: 'websynth-preset-bank' })[0]).toContain('Preset button');
  });
});
