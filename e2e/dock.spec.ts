import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The shortcut dock at the scope row's right end — specs/features/shortcut-dock.md.
 * The unit suite (tests/ui/dock.test.ts, dock-picker.test.ts) pins the tiles and
 * the dialog over jsdom; this file proves the same in a real layout: the dock is
 * where the spec puts it, the drag reorders with real pixels, and the stored
 * layout survives a reload.
 */

const tileIds = (page: Page): Promise<string[]> =>
  page.locator('[data-testid^="dock-tile-"]').evaluateAll((els) =>
    els.map((e) => (e as HTMLElement).dataset.testid!.slice('dock-tile-'.length)));

test.describe('shortcut dock', () => {
  test.beforeEach(async ({ page }) => { await gotoAndStart(page); });

  test('a fresh device shows Transport, Mod and Live FX (REQ-the-defaults-are-three-windows)', async ({ page }) => {
    await expect(page.getByTestId('dock')).toBeVisible();
    expect(await tileIds(page)).toEqual(['win:transport', 'win:mod', 'win:livefx']);
  });

  test('a window shortcut and the Song panel launcher toggle one window (REQ-the-catalogue)', async ({ page }) => {
    await page.getByTestId('tab-song').click();
    const tile = page.getByTestId('dock-tile-win:transport');
    const launcher = page.getByTestId('transport-open');
    await tile.click();
    await expect(page.getByTestId('transport-window')).toBeVisible();
    await expect(tile).toHaveClass(/\bon\b/);
    await expect(launcher).toHaveClass(/\bon\b/);
    await launcher.click();
    await expect(page.getByTestId('transport-window')).toHaveCount(0);
    await expect(tile).not.toHaveClass(/\bon\b/);
  });

  test('a shortcut added from the dialog survives a reload (REQ-the-add-dialog-lists-the-catalogue)', async ({ page }) => {
    await page.getByTestId('dock-add').click();
    await page.getByTestId('dock-pick-win:xypad').click();
    await expect(page.getByTestId('dock-pick-win:xypad')).toBeDisabled();
    await page.getByTestId('dock-picker-done').click();
    expect((await tileIds(page)).at(-1)).toBe('win:xypad');

    await page.reload();
    await expect(page.getByTestId('dock-tile-win:xypad')).toBeVisible();
    expect((await tileIds(page)).at(-1)).toBe('win:xypad');
  });

  test('edit mode moves a tile by dragging, and the drop opens nothing (REQ-edit-mode-moves-and-removes)', async ({ page }) => {
    await page.getByTestId('dock-edit').click();
    // The scope row sits at the fold of a 900 px viewport: a drop below it is off-page.
    await page.getByTestId('dock').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 200));
    const a = (await page.getByTestId('dock-tile-win:transport').boundingBox())!;
    const b = (await page.getByTestId('dock-tile-win:livefx').boundingBox())!;
    const y = b.y + b.height * 0.75; // the lower half: after Live FX
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, y, { steps: 8 });
    await page.mouse.move(b.x + b.width / 2, y);
    await page.mouse.up();
    expect(await tileIds(page)).toEqual(['win:mod', 'win:livefx', 'win:transport']);
    await expect(page.getByTestId('transport-window')).toHaveCount(0);
    await page.getByTestId('dock-edit').click();
  });

  test('a song shortcut loads that song (REQ-the-catalogue)', async ({ page }) => {
    await page.evaluate(() => (window as any).__synth.bus.set('transport.bpm', 97));
    await page.getByTestId('tab-song').click();
    const download = page.waitForEvent('download');
    await page.getByTestId('song-save').click();
    await page.getByTestId('dialog-input').fill('e2e-dock');
    await page.getByTestId('dialog-confirm').click();
    await download;
    await expect(page.getByTestId('dialog-confirm')).toHaveCount(0);

    await page.getByTestId('dock-add').click();
    await page.getByTestId('dock-tab-1').click(); // Songs
    await page.getByTestId('dock-pick-song:e2e-dock').click();
    await page.getByTestId('dock-picker-done').click();

    await page.getByTestId('song-new').click();
    await page.getByTestId('dialog-confirm').click();
    await page.evaluate(() => (window as any).__synth.bus.set('transport.bpm', 120)); // New keeps the tempo

    await page.getByTestId('dock-tile-song:e2e-dock').click();
    // The tempo change is unsaved work, so the shortcut asks first, as the Song panel's Load does.
    await expect(page.getByRole('dialog', { name: /unsaved changes/i })).toBeVisible();
    await page.getByTestId('dialog-confirm').click();
    await expect.poll(() => page.evaluate(() => (window as any).__synth.bus.get('transport.bpm'))).toBe(97);
  });
});

test.describe('shortcut dock on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('is hidden while the scope shows (REQ-the-dock-hides-on-a-phone-outside-widgets)', async ({ page }) => {
    await gotoAndStart(page);
    await expect(page.getByTestId('dock')).toBeHidden();
  });
});
