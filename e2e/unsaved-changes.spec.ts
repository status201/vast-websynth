import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart, startAudio, busGet, busSet, pickDemo, clickDemo } from './helpers';

/**
 * unsaved-changes.md end to end: a load asks first only when the session holds
 * work that is in no saved song or exported file — and that survives a reload,
 * which only the real boot path can show. Demos are picked by kind.
 */

const QUESTION = 'Replace your unsaved changes?';

/** Nudge a param off whatever it is now — an edit the autosave will store. */
async function edit(page: Page): Promise<number> {
  const v = (await busGet(page, 'filter.cutoff')) + 9;
  await busSet(page, 'filter.cutoff', v);
  return v;
}

/** Wait until this tab's autosave has written a session newer than `since`. */
async function autosaved(page: Page, since: number): Promise<void> {
  await expect.poll(() => page.evaluate((t) => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (!key.startsWith('websynth.session.') || key === 'websynth.session.tab') continue;
      const payload = JSON.parse(localStorage.getItem(key)!) as { savedAt?: number };
      if ((payload.savedAt ?? 0) > t) return true;
    }
    return false;
  }, since), { timeout: 10_000 }).toBe(true);
}

const now = (page: Page): Promise<number> => page.evaluate(() => Date.now());

test.describe('a load over unsaved work', () => {
  test('a saved session loads at once; an edited one asks, and Keep editing keeps it', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-song').click();
    const demo = await pickDemo(page, 'built-in');

    await clickDemo(page, demo.name); // a fresh boot is saved
    await expect(page.getByTestId('demo-loaded-info')).toBeVisible();
    await expect(page.getByText(QUESTION)).toHaveCount(0);

    const edited = await edit(page);
    await clickDemo(page, demo.name);
    await expect(page.getByText(QUESTION)).toBeVisible();
    await page.getByTestId('dialog-cancel').click();
    await expect(page.getByText(QUESTION)).toHaveCount(0);
    expect(await busGet(page, 'filter.cutoff')).toBe(edited);
  });

  test('unsaved work is still unsaved after a reload, and saved work still saved', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-song').click();
    const demo = await pickDemo(page, 'built-in');

    // Saved: a demo just loaded, autosaved, reloaded — loads again without asking.
    let since = await now(page);
    await clickDemo(page, demo.name);
    await autosaved(page, since);
    await page.reload();
    await startAudio(page);
    await page.getByTestId('tab-song').click();
    await clickDemo(page, demo.name);
    await expect(page.getByTestId('song-undo-toast')).toBeVisible(); // it loaded
    await expect(page.getByText(QUESTION)).toHaveCount(0);

    // Unsaved: edited, autosaved, reloaded — still asks.
    since = await now(page);
    await edit(page);
    await autosaved(page, since);
    await page.reload();
    await startAudio(page);
    await page.getByTestId('tab-song').click();
    await clickDemo(page, demo.name);
    await expect(page.getByText(QUESTION)).toBeVisible();
  });

  test('an Export makes the session saved', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-song').click();
    const demo = await pickDemo(page, 'built-in');
    await edit(page);

    const download = page.waitForEvent('download');
    await page.getByTestId('song-export').click();
    await page.getByTestId('export-confirm').click(); // Song (.json), the default
    await download;

    await clickDemo(page, demo.name);
    await expect(page.getByTestId('song-undo-toast')).toBeVisible();
    await expect(page.getByText(QUESTION)).toHaveCount(0);
  });
});
