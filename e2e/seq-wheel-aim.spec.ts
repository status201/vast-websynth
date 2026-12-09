import { test, expect, type Page } from './fixtures';
import { gotoAndStart } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * wheel-steps.md REQ-a-wheel-control-takes-only-an-aimed-gesture (regression, issue #138).
 *
 * A page scroll slid the step grid under a resting pointer, which then caught
 * the wheel: the page stopped and the step under the pointer changed pitch,
 * unseen, leaving the song out of tune. A real page scroll is the only way to
 * reproduce it — the unit test can only describe the events.
 */

/** Every seq note, all tracks, every cell. */
const allNotes = (page: Page): Promise<number[][]> =>
  page.evaluate(() => {
    const p = (window as any).__synth.engine.patterns;
    const out: number[][] = [];
    for (let t = 0; p.seqTrack(t); t++) out.push(p.seqTrack(t).map((s: any) => s.note as number));
    return out;
  });

/** The body is the scroller (base.css); the viewport is read too in case that changes. */
const scrollTop = (page: Page): Promise<number> =>
  page.evaluate(() => Math.max(document.body.scrollTop, document.documentElement.scrollTop, window.scrollY));

/**
 * Where the grid is relative to a viewport point, in one round trip: the testid
 * of the step cell under it (or null), and whether every cell is now above it —
 * the grid has passed by entirely. Cells only: `seq-step-input` shares the
 * testid prefix but is the Step Input button, not a step.
 */
const gridAt = (page: Page, x: number, y: number): Promise<{ over: string | null; passed: boolean }> =>
  page.evaluate(([px, py]) => {
    const CELL = /^seq-step-(?:\d+-)?\d+$/;
    const hit = document.elementFromPoint(px!, py!)?.closest<HTMLElement>('[data-testid^="seq-step-"]');
    const over = hit && CELL.test(hit.dataset.testid ?? '') ? hit.dataset.testid! : null;
    const cells = [...document.querySelectorAll<HTMLElement>('[data-testid^="seq-step-"]')]
      .filter((el) => CELL.test(el.dataset.testid ?? '') && el.getClientRects().length > 0);
    const passed = cells.length > 0 && cells.every((el) => el.getBoundingClientRect().bottom < py!);
    return { over, passed };
  }, [x, y]);

test('a page scroll passes over the step grid; aim, then wheel edits', async ({ page }) => {
  // Short, so the page has room to scroll the grid past a fixed pointer.
  await page.setViewportSize({ width: 1280, height: 420 });
  await gotoAndStart(page);
  await page.getByTestId('tab-seq').click();
  await page.evaluate(() => { document.body.scrollTop = 0; document.documentElement.scrollTop = 0; });

  const box = (await page.getByTestId('seq-step-0').boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = 210; // mid-viewport: clear of anything pinned to an edge
  await page.mouse.move(x, y);
  const before = await allNotes(page);

  // Scroll the page down under the resting pointer in small notches (a step is
  // 32 px tall, so none is skipped), counting the notches that arrive with a
  // step under the pointer and still scroll the page — the bug stopped those.
  // Stop once the whole grid has gone by: the page below it has no steps left
  // to catch a wheel, so scrolling on to the bottom proved nothing more.
  const max = await page.evaluate(() => document.body.scrollHeight - document.body.clientHeight);
  let crossed = 0;
  for (let i = 0; i < 120; i++) {
    const top = await scrollTop(page);
    if (top >= max - 1) break;
    const { over, passed } = await gridAt(page, x, y);
    if (passed) break;
    await page.mouse.wheel(0, 16);
    await expect.poll(() => scrollTop(page), {
      timeout: 2000,
      message: over ? `a page scroll over ${over} was caught by the step` : 'the page stopped scrolling',
    }).not.toBe(top);
    if (over) crossed++;
  }
  expect(crossed, 'the grid must have passed under the pointer').toBeGreaterThan(0);
  expect(await allNotes(page)).toEqual(before);

  // Now aim: a real move onto a step, after the scroll settles.
  await page.waitForTimeout(300);
  await page.getByTestId('seq-step-2').hover();
  const id = 'seq-step-2';
  await expect(page.getByTestId(id)).toHaveClass(/wheel-armed/);
  const held = await scrollTop(page);
  await page.mouse.wheel(0, -100); // up = +1 semitone

  const m = /^seq-step-(?:(\d+)-)?(\d+)$/.exec(id)!;
  const track = m[1] ? Number(m[1]) : 0;
  const cell = Number(m[2]);
  await expect.poll(async () => (await allNotes(page))[track]![cell])
    .toBe(before[track]![cell]! + 1);
  expect(await scrollTop(page)).toBe(held); // the aimed wheel held the page still
});
