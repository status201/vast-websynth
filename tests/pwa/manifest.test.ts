// pwa-install.md REQ-manifest-declares-install-extras: the installed app's file
// handlers — songs, projects and MIDI files (midi-import.md REQ-a-midi-file-opens-the-review).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync('public/site.webmanifest', 'utf8')) as {
  file_handlers: { action: string; accept: Record<string, string[]> }[];
};

describe('site.webmanifest file_handlers', () => {
  const exts = manifest.file_handlers.flatMap((h) => Object.values(h.accept).flat());

  it('hands the OS songs, projects and MIDI files', () => {
    expect(exts).toEqual(expect.arrayContaining(['.json', '.zip', '.mid', '.midi']));
  });

  it('lists only single-suffix extensions', () => {
    for (const e of exts) expect(e).toMatch(/^\.[a-z0-9]+$/);
  });
});
