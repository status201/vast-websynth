// A workspace: everything in this browser to one file and back
// (specs/features/workspace.md). The real IndexedDB transaction exists only here.
import { readFileSync } from 'node:fs';
import type { Browser } from '@playwright/test';
import { test, expect, type Page } from './fixtures';
import { busGet, busSet, clipKeys, gotoAndStart, makeWavBuffer, slotDuration, slotLoaded, startAudio } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SONG = 'Méin/Söng 音';
const SONG_KEY = `websynth.song.${SONG}`;
const PLAYLISTS = JSON.stringify([{ id: 'p1', name: 'Set', colour: 0, entries: [] }]);

const stored = (page: Page, key: string): Promise<string | null> =>
  page.evaluate((k) => localStorage.getItem(k), key);

/** Both stores, raw, but for what a boot itself writes. */
const snapshot = (page: Page): Promise<string> => page.evaluate(async () => {
  const strings = Object.entries({ ...localStorage }).sort(([a], [b]) => (a < b ? -1 : 1));
  const clips = await new Promise<[unknown, number][]>((resolve, reject) => {
    const r = indexedDB.open('websynth');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const all = r.result.transaction('sessionClips').objectStore('sessionClips').getAll();
      all.onsuccess = () => {
        r.result.close();
        resolve(all.result.map((c: any) => [[c.session, c.slot], c.data.length]));
      };
    };
  });
  return JSON.stringify([strings, clips]);
});

/** A saved song with a sample, an own sound, a drum kit, a playlist, a theme, and an open song edited since. */
async function fill(page: Page): Promise<void> {
  await page.getByTestId('tab-sampler').click();
  await page.getByTestId('sampler-file-0').setInputFiles({
    name: 'kick.wav', mimeType: 'audio/wav', buffer: makeWavBuffer(0.25),
  });
  await expect.poll(() => slotLoaded(page, 0)).toBe(true);
  await page.getByTestId('tab-song').click();
  await page.getByTestId('song-save').click();
  await page.getByTestId('dialog-input').fill(SONG);
  await page.getByTestId('dialog-confirm').click();
  await expect.poll(async () => (await clipKeys(page)).some(([o]) => o === SONG_KEY)).toBe(true);
  await page.evaluate((playlists) => {
    localStorage.setItem('websynth.preset.index', JSON.stringify([...JSON.parse(localStorage.getItem('websynth.preset.index') ?? '[]'), 'Mine']));
    localStorage.setItem('websynth.preset.Mine', '{"filter.cutoff":61}');
    localStorage.setItem('websynth.drumkit.index', '["Dub"]');
    localStorage.setItem('websynth.drumkit.Dub', '{"drum.choke":1}');
    localStorage.setItem('websynth.playlists', playlists);
    localStorage.setItem('websynth.ui.theme', 'race');
  }, PLAYLISTS);
  // Not stored yet: an export must hold it all the same.
  await busSet(page, 'transport.bpm', 177);
}

async function exportFromAbout(page: Page): Promise<string> {
  await page.getByTestId('about-button').click();
  const download = page.waitForEvent('download');
  await page.getByTestId('workspace-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^vast-workspace_\d{8}-\d{6}\.websynth\.zip$/);
  await expect(page.getByTestId('workspace-status')).toContainText('Exported 1 song, 1 sound, 1 drum kit and 2 samples');
  return (await file.path())!;
}

/** A second browser: its own storage, nothing in it. */
async function freshPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await gotoAndStart(page);
  return page;
}

async function openReview(page: Page, path: string): Promise<void> {
  await page.getByTestId('about-button').click();
  await page.getByTestId('workspace-file').setInputFiles(path);
  await expect(page.getByTestId('workspace-import-modal')).toBeVisible();
}

/** Confirm the review and wait for the page it reloads into. */
async function confirm(page: Page): Promise<void> {
  const loaded = page.waitForEvent('load');
  await page.getByTestId('workspace-replace').click();
  await loaded;
  await startAudio(page);
}

test.describe('workspace', () => {
  test('moves everything to a fresh browser', async ({ page, browser }) => {
    await gotoAndStart(page);
    await fill(page);
    const path = await exportFromAbout(page);
    const song = await stored(page, SONG_KEY);

    const other = await freshPage(browser);
    await openReview(other, path);
    await expect(other.getByTestId('workspace-replace')).toHaveText('Open workspace');
    await expect(other.getByTestId('workspace-export-first')).toHaveCount(0);
    await confirm(other);

    expect(await stored(other, SONG_KEY)).toBe(song);
    expect(await stored(other, 'websynth.preset.Mine')).toBe('{"filter.cutoff":61}');
    expect(await stored(other, 'websynth.drumkit.Dub')).toBe('{"drum.choke":1}');
    expect(await stored(other, 'websynth.playlists')).toBe(PLAYLISTS);
    await expect(other.locator('html')).toHaveAttribute('data-theme', 'race');
    expect(await busGet(other, 'transport.bpm')).toBe(177); // the open song, its last edit included
    await expect.poll(() => slotLoaded(other, 0)).toBe(true);
    expect(await slotDuration(other, 0)).toBeCloseTo(0.25, 2);
    expect((await clipKeys(other)).some(([o]) => o === SONG_KEY)).toBe(true);
    await other.context().close();
  });

  test('replaces existing work: a pending autosave does not win, and "Keep mine" keeps the settings', async ({ page, browser }) => {
    await gotoAndStart(page);
    await fill(page);
    const path = await exportFromAbout(page);

    const other = await freshPage(browser);
    await other.evaluate(() => {
      localStorage.setItem('websynth.song.Theirs', '{}');
      localStorage.setItem('websynth.song.index', '["Theirs"]');
      localStorage.setItem('websynth.ui.theme', 'light');
    });
    await openReview(other, path);
    await expect(other.getByTestId('workspace-replace')).toHaveText('Replace');
    await other.getByTestId('workspace-settings-mine').click();
    await busSet(other, 'transport.bpm', 99); // inside the autosave's debounce when it reloads
    await confirm(other);

    expect(await busGet(other, 'transport.bpm')).toBe(177);
    expect(await stored(other, 'websynth.song.Theirs')).toBeNull();
    expect(await stored(other, SONG_KEY)).not.toBeNull();
    expect(await stored(other, 'websynth.ui.theme')).toBe('light');
    await other.context().close();
  });

  test('Cancel, a damaged file and a full store all change nothing', async ({ page }) => {
    await gotoAndStart(page);
    await fill(page);
    const path = await exportFromAbout(page);
    await page.waitForTimeout(2500); // both autosaves have settled
    const before = await snapshot(page);

    await page.getByTestId('workspace-file').setInputFiles(path);
    await page.getByTestId('workspace-cancel').click();
    await expect(page.getByTestId('workspace-import-modal')).toHaveCount(0);
    expect(await snapshot(page)).toBe(before);

    // A flipped byte in a sample is found when it is read, before anything is written.
    const bytes = readFileSync(path);
    bytes[bytes.indexOf('WAVEfmt') + 200]! ^= 0xff;
    await page.getByTestId('workspace-file').setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: bytes });
    await page.getByTestId('workspace-replace').click();
    await expect(page.getByTestId('workspace-import-status')).toContainText('damaged');
    expect(await snapshot(page)).toBe(before);
    await page.getByTestId('workspace-cancel').click();

    // Storage refuses halfway through the strings: the real transaction must roll back.
    await page.getByTestId('workspace-file').setInputFiles(path);
    await page.evaluate(() => {
      const real = Storage.prototype.setItem;
      let left = 3;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (left-- === 0) throw new DOMException('full', 'QuotaExceededError');
        real.call(this, k, v);
      };
    });
    await page.getByTestId('workspace-replace').click();
    await expect(page.getByTestId('workspace-import-status')).toContainText('Nothing in this browser was changed');
    expect(await snapshot(page)).toBe(before);
  });

  test('the Song tab exports and imports it, and a project stays a project', async ({ page }) => {
    await gotoAndStart(page);
    await fill(page);
    await page.getByTestId('song-export').click();
    await page.getByTestId('export-kind-workspace').click();
    const download = page.waitForEvent('download');
    await page.getByTestId('export-confirm').click();
    const path = (await (await download).path())!;
    await expect(page.getByTestId('workspace-toast')).toContainText('Exported 1 song');

    await page.getByTestId('song-import-file').setInputFiles(path);
    await expect(page.getByTestId('workspace-import-modal')).toBeVisible();
    await page.getByTestId('workspace-cancel').click();

    await page.getByTestId('song-export').click();
    await page.getByTestId('export-kind-project').click();
    const project = page.waitForEvent('download');
    await page.getByTestId('export-confirm').click();
    await page.getByTestId('song-import-file').setInputFiles((await (await project).path())!);
    await expect(page.getByTestId('toast-action')).toBeVisible(); // applied, with its Undo
    await expect(page.getByTestId('workspace-import-modal')).toHaveCount(0);
  });

  test('an app whose every stored value is garbage still boots, so a hostile workspace cannot lock a browser', async ({ page }) => {
    await gotoAndStart(page);
    await fill(page);
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) localStorage.setItem(k, '{"a":[1,');
    });
    await page.goto('about:blank');
    await page.goto('/');
    await startAudio(page);
    await expect(page.getByTestId('tab-song')).toBeVisible();
  });
});

// factory-reset.md REQ-the-reset-stops-the-autosaves-first (regression).
test('Restore to Factory Settings and Clear session do not bring back an edit still waiting to be saved', async ({ page }) => {
  await gotoAndStart(page);
  for (const button of ['factory-reset', 'debug-session-clear']) {
    const before = await busGet(page, 'transport.bpm');
    await page.getByTestId('about-button').click();
    if (button === 'debug-session-clear') { // collapsed: the header above it opens it
      await page.getByTestId('debug-section').evaluate((el) => (el.previousElementSibling as HTMLElement).click());
    }
    await page.getByTestId(button).click();
    await busSet(page, 'transport.bpm', 177);
    const loaded = page.waitForEvent('load');
    await page.getByTestId('dialog-confirm').click();
    await loaded;
    await startAudio(page);
    expect(await busGet(page, 'transport.bpm')).toBe(before);
  }
});
