// @vitest-environment node
//
// The SDD guard's view of the working tree (specs/README.md → "Enforcement &
// exemptions"). The Stop hook once trimmed `git status --porcelain` whole,
// which ate the first line's leading status space (` M src/x.ts` became
// `M src/x.ts`), cut the path to `rc/x.ts` and let that file through.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// eslint-disable-next-line
import { porcelainPaths } from '../../scripts/lib/cli.mjs';

const GUARD = fileURLToPath(new URL('../../scripts/sdd-guard.mjs', import.meta.url));

describe('porcelainPaths', () => {
  it('keeps the path of a record whose status starts with a space', () => {
    expect(porcelainPaths(' M src/x.ts\0')).toEqual(['src/x.ts']);
  });

  it('reads staged, unstaged and untracked records, and both sides of a rename', () => {
    const z = ' M src/a.ts\0M  src/b.ts\0?? src/c.ts\0R  src/new.ts\0src/old.ts\0 D docs/d.md\0';
    expect(porcelainPaths(z)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/new.ts', 'src/old.ts', 'docs/d.md']);
  });

  it('takes a path with spaces as it is, with no quotes to undo', () => {
    expect(porcelainPaths('?? src/a b.ts\0')).toEqual(['src/a b.ts']);
  });

  it('reads nothing from a clean tree', () => {
    expect(porcelainPaths('')).toEqual([]);
  });
});

describe('sdd-guard stop, in a scratch repo (regression)', () => {
  let repo = '';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const stop = () => spawnSync(process.execPath, [GUARD, 'stop'], { cwd: repo, input: '{}', encoding: 'utf8' });

  beforeAll(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'sdd-guard-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('config', 'core.autocrlf', 'false');
    mkdirSync(path.join(repo, 'src'));
    mkdirSync(path.join(repo, 'specs'));
    writeFileSync(path.join(repo, 'src/x.ts'), 'export const x = 1;\n');
    writeFileSync(path.join(repo, 'specs/x.md'), '# x\n');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  });
  afterAll(() => { if (repo) rmSync(repo, { recursive: true, force: true }); });

  it('blocks a lone unstaged edit to production code', () => {
    writeFileSync(path.join(repo, 'src/x.ts'), 'export const x = 2;\n');
    const r = stop();
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('src/x.ts');
  });

  it('lets it through once a spec changed too', () => {
    writeFileSync(path.join(repo, 'specs/x.md'), '# x, updated\n');
    expect(stop().status).toBe(0);
  });
});
