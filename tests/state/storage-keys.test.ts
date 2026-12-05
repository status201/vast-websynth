import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * storage-keys.md REQ-every-stored-key-is-listed: every `websynth.*` key the code
 * writes is in the spec's inventory. It reads the code's string literals (comments
 * stripped) and the spec's YAML block; it cannot see whether a listed key is still
 * written, so a retired key is a review catch, not this test's.
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'vendor' && name !== 'demos') sources(p, out);
    } else if (/\.(ts|js|mjs)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

/** The fixed part of every `websynth.` string literal, an interpolation read as `X`. */
function codeKeys(): Set<string> {
  const files = [
    ...sources(path.join(ROOT, 'src')),
    ...readdirSync(path.join(ROOT, 'public'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(ROOT, 'public', f)),
  ];
  const keys = new Set<string>();
  for (const f of files) {
    const code = readFileSync(f, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/.*$/gm, '$1');
    for (const m of code.matchAll(/(['"`])(websynth\.[^'"`\s]*)\1/g)) {
      keys.add(m[2]!.replace(/\$\{[^}]*\}/g, 'X'));
    }
  }
  return keys;
}

/** The spec's keys, a `<placeholder>` or `*` read as "one or more characters". */
function listedKeys(): string[] {
  const spec = readFileSync(path.join(ROOT, 'specs/features/storage-keys.md'), 'utf8');
  const block = /### Data shapes\s+```yaml\r?\n([\s\S]*?)```/.exec(spec)?.[1] ?? '';
  return [...block.matchAll(/^\s+(websynth\.[^\s:]+)\s*:/gm)].map((m) => m[1]!);
}

const pattern = (listed: string): RegExp =>
  new RegExp(`^${listed.split(/<[^>]+>|\*/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);

describe('storage-keys.md — the inventory names every key the code stores', () => {
  const listed = listedKeys();

  it('reads both sides', () => {
    expect(listed.length).toBeGreaterThan(20);
    expect(codeKeys().size).toBeGreaterThan(20);
  });

  it('lists every key literal in src/ and public/', () => {
    const missing = [...codeKeys()].filter((key) =>
      // A literal ending in `.` is a prefix (a slot store's, a usage count's):
      // covered when some listed key starts with it.
      key.endsWith('.')
        ? !listed.some((l) => l.startsWith(key))
        : !listed.some((l) => pattern(l).test(key)));
    expect(missing).toEqual([]);
  });
});
