import { test, expect, type Page, type CDPSession } from '@playwright/test';
import { gotoAndStart } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * touch-press.md REQ-a-tap-lands-while-other-fingers-hold (regression, issue #136).
 *
 * Holding a chord on the on-screen keyboard and tapping a MUTE with another
 * finger did nothing: the browser only turns a tap into a `click` when it is the
 * only touch, and the switch listened for `click`. Only a real touch sequence
 * through Chromium's gesture pipeline shows it — synthetic pointer events in a
 * unit test never reach the gesture detector that drops the click — so this file
 * drives raw touch points over CDP.
 */
test.use({ hasTouch: true });

type Pt = { x: number; y: number; id: number };

/** Viewport centre of a locator, as a touch point. */
async function pointOf(page: Page, testid: string | null, css: string | null, id: number): Promise<Pt> {
  const loc = testid ? page.getByTestId(testid) : page.locator(css!).first();
  await loc.scrollIntoViewIfNeeded();
  const b = (await loc.boundingBox())!;
  return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), id };
}

/**
 * Hold `held` (a keyboard key), tap `tap` with a second finger, then release
 * the held key. A `touchStart` lists every point down (the new one is pressed);
 * a `touchEnd` naming one point lifts that one alone — a `touchMove` that drops
 * a point lifts the wrong finger. Verified by logging the events: the tap's
 * pointerup arrives while the key is still down, and no click follows it.
 */
async function tapWhileHolding(cdp: CDPSession, held: Pt, tap: Pt, check: () => Promise<void>): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [held] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [held, tap] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [tap] }); // lifts `tap` only
  await check();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const param = (page: Page, id: string): Promise<number> =>
  page.evaluate((p) => (window as any).__synth.bus.get(p) as number, id);

async function setup(page: Page): Promise<{ cdp: CDPSession; key: Pt }> {
  await gotoAndStart(page);
  await page.getByTestId('tab-seq').click();
  const cdp = await page.context().newCDPSession(page);
  // A white key: the chord's finger. It must stay sounding through the tap.
  const key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  return { cdp, key };
}

test('a seq MUTE toggles once from a tap while a key is held', async ({ page }) => {
  const { cdp, key } = await setup(page);
  const mute = await pointOf(page, 'switch-seq.t0.mute', null, 2);
  const keyEl = page.locator('[data-testid="keyboard"] [data-note]').first();
  const before = await param(page, 'seq.t0.mute');

  await tapWhileHolding(cdp, key, mute, async () => {
    await expect.poll(() => param(page, 'seq.t0.mute')).toBe(before >= 0.5 ? 0 : 1);
    await expect(keyEl).toHaveClass(/active/); // the held note still sounds
  });
  // Exactly once: no late synthesised click toggling it back.
  await page.waitForTimeout(400);
  expect(await param(page, 'seq.t0.mute')).toBe(before >= 0.5 ? 0 : 1);

  const again = await pointOf(page, 'switch-seq.t0.mute', null, 2);
  const key2 = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  await tapWhileHolding(cdp, key2, again, async () => {
    await expect.poll(() => param(page, 'seq.t0.mute')).toBe(before);
  });
});

test('a Segmented option and a bank letter answer a tap while a key is held', async ({ page }) => {
  const { cdp } = await setup(page);
  // Segmented: the song-wide tie mode (index 0 → 1).
  const seg = await pointOf(page, 'seg-seq.tieMode-1', null, 2);
  let key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  const tieBefore = await param(page, 'seq.tieMode');
  expect(tieBefore).toBe(0);
  await tapWhileHolding(cdp, key, seg, async () => {
    await expect.poll(() => param(page, 'seq.tieMode')).toBe(1);
  });

  // A bank letter: switching banks is a live move.
  const bank = await pointOf(page, 'bank-seq-1', null, 2);
  key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  await tapWhileHolding(cdp, key, bank, async () => {
    await expect.poll(() => page.evaluate(() => (window as any).__synth.patterns.seqEditBank as number)).toBe(1);
  });
});

/** One lone touch tap: down and up, nothing else held — the browser follows it with a click. */
async function loneTap(cdp: CDPSession, p: Pt): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('a dropdown opens and picks on lone taps, with no ghost click beneath (REQ-a-press-fires-exactly-once)', async ({ page }) => {
  const { cdp } = await setup(page);
  const dd = page.getByTestId('seq-chord-inversion'); // always populated; panel state only
  const steps = (): Promise<boolean[][]> => page.evaluate(() => {
    const p = (window as any).__synth.engine.patterns;
    const out: boolean[][] = [];
    for (let t = 0; p.seqTrack(t); t++) out.push(p.seqTrack(t).map((s: any) => s.on as boolean));
    return out;
  });
  const before = await steps();

  const toggle = dd.locator('button').first();
  await toggle.scrollIntoViewIfNeeded();
  const tb = (await toggle.boundingBox())!;
  await loneTap(cdp, { x: Math.round(tb.x + tb.width / 2), y: Math.round(tb.y + tb.height / 2), id: 1 });
  // Open — and still open once the tap's own click has bubbled to the document.
  await page.waitForTimeout(400);
  await expect(dd).toHaveClass(/\bopen\b/);

  const option = dd.locator('.dropdown-option').nth(1);
  const label = (await option.textContent())!;
  const ob = (await option.boundingBox())!;
  await loneTap(cdp, { x: Math.round(ob.x + ob.width / 2), y: Math.round(ob.y + ob.height / 2), id: 2 });
  await expect(dd).not.toHaveClass(/\bopen\b/);
  await expect(toggle).toContainText(label.trim());
  // The menu closed under the finger: its click must not land on what was beneath.
  await page.waitForTimeout(400);
  await expect(dd).not.toHaveClass(/\bopen\b/);
  expect(await steps()).toEqual(before);
});

test('a lone touch tap still toggles exactly once', async ({ page }) => {
  const { cdp } = await setup(page);
  const mute = await pointOf(page, 'switch-seq.t0.mute', null, 2);
  const before = await param(page, 'seq.t0.mute');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [mute] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => param(page, 'seq.t0.mute')).toBe(before >= 0.5 ? 0 : 1);
  await page.waitForTimeout(400); // the synthesised click must not undo it
  expect(await param(page, 'seq.t0.mute')).toBe(before >= 0.5 ? 0 : 1);
});
