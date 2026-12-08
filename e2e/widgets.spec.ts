import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The widget area in the scope's place — specs/features/widget-area.md. The unit
 * suite (tests/ui/widget-area.test.ts) pins the cards and edit mode over jsdom;
 * this file proves the swap in the real panel, the remembered mode, a widget
 * beside its own window, and that a phone shows the scope.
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
    expect(await cardIds(page)).toEqual(['play', 'transport', 'livefx']);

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
      return [...seen].filter(([id, n]) => n > 1 && /^(transport|transportw|transportwd|livefx|livefxwd|widget)-/.test(id));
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
  test('a phone shows the scope and no toggle, and keeps the stored mode (REQ-no-widgets-on-a-phone)', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('scope-widgets-toggle').click();
    await expect(page.getByTestId('widget-area')).toBeVisible();

    // Narrowed past the phone breakpoint: the row swaps back live.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(scopeCanvas(page)).toBeVisible();
    await expect(page.getByTestId('widget-area')).toBeHidden();
    await expect(page.getByTestId('scope-widgets-toggle')).toBeHidden();
    await expect(page.getByTestId('dock')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('websynth.ui.widgets'))).toBe('on');

    // Widened again: the stored mode was kept.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('widget-area')).toBeVisible();
    await expect(scopeCanvas(page)).toBeHidden();
  });

  test('a phone that stored the widgets boots into the scope', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('websynth.ui.widgets', 'on'));
    await gotoAndStart(page);
    await expect(scopeCanvas(page)).toBeVisible();
    await expect(page.getByTestId('scope-widgets-toggle')).toBeHidden();
    await expect(page.getByTestId('widget-area')).toHaveCount(0); // never loaded
  });
});
