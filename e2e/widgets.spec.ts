import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The widget area in the scope's place — specs/features/widget-area.md. The unit
 * suite (tests/ui/widget-area.test.ts) pins the cards and edit mode over jsdom;
 * this file proves the swap in the real panel, the remembered mode, a widget
 * beside its own window, and the phone rule shared with the dock.
 */

const cardIds = (page: Page): Promise<string[]> =>
  page.locator('[data-testid="widget-grid"] > [data-testid^="widget-"]').evaluateAll((els) =>
    els.map((e) => (e as HTMLElement).dataset.testid!.slice('widget-'.length)));

const scopeCanvas = (page: Page) => page.getByTestId('scope-canvas');

test.describe('widget area', () => {
  test.beforeEach(async ({ page }) => { await gotoAndStart(page); });

  test('the toggle swaps the scope for the widgets and back (REQ-widgets-replace-the-scope)', async ({ page }) => {
    const toggle = page.getByTestId('scope-widgets-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(page.getByTestId('widget-area')).toBeVisible();
    await expect(scopeCanvas(page)).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(await cardIds(page)).toEqual(['play', 'transport', 'xypad']);

    await toggle.click();
    await expect(scopeCanvas(page)).toBeVisible();
    await expect(page.getByTestId('widget-area')).toBeHidden();
  });

  test('the mode survives a reload (REQ-the-mode-is-remembered-per-device)', async ({ page }) => {
    await page.getByTestId('scope-widgets-toggle').click();
    await expect(page.getByTestId('widget-area')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('widget-area')).toBeVisible();
    await expect(scopeCanvas(page)).toBeHidden();
  });

  test('a widget and its window may both be open (REQ-the-widget-catalogue)', async ({ page }) => {
    await page.getByTestId('scope-widgets-toggle').click();
    await expect(page.getByTestId('transportwd-toggle')).toBeVisible();
    await page.getByTestId('dock-tile-win:transport').click();
    await expect(page.getByTestId('transport-window')).toBeVisible();

    // No testid appears twice anywhere on the page.
    const dupes = await page.evaluate(() => {
      const seen = new Map<string, number>();
      for (const el of document.querySelectorAll<HTMLElement>('[data-testid]')) {
        const id = el.dataset.testid!;
        seen.set(id, (seen.get(id) ?? 0) + 1);
      }
      return [...seen].filter(([id, n]) => n > 1 && /^(transport|transportw|transportwd|xypad|xypadwd|widget)-/.test(id));
    });
    expect(dupes).toEqual([]);

    // Both play the same transport.
    await page.getByTestId('transportwd-toggle').click();
    await expect.poll(() => page.evaluate(() => (window as any).__synth.engine.clock.playing)).toBe(true);
    await expect(page.getByTestId('transportw-toggle')).toHaveClass(/\bon\b/);
    await expect(page.getByTestId('widget-play-toggle')).toHaveClass(/\bon\b/);
    await page.getByTestId('transportw-toggle').click();
    await expect.poll(() => page.evaluate(() => (window as any).__synth.engine.clock.playing)).toBe(false);
  });
});

test.describe('widget area on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the dock shows only beside the widgets (shortcut-dock.md REQ-the-dock-hides-on-a-phone-outside-widgets)', async ({ page }) => {
    await gotoAndStart(page);
    await expect(page.getByTestId('dock')).toBeHidden();
    await page.getByTestId('scope-widgets-toggle').click();
    await expect(page.getByTestId('widget-area')).toBeVisible();
    await expect(page.getByTestId('dock')).toBeVisible();
  });
});
