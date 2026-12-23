import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The root CLAUDE.md is read into every session, so it holds only what applies to the
 * whole repo; a folder's rows are in the folder's own file (specs/README.md, "Specs are
 * where the detail lives").
 */
const ROOT = process.cwd();
const root = readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
// Tracked or new, never ignored: a scratch copy somewhere is nobody's guide.
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*CLAUDE.md'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((f) => f && f !== 'CLAUDE.md' && existsSync(path.join(ROOT, f)));

describe('CLAUDE.md', () => {
  it('stays small: a row for one folder goes in that folder’s file', () => {
    expect(statSync(path.join(ROOT, 'CLAUDE.md')).size).toBeLessThan(13_000);
  });

  it('lists every folder’s file, and no file that is gone', () => {
    const listed = [...root.matchAll(/^\| `([\w/]+\/CLAUDE\.md)` \|/gm)].map((m) => m[1]!);
    expect(listed.sort()).toEqual(files.sort());
  });

  it('has none under public/, which the build ships as it is', () => {
    expect(files.filter((f) => f.startsWith('public/'))).toEqual([]);
  });

  it('names only specs that exist', () => {
    const missing = ['CLAUDE.md', ...files].flatMap((f) =>
      [...readFileSync(path.join(ROOT, f), 'utf8').matchAll(/`(?:specs\/)?((?:features|recipes|decisions)\/[\w-]+\.md)`/g)]
        .map((m) => m[1]!).filter((s) => !existsSync(path.join(ROOT, 'specs', s))).map((s) => `${f}: ${s}`));
    expect(missing).toEqual([]);
  });
});
