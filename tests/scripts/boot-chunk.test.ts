import { describe, expect, it } from 'vitest';
import { bootChunkGroup, staticClosure } from '../../scripts/lib/boot-chunk.mjs';

// runtime-performance.md REQ-the-start-is-one-chunk. That the build has one such chunk is
// asserted on dist/ by scripts/check-bundle.mjs.
const GRAPH: Record<string, string[]> = {
  '/src/main.ts': ['/src/a.ts', '/src/b.ts'],
  '/src/a.ts': ['/src/shared.ts'],
  '/src/b.ts': ['/src/a.ts', '/src/main.ts'], // a cycle back to the entry
  '/src/shared.ts': [],
  '/src/lazy.ts': ['/src/shared.ts', '/src/lazy-only.ts'],
  '/src/lazy-only.ts': [],
};
const ctx = { getModuleInfo: (id: string) => (GRAPH[id] ? { importedIds: GRAPH[id] } : null) };

describe('the boot chunk', () => {
  it('reaches everything the entry imports, cycles included', () => {
    expect([...staticClosure('/src/main.ts', (id) => GRAPH[id] ?? [])].sort())
      .toEqual(['/src/a.ts', '/src/b.ts', '/src/main.ts', '/src/shared.ts']);
  });

  it('takes what lazy code shares with the start, and leaves the rest of it', () => {
    const group = bootChunkGroup('/src/main.ts');
    expect(group.name('/src/shared.ts', ctx)).toBe('boot');
    expect(group.name('/src/lazy.ts', ctx)).toBeNull();
    expect(group.name('/src/lazy-only.ts', ctx)).toBeNull();
  });

  it('says so when the entry is not in the build, rather than grouping nothing', () => {
    expect(() => bootChunkGroup('/src/gone.ts').name('/src/a.ts', ctx)).toThrow('/src/gone.ts');
  });
});
