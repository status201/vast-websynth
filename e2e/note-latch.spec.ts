import { test, expect, type Page } from './fixtures';
import { gotoAndStart } from './helpers';

/**
 * note-latch.md: a chord held with real fingers is caught by tapping LATCH with
 * another, and the switch fits the wheels box. Raw touch over CDP, for the reason
 * `multi-touch.spec.ts` gives.
 */
test.use({ hasTouch: true });

const key = (page: Page, note: number) => page.locator(`[data-testid="keyboard"] [data-note="${note}"]`);

test('catches a chord held by fingers, lights it, and lets go on Off', async ({ page }) => {
  await gotoAndStart(page);
  const cdp = await page.context().newCDPSession(page);
  // Low on the key, below the black ones.
  const pt = async (loc: ReturnType<typeof key>, id: number, at = 0.85) => {
    const b = (await loc.boundingBox())!;
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height * at), id };
  };
  await key(page, 60).scrollIntoViewIfNeeded();
  const [c, e, g] = [await pt(key(page, 60), 1), await pt(key(page, 64), 2), await pt(key(page, 67), 3)];
  const on = await pt(page.getByTestId('seg-latch-on'), 4, 0.5);
  const touch = (type: 'touchStart' | 'touchEnd', touchPoints: object[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints } as never);

  await touch('touchStart', [c]);
  await touch('touchStart', [c, e]);
  await expect(key(page, 60)).toHaveClass(/active/); // the fingers are on the keys
  await expect(key(page, 64)).toHaveClass(/active/);
  await touch('touchStart', [c, e, on]);
  await touch('touchEnd', [on]);
  await expect(page.getByTestId('seg-latch-on')).toHaveClass(/active/);
  await touch('touchEnd', []);
  await expect(key(page, 60)).toHaveClass(/active/);
  await expect(key(page, 64)).toHaveClass(/active/);

  // The next key replaces the chord.
  await touch('touchStart', [g]);
  await touch('touchEnd', []);
  await expect(key(page, 60)).not.toHaveClass(/active/);
  await expect(key(page, 64)).not.toHaveClass(/active/);
  await expect(key(page, 67)).toHaveClass(/active/);

  await page.getByTestId('seg-latch-off').click();
  await expect(key(page, 67)).not.toHaveClass(/active/);
});

test('stands On over Off right of PRIO, inside the box, on a phone and a desktop', async ({ page }) => {
  await gotoAndStart(page);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const m = await page.evaluate(() => {
      const el = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
      const r = (e: Element) => { const q = e.getBoundingClientRect(); return { left: q.left, right: q.right, top: q.top, bottom: q.bottom, width: q.width }; };
      const label = (id: string) => r(el(id).parentElement!.lastElementChild!);
      const buttons = ['seg-latch-on', 'seg-latch-off', 'seg-voicing.priority-0', 'seg-voicing.priority-1', 'seg-voicing.priority-2'].map(el);
      return {
        box: r(el('seg-latch').parentElement!.parentElement!), prio: r(el('seg-voicing.priority')), latch: r(el('seg-latch')),
        on: r(el('seg-latch-on')), off: r(el('seg-latch-off')), mod: r(el('strip-master.modWheel')),
        labels: [label('seg-voicing.priority'), label('seg-latch')],
        spill: buttons.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.dataset.testid),
      };
    });
    expect(m.prio.left, `PRIO right of MOD at ${width}px`).toBeGreaterThan(m.mod.right);
    expect(m.latch.left, `right of PRIO at ${width}px`).toBeGreaterThan(m.prio.right);
    expect(m.latch.right, `inside the box at ${width}px`).toBeLessThanOrEqual(m.box.right);
    expect(m.off.top, 'Off under On').toBeGreaterThanOrEqual(m.on.bottom);
    expect(m.mod.width, 'the strips stay wide enough to grab').toBeGreaterThanOrEqual(20);
    expect(m.labels[0]!.right, 'the labels do not touch').toBeLessThan(m.labels[1]!.left);
    expect(m.labels[1]!.right, 'LATCH inside the box').toBeLessThanOrEqual(m.box.right);
    expect(m.spill, 'every text fits its segment').toEqual([]);
  }
});
