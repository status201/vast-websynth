import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **Imports point down** (architecture.md REQ-imports-point-down). Each folder of
 * `src/` may import, at runtime, only the folders listed for it here; a type-only
 * import is erased, so it is free except from `audio/` to `ui/` (ADR-009). The UI
 * takes a few leaf modules from `audio/` by name, and nothing else: everything live
 * reaches it through `StudioApi`.
 *
 * A failure here means one of two things. Either the module is in the wrong folder —
 * maths belongs in `src/dsp/`, song and pattern logic in `src/state/` — or the UI
 * needs a new leaf, which is then added to `UI_LEAVES` with its reason.
 */

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

/** What each folder may import at runtime, besides itself. */
const BELOW: Record<string, readonly string[]> = {
  platform: [],
  utils: ['state/limits'],
  dsp: ['utils', 'vendor', 'state/limits'],
  state: ['utils', 'dsp'],
  audio: ['utils', 'dsp', 'platform', 'state'],
  ui: ['utils', 'dsp', 'vendor', 'platform', 'state'],
  boot: ['utils', 'dsp', 'vendor', 'platform', 'state', 'audio', 'ui'],
};

/** The modules of `audio/` the UI may import at runtime: none holds the live graph. */
const UI_LEAVES: Record<string, string> = {
  'audio/drums/drum-kits': 'kit tables, written to the bus',
  'audio/metronome': "the studio's own click, on ctx.destination",
  'audio/pwm': 'a constant the LFO panel labels its range with',
  'audio/recorder/audio-buffer': 'a take as an AudioBuffer, for a preview or a slot',
  'audio/recorder/mic-capture': "the studio's own microphone session",
  'audio/recorder/offline-render': 'effects rendered in an OfflineAudioContext',
  'audio/recorder/recorder-controller': 'the export dialog reads its limits',
  'audio/transport/anything-to-play': 'pure: does this song make a sound',
  'audio/transport/lane-mix': 'pure: the mute/solo rule',
  'audio/transport/motion-curve': 'pure: the motion graph draws what the machine plays',
  'audio/transport/song-handover': "the playlist's own step router",
  'audio/transport/sync/webrtc-diagnostics': 'pure: words for a connection state',
  'audio/transport/sync/webrtc-signaling': 'an error class the pair dialog catches',
  'audio/transport/transport-loop': 'pure: the loop range the ruler draws',
};

interface Import { spec: string; typeOnly: boolean }

/** Every relative import, re-export and `import()` in a source text. */
function importsOf(text: string): Import[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out: Import[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*['"](\.[^'"]+)['"]/gm)) {
    const names = /^\{([\s\S]*)\}$/.exec(m[2]!)?.[1]?.split(',').map((n) => n.trim()).filter(Boolean);
    out.push({ spec: m[3]!, typeOnly: Boolean(m[1]) || Boolean(names?.every((n) => n.startsWith('type '))) });
  }
  // `typeof import('…')` and `import('…').Type` are types; a call that is used is not.
  for (const m of code.matchAll(/(typeof\s+)?\bimport\(\s*['"](\.[^'"]+)['"]\s*\)(\.(?!then|catch|finally)\w)?/g)) {
    out.push({ spec: m[2]!, typeOnly: Boolean(m[1] || m[3]) });
  }
  for (const m of code.matchAll(/^\s*import\s+['"](\.[^'"]+)['"]/gm)) out.push({ spec: m[1]!, typeOnly: false });
  return out;
}

/** Why `file` may not import `spec`, or null. Paths are relative to `src/`. */
function violation(file: string, imp: Import): string | null {
  const from = file.split('/')[0]!;
  const target = path.posix.join(path.posix.dirname(file), imp.spec).replace(/\.ts$/, '');
  const to = target.split('/')[0]!;
  if (from === to || to === '..') return null; // `..` is outside src/: the generated drawings in docs/
  if (imp.typeOnly) return from === 'audio' && to === 'ui' ? `${file} -> ${target} (a type)` : null;
  if (from === 'ui' && target in UI_LEAVES) return null;
  const allowed = BELOW[from] ?? [];
  return allowed.includes(to) || allowed.includes(target) ? null : `${file} -> ${target}`;
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.ts') && f.includes('/') && !f.startsWith('vendor/') && !f.startsWith('types/'));
const imports = files.flatMap((f) => importsOf(readFileSync(SRC + f, 'utf8')).map((imp) => ({ f, imp })));

describe('imports point down', () => {
  it('every folder of src/ has a rule', () => {
    expect([...new Set(files.map((f) => f.split('/')[0]!))].filter((d) => !(d in BELOW))).toEqual([]);
  });

  it('no module imports from a folder above it', () => {
    expect(imports.map(({ f, imp }) => violation(f, imp)).filter(Boolean)).toEqual([]);
  });

  it('every audio leaf the UI is allowed is still one it uses', () => {
    const used = new Set(imports
      .filter(({ f, imp }) => f.startsWith('ui/') && !imp.typeOnly)
      .map(({ f, imp }) => path.posix.join(path.posix.dirname(f), imp.spec)));
    expect(Object.keys(UI_LEAVES).filter((leaf) => !used.has(leaf))).toEqual([]);
  });

  it('src/dsp/ touches neither Web Audio nor the page', () => {
    const live = /\bnew\s+\w*(?:AudioContext|Node)\b|\.create(?:Buffer|Gain|Element)\w*\(|\b(?:document|window|navigator)\./;
    const offenders = files.filter((f) => f.startsWith('dsp/')
      && live.test(readFileSync(SRC + f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));
    expect(offenders).toEqual([]);
  });
});

// The rules above only mean something if the reader sees every spelling.
describe('reading imports', () => {
  const only = (text: string): Import => {
    const found = importsOf(text);
    expect(found).toHaveLength(1);
    return found[0]!;
  };

  it.each([
    ["import { a } from '../audio/x';", false],
    ["import {\n  a,\n  type B,\n} from '../audio/x';", false],
    ["import * as a from '../audio/x';", false],
    ["import '../audio/x';", false],
    ["export * from '../audio/x';", false],
    ["const a = await import('../audio/x');", false],
    ["import('../audio/x').then((m) => m.a());", false],
    ["import type { B } from '../audio/x';", true],
    ["import { type B, type C } from '../audio/x';", true],
    ["export type { B } from '../audio/x';", true],
    ["let a: typeof import('../audio/x');", true],
    ["let a: import('../audio/x').B;", true],
  ])('%j', (text, typeOnly) => {
    expect(only(text)).toEqual({ spec: '../audio/x', typeOnly });
  });

  it('ignores an import inside a comment', () => {
    expect(importsOf("// import { a } from '../audio/x';\n/* import '../audio/x'; */")).toEqual([]);
  });

  it('refuses what it should', () => {
    const run = { spec: '../audio/engine', typeOnly: false };
    expect(violation('state/a.ts', run)).toBe('state/a.ts -> audio/engine');
    expect(violation('ui/a.ts', run)).toBe('ui/a.ts -> audio/engine');
    expect(violation('ui/a.ts', { ...run, typeOnly: true })).toBeNull();
    expect(violation('audio/a.ts', { spec: '../ui/studio-api', typeOnly: true })).not.toBeNull();
    expect(violation('utils/a.ts', { spec: '../state/limits', typeOnly: false })).toBeNull();
    expect(violation('utils/a.ts', { spec: '../state/params', typeOnly: false })).not.toBeNull();
    expect(violation('ui/a.ts', { spec: '../main', typeOnly: false })).not.toBeNull();
  });
});
