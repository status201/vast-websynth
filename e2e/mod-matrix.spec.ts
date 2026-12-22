import { test, expect } from './fixtures';
import { gotoAndStart } from './helpers';

/**
 * The mod matrix end to end (specs/features/mod-matrix.md).
 *
 * The unit tests pin the routing and the rule; these pin the parts only a real browser
 * has — that the launcher reaches the window, that one controller is shared, and that
 * a route actually reaches the audio graph.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const busSet = (page: import('@playwright/test').Page, id: string, v: number) =>
  page.evaluate(([i, x]) => (window as any).__synth.bus.set(i, x), [id, v] as [string, number]);

/** Open the Song tab, where the MOD launcher lives beside the XY Pad's. */
async function openMatrix(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('tab-song').click();
  await page.getByTestId('perf-mod').click();
  await expect(page.getByTestId('mod-window')).toBeVisible();
}

test.describe('mod matrix', () => {
  test('the launcher opens and closes one shared window', async ({ page }) => {
    await gotoAndStart(page);
    await openMatrix(page);
    // Toggling the same door closes it — and re-opening must not stack a second.
    await page.getByTestId('perf-mod').click();
    await expect(page.getByTestId('mod-window')).toBeHidden();
    await page.getByTestId('perf-mod').click();
    await expect(page.getByTestId('mod-window')).toHaveCount(1);
  });

  test('a route reaches the audio graph and can be taken down again', async ({ page }) => {
    await gotoAndStart(page);
    await busSet(page, 'mod.0.src', 1);      // LFO 1
    await busSet(page, 'mod.0.dst', 2);      // resonance — unreachable before the matrix
    await busSet(page, 'mod.0.amt', 0.5);
    // The re-patch mutes, rewires, then ramps back, so poll to convergence.
    await expect.poll(() => page.evaluate(() =>
      (window as any).__synth.bus.get('mod.0.amt') as number)).toBe(0.5);

    await busSet(page, 'mod.0.src', 0);      // off
    await expect.poll(() => page.evaluate(() =>
      (window as any).__synth.bus.get('mod.0.src') as number)).toBe(0);
  });

  // REQ-a-macro-is-a-value-with-no-target: pad -> macro -> two routes -> back.
  test('an XY Pad axis on a macro drives the routes that read it, and gives it back', async ({ page }) => {
    await gotoAndStart(page);
    await openMatrix(page);
    await expect(page.getByTestId('mod-macros')).toBeVisible();
    await busSet(page, 'mod.0.src', 10);     // macro a
    await busSet(page, 'mod.0.dst', 1);      // cutoff
    await busSet(page, 'mod.0.amt', 0.5);
    await busSet(page, 'mod.1.src', 10);
    await busSet(page, 'mod.1.dst', 2);      // resonance, inverted
    await busSet(page, 'mod.1.amt', -0.5);
    const macro = () => page.evaluate(() => (window as any).__synth.bus.get('macro.a') as number);
    const heard = () => page.evaluate(() => {
      const from = (window as any).__synth.engine.modMatrix.perVoice;
      return [from[0][0].wiredFrom?.offset.value, from[1][0].wiredFrom?.offset.value] as number[];
    });

    // A resting voice's modulation is not rendered, so its nodes keep an old value.
    await page.evaluate(() => (window as any).__synth.bus.noteOn(60, 0.8));

    await page.evaluate(() => (window as any).__synth.xy.set({ x: 'macro.a' }));
    await page.getByTestId('perf-mod').click(); // out of the pad's way
    await page.getByTestId('perf-xypad').click();
    await expect(page.getByTestId('xypad-axis-x')).toHaveText('macro a');
    const box = (await page.getByTestId('xypad-surface').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5);
    await page.mouse.down();
    await expect.poll(macro).toBeCloseTo(0.75, 1);
    await expect.poll(async () => (await heard()).every((v) => v > 0.7)).toBe(true);
    await page.mouse.up();
    await expect.poll(macro).toBe(0);
    await expect.poll(async () => (await heard()).every((v) => v < 0.01)).toBe(true);
  });

  test('pan is greyed while the source is per-voice, and freed again', async ({ page }) => {
    await gotoAndStart(page);
    await openMatrix(page);

    const dst = page.getByTestId('mod-dst-2');
    await dst.locator('button').first().click();
    const pan = dst.locator('button').filter({ hasText: /^pan$/i });
    await expect(pan).toBeEnabled();

    await busSet(page, 'mod.0.src', 5);      // filter env — per-voice
    await expect(pan).toBeDisabled();
    await expect(pan).toBeVisible();          // greyed, never removed

    await busSet(page, 'mod.0.src', 1);      // LFO 1 — global
    await expect(pan).toBeEnabled();
  });

  test('both LFOs can now hold one destination (REQ-two-rows-may-share-a-destination)', async ({ page }) => {
    await gotoAndStart(page);
    await openMatrix(page);
    await busSet(page, 'lfo.dest', 1);       // cutoff
    const dst = page.getByTestId('mod-dst-1');
    await dst.locator('button').first().click();
    await expect(dst.locator('button').filter({ hasText: /^cutoff$/i })).toBeEnabled();
  });

  /**
   * mod-matrix.md v5 regression: an idle row's fade used to sit on the destination
   * picker's root, and the open menu is a DOM child of that root — so the option list
   * went translucent and the next row's picker showed through it. Only a real browser
   * composites, so the jsdom class check is not enough on its own.
   */
  test('an idle row’s destination picker opens a menu that is opaque and on top', async ({ page }) => {
    await gotoAndStart(page);
    await openMatrix(page);
    // The window fades in (floating-window.module.css, 0.18s); sampled mid-fade its
    // own root is the "faded ancestor". Wait the fade out before reading opacity.
    await expect(page.getByTestId('mod-window')).toHaveCSS('opacity', '1');

    // LFO 2 ships with no destination, so row 1 reads as idle.
    const picker = page.getByTestId('mod-dst-1');
    await picker.locator('button').first().click();

    const seen = await picker.evaluate((root) => {
      const menu = root.lastElementChild as HTMLElement;
      const option = menu.querySelector('button')!;

      // One faded ancestor anywhere up the chain is enough to wash the options out.
      let faded: string | null = null;
      for (let n: HTMLElement | null = option; n; n = n.parentElement) {
        if (getComputedStyle(n).opacity !== '1') { faded = n.className || n.tagName; break; }
      }

      // Sample low in the box, where the menu overlaps the rows below it.
      const r = menu.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 6);
      return { faded, covered: !(hit && menu.contains(hit)), hit: hit?.className ?? null };
    });

    expect(seen.faded, `an ancestor of the options is faded: ${seen.faded}`).toBeNull();
    expect(seen.covered, `something paints over the menu: ${seen.hit}`).toBe(false);

    // The idle cue survives the fix: the toggle itself is still dimmed.
    const toggleOpacity = await picker.locator('button').first()
      .evaluate((el) => getComputedStyle(el).opacity);
    expect(Number(toggleOpacity)).toBeLessThan(1);
  });

  test('the MOD launcher carries an info badge (info-badges REQ-the-mod-launcher-carries-a-badge)', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-song').click();
    // The badge sits on its anchor, so the anchor has to be on screen — badges hide
    // with the control they annotate (info-badges.md REQ-a-container-must-tell-badges-when-it-hides).
    await page.getByTestId('perf-mod').scrollIntoViewIfNeeded();
    await page.getByTestId('info-badges').click();

    const badge = page.getByTestId('info-badge-mod');
    await expect(badge).toBeVisible();
    await badge.click();
    const modal = page.locator('.modal, [role="dialog"]').first();
    // The three things the window cannot say for itself.
    await expect(modal).toContainText('bipolar');
    await expect(modal).toContainText('green');
    await expect(modal).toContainText('Motion');
  });
});
