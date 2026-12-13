import { test, expect, type Page } from './fixtures';
import { gotoAndStart, demoLibrary } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The playlist window, its shortcut and playback in a real browser —
 * specs/features/playlist.md and playlist-playback.md. The unit suite pins the
 * store, the view and the player against a real Clock over jsdom; this file
 * proves the same through the real Song panel, the real loaders and the real
 * transport: Play lands the first song and starts, Next changes song on a bar
 * line while the transport keeps running, and the dock tile lights.
 */

const PLAYLISTS_KEY = 'websynth.playlists';

/** Two demos that load without a zip's clips, picked by kind (never by name). */
async function twoDemos(page: Page): Promise<[string, string]> {
  const quick = (await demoLibrary(page)).filter((d) => d.kind !== 'zip').map((d) => d.name);
  expect(quick.length, 'two demos that are not zips').toBeGreaterThanOrEqual(2);
  return [quick[0]!, quick[1]!];
}

async function makePlaylist(page: Page, name: string): Promise<string> {
  await page.getByTestId('tab-song').click();
  await page.getByTestId('playlist-open').click();
  await expect(page.getByTestId('playlist-window')).toBeVisible();
  await page.getByTestId('playlist-new').click();
  await page.getByTestId('dialog-input').fill(name);
  await page.getByTestId('dialog-confirm').click();
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k)!)[0].id as string, PLAYLISTS_KEY);
}

const row = (page: Page, name: string) => page.getByTestId(`playlist-row-demo:${name}`);

test.describe('playlist', () => {
  test.beforeEach(async ({ page }) => { await gotoAndStart(page); });

  test('songs added from the dialog survive a reload (REQ-add-songs-lists-songs-and-demos)', async ({ page }) => {
    await makePlaylist(page, 'Gig');
    const [a, b] = await twoDemos(page);
    await page.getByTestId('playlist-add').click();
    await page.getByTestId(`playlist-add-pick-demo:${a}`).click();
    await page.getByTestId(`playlist-add-pick-demo:${b}`).click();
    await page.getByTestId('playlist-add-picker-done').click();
    await expect(row(page, a)).toBeVisible();
    await expect(row(page, b)).toBeVisible();

    await page.reload();
    await page.getByTestId('tab-song').click();
    await page.getByTestId('playlist-open').click();
    await expect(row(page, a)).toBeVisible();
    await expect(row(page, b)).toBeVisible();
  });

  test('Play starts the first song; Next changes song on a bar line without stopping (REQ-play-starts-the-playlist, REQ-next-and-prev-start-the-transition-now)', async ({ page }) => {
    const id = await makePlaylist(page, 'Gig');
    const [a, b] = await twoDemos(page);
    await page.getByTestId('playlist-add').click();
    await page.getByTestId(`playlist-add-pick-demo:${a}`).click();
    await page.getByTestId(`playlist-add-pick-demo:${b}`).click();
    await page.getByTestId('playlist-add-picker-done').click();

    // The shortcut, chosen before it is added (REQ-a-playlist-shortcut-and-widget).
    await page.getByTestId('dock-add').click();
    await page.getByTestId('dock-tab-3').click();
    await page.getByTestId(`dock-pick-list:${id}`).click();
    await page.getByTestId('dock-picker-done').click();
    const tile = page.getByTestId(`dock-tile-list:${id}`);
    await expect(tile).toContainText('Gig');
    await expect(tile).not.toHaveClass(/\bon\b/);

    await page.getByTestId('playlist-play').click();
    await expect(row(page, a)).toHaveAttribute('data-state', 'playing');
    await expect(row(page, b)).toHaveAttribute('data-state', 'next');
    await expect.poll(() => page.evaluate(() => (window as any).__synth.engine.clock.playing)).toBe(true);
    await expect(tile).toHaveClass(/\bon\b/);

    await page.getByTestId('playlist-next').click();
    await expect(row(page, b)).toHaveAttribute('data-state', 'playing', { timeout: 10_000 });
    // Landed through the router: the transport never stopped.
    expect(await page.evaluate(() => (window as any).__synth.engine.clock.playing)).toBe(true);

    // Stop keeps it engaged (REQ-one-playlist-is-engaged): the tile stays lit.
    await page.getByTestId('playlist-play').click();
    await expect.poll(() => page.evaluate(() => (window as any).__synth.engine.clock.playing)).toBe(false);
    await expect(tile).toHaveClass(/\bon\b/);
    await expect(row(page, b)).toHaveAttribute('data-state', 'playing');
  });
});
