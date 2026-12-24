import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What the app loads on demand is there offline too (pwa-install.md
 * REQ-deferred-chunks-are-warmed-on-idle). `src/boot/warm.ts` is the list, and it went
 * stale once without a sign: the sample studio, the preset manager and the playlists
 * would not open offline unless they had been opened online first.
 *
 * A failure here means a new `import()` is in neither place. Add it to `warm.ts`, or
 * here with the reason it is not warmed.
 */

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** Fetched by every start, or by a warm in another module. */
const LOADED_ANYWAY: Record<string, string> = {
  'boot/warm': 'the warm itself',
  'state/factory-presets': 'seeded after every boot',
  'state/demo-blurbs': 'the Song panel fetches it on idle',
  'ui/panels/motion-panel': 'built in idle time',
  'ui/panels/drum-panel': 'built in idle time',
  'ui/panels/sampler-panel': 'built in idle time',
  'ui/components/dock': 'part of the bottom row',
  'state/sample-autosave': 'every start opens the clip store',
  'state/song-validate': 'loadSongValidator()',
  'ui/components/floating-window': 'loadFloatingWindow()',
  'ui/components/knob-slide': 'warmKnobSlide()',
};

/** Left cold on purpose. */
const COLD: Record<string, string> = {
  'ui/components/ai-prompt-modal': 'its round trip needs an AI, so a network',
  'ui/components/sync-pair-modal': 'pairing needs a network',
  'vendor/jsqr': 'only the pairing camera reads codes',
  'ui/signal-flow/signal-flow-modal': 'its posters are ~210 kB each (signal-flow-map.md)',
};

const files = (readdirSync(SRC, { recursive: true }) as string[])
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.ts') && !f.startsWith('vendor/'));

/** The modules a file `import()`s at runtime, relative to `src/`. */
function lazyImports(file: string): string[] {
  const text = readFileSync(SRC + file, 'utf-8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  return [...text.matchAll(/(typeof\s+)?\bimport\('(\.[^']+)'\)(\.[A-Z])?/g)]
    .filter((m) => !m[1] && !m[3]) // a type, erased
    .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(file), m[2]!)))
    .filter((m) => !m.endsWith('?raw'));
}

describe('the idle warm', () => {
  const warmed = new Set(lazyImports('boot/warm.ts'));
  const used = new Map<string, string>();
  for (const f of files) if (f !== 'boot/warm.ts') for (const m of lazyImports(f)) used.set(m, f);

  it('covers every lazy import, or says why not', () => {
    const missing = [...used].filter(([m]) => !warmed.has(m) && !(m in LOADED_ANYWAY) && !(m in COLD))
      .map(([m, f]) => `${m} (from ${f})`);
    expect(missing).toEqual([]);
    expect(used.size).toBeGreaterThan(40); // the scan still finds them
  });

  it('names nothing that is gone, or in two places', () => {
    for (const m of [...Object.keys(LOADED_ANYWAY), ...Object.keys(COLD)]) {
      expect(used.has(m), `${m} is still imported lazily`).toBe(true);
      expect(warmed.has(m), `${m} is also warmed`).toBe(false);
    }
  });
});
