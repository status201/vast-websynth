import { test, expect, type Page } from './fixtures';
import { gotoAndStart, startAudio, busGet, busSet, clickDemo, dropInDeclaring, otherBpm, loadAnyway, ownSession } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */
const drumOn = (page: Page, t: number, s: number): Promise<boolean> =>
  page.evaluate(([tt, ss]) => (window as any).__synth.patterns.drum[tt!][ss!].on, [t, s]);

/**
 * The autosaved session, whichever per-tab key holds it — since v8 the key is
 * `websynth.session.<tabId>` (session-autosave.md REQ-each-tab-autosaves-to-its-own-key), so naming one is
 * wrong by construction.
 */
const autosaveRaw = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('websynth.session.'));
    return key ? localStorage.getItem(key) : null;
  });

test.describe('session safety net', () => {
  test('the working session autosaves and restores silently across a reload', async ({ page }) => {
    await gotoAndStart(page);

    // Edit a param (bus) and a pattern cell (store) — both autosave triggers.
    await busSet(page, 'filter.cutoff', 42);
    await page.getByTestId('tab-drums').click();
    await page.getByTestId('drum-step-0-3').click();
    expect(await drumOn(page, 0, 3)).toBe(true);

    // The debounced (1.5 s) write lands in this tab's websynth.session.<id>.
    await expect.poll(() => autosaveRaw(page), { timeout: 5000 }).not.toBeNull();

    // Same context keeps localStorage: boot restores the session silently.
    await page.reload();
    await startAudio(page);
    expect(await busGet(page, 'filter.cutoff')).toBe(42);
    expect(await drumOn(page, 0, 3)).toBe(true);
  });

  // session-autosave.md REQ-a-copied-tab-takes-its-own-id (regression #251): a page
  // opened by script gets a copy of sessionStorage, as a duplicated tab does.
  test('a duplicated tab and its original each keep their own song', async ({ page }) => {
    const savedCutoff = (p: Page): Promise<number | undefined> => p.evaluate(() => {
      const raw = localStorage.getItem(`websynth.session.${sessionStorage.getItem('websynth.session.tab')}`);
      return raw ? JSON.parse(raw).file.params['filter.cutoff'] : undefined;
    });
    await gotoAndStart(page);
    await busSet(page, 'filter.cutoff', 42);
    await expect.poll(() => savedCutoff(page), { timeout: 5000 }).toBe(42);
    const original = await ownSession(page);
    await page.reload();
    await startAudio(page);
    expect(await ownSession(page)).toBe(original); // a reload is not a copy

    const opened = page.waitForEvent('popup');
    await page.evaluate(() => { window.open(location.href); });
    const copy = await opened;
    await startAudio(copy);
    expect(await ownSession(copy)).not.toBe(original);
    expect(await busGet(copy, 'filter.cutoff')).toBe(42);

    await busSet(copy, 'filter.cutoff', 77);
    await expect.poll(() => savedCutoff(copy), { timeout: 5000 }).toBe(77);
    await busSet(page, 'filter.cutoff', 55);
    await expect.poll(() => savedCutoff(page), { timeout: 5000 }).toBe(55);

    for (const [p, cutoff] of [[page, 55], [copy, 77]] as const) {
      await p.reload();
      await startAudio(p);
      expect(await busGet(p, 'filter.cutoff')).toBe(cutoff);
    }
  });

  // session-autosave.md REQ-the-validator-loads-only-with-a-stored-session: the validator is
  // a lazy chunk, and a boot that cannot fetch it must leave the stored session alone.
  test('a boot that cannot load the song validator keeps the session for the next one', async ({ page }) => {
    await gotoAndStart(page);
    await busSet(page, 'filter.cutoff', 42);
    await expect.poll(() => autosaveRaw(page), { timeout: 5000 }).not.toBeNull();
    const stored = await autosaveRaw(page);

    await page.route('**/song-validate.ts*', (route) => route.abort());
    await page.reload();
    await startAudio(page);
    await expect(page.getByTestId('session-unread-toast')).toBeVisible();
    expect(await busGet(page, 'filter.cutoff')).not.toBe(42);
    // An edit in this boot is not autosaved over the session it could not read.
    await busSet(page, 'filter.cutoff', 77);
    await page.waitForTimeout(2000); // past the 1.5 s debounce
    expect(await autosaveRaw(page)).toBe(stored);

    await page.unroute('**/song-validate.ts*');
    await page.reload();
    await startAudio(page);
    expect(await busGet(page, 'filter.cutoff')).toBe(42);
  });

  test('a demo click shows an Undo toast that restores the prior session', async ({ page }) => {
    await gotoAndStart(page);

    // A drop-in that states a tempo, so the assertions below come out of the
    // shipped file rather than a literal, and the user's edit is chosen to
    // differ from it — otherwise "whose BPM is this?" has no answer.
    const { demo, song } = dropInDeclaring(['transport.bpm']);
    const demoBpm = song.params['transport.bpm']!;
    const mine = otherBpm(demoBpm);

    await page.getByTestId('tab-drums').click();
    await page.getByTestId('drum-step-0-3').click();
    await busSet(page, 'transport.bpm', mine);

    await page.getByTestId('tab-song').click();
    await clickDemo(page, demo.name);
    await loadAnyway(page); // the edits above are unsaved work

    // The demo replaced the session (its own drum bank, its own BPM)…
    await expect.poll(() => busGet(page, 'transport.bpm')).toBe(demoBpm);
    expect(await drumOn(page, 0, 3)).toBe(false);
    const toast = page.getByTestId('song-undo-toast');
    await expect(toast).toBeVisible();
    // The toast quotes the loaded file's own name — the index proved again.
    await expect(toast).toContainText(demo.name);

    // …and Undo brings the user's work back.
    await page.getByTestId('toast-action').click();
    await expect.poll(() => busGet(page, 'transport.bpm')).toBe(mine);
    expect(await drumOn(page, 0, 3)).toBe(true);
    await expect(toast).toHaveCount(0);
  });

  test('New keeps its confirm dialog, then offers Undo via the toast', async ({ page }) => {
    await gotoAndStart(page);

    await page.getByTestId('tab-drums').click();
    await page.getByTestId('drum-step-0-3').click();

    // New still confirms (danger dialog, song-mode.md) — cancel leaves state.
    await page.getByTestId('tab-song').click();
    await page.getByTestId('song-new').click();
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByTestId('dialog-confirm')).toHaveCount(0);
    expect(await drumOn(page, 0, 3)).toBe(true);

    // Confirmed: the session clears and the toast offers the way back.
    await page.getByTestId('song-new').click();
    await page.getByTestId('dialog-confirm').click();
    await expect.poll(() => drumOn(page, 0, 3)).toBe(false);
    await expect(page.getByTestId('song-undo-toast')).toBeVisible();
    await page.getByTestId('toast-action').click();
    await expect.poll(() => drumOn(page, 0, 3)).toBe(true);
  });
});
