import { test, expect, type Page, type CDPSession } from './fixtures';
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

test('the ruler, the scope buttons, the tempo lock and Clear answer a tap while a key is held (#266, regression)', async ({ page }) => {
  const { cdp } = await setup(page);
  const tapUnderKey = async (testid: string, check: () => Promise<void>): Promise<void> => {
    // Both scrolled into view first: measuring one must not move the other.
    await pointOf(page, testid, null, 2);
    const key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
    const target = await pointOf(page, testid, null, 2);
    await tapWhileHolding(cdp, key, target, check);
  };

  await tapUnderKey('ruler-seq-4', () =>
    expect.poll(() => page.evaluate(() => (window as any).__synth.engine.clock.cue as number)).toBe(4));
  await tapUnderKey('scope-toggle', () => expect(page.getByTestId('scope-toggle')).toHaveText('Spectrum'));
  await tapUnderKey('scope-channels-toggle', () => expect(page.getByTestId('scope-channels-toggle')).toHaveText('Stereo'));
  await tapUnderKey('tempolock-lfo.rate', () => expect.poll(() => param(page, 'lfo.sync')).toBeGreaterThan(0));
  await tapUnderKey('clear-seq', () => expect(page.getByTestId('clear-seq-bank')).toBeVisible());
});

test('a finger scrubs the ruler under a held key, whatever a third one taps (transport-position.md REQ-a-drag-on-the-ruler-scrubs)', async ({ page }) => {
  const { cdp } = await setup(page);
  await pointOf(page, 'ruler-seq-2', null, 2);
  const key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  const from = await pointOf(page, 'ruler-seq-2', null, 2);
  const to = { ...await pointOf(page, 'ruler-seq-9', null, 2), y: from.y };
  const other = await pointOf(page, 'ruler-seq-13', null, 3);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Pt[]): Promise<unknown> =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const cue = (): Promise<number> => page.evaluate(() => (window as any).__synth.engine.clock.cue as number);
  await page.evaluate(() => {
    (window as any).__seeks = 0;
    (window as any).__synth.engine.clock.onSeek(() => { (window as any).__seeks++; });
  });

  await send('touchStart', [key]);
  await send('touchStart', [key, from]);
  for (let i = 1; i <= 6; i++) {
    await send('touchMove', [key, { ...from, x: Math.round(from.x + ((to.x - from.x) * i) / 6) }]);
  }
  await expect(page.getByTestId('value-bubble')).toHaveText('Beat 3 · Step 10');
  await send('touchStart', [key, to, other]);
  await send('touchEnd', [other]); // lifts the third finger alone
  expect(await cue()).toBe(0);
  await send('touchEnd', [to]);
  await expect.poll(cue).toBe(9);
  await expect(page.locator('[data-testid="keyboard"] [data-note]').first()).toHaveClass(/active/);
  await send('touchEnd', []);
  await page.waitForTimeout(400); // no late click seeks again
  expect(await page.evaluate(() => (window as any).__seeks as number)).toBe(1);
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

/**
 * mute-hold.md REQ-a-held-mute-is-momentary: under a held chord, a mute held past
 * MUTE_HOLD_MS drops the part out and brings it back on release.
 */
test('a mute held under a chord drops out and comes back on release', async ({ page }) => {
  const { cdp, key } = await setup(page);
  const mute = await pointOf(page, 'switch-seq.t0.mute', null, 2);
  const keyEl = page.locator('[data-testid="keyboard"] [data-note]').first();
  expect(await param(page, 'seq.t0.mute')).toBe(0);

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [key] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [key, mute] });
  expect(await param(page, 'seq.t0.mute')).toBe(1); // at press: the drop-out starts on the beat
  await page.waitForTimeout(700); // past MUTE_HOLD_MS (500 ms)
  expect(await param(page, 'seq.t0.mute')).toBe(1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [mute] });
  await expect.poll(() => param(page, 'seq.t0.mute')).toBe(0); // back on release
  await expect(keyEl).toHaveClass(/active/); // the chord never stopped
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
});

/**
 * knob-drag.md REQ-a-second-finger-makes-the-drag-fine, through real touch
 * points: a second finger resting on the dial makes the next 90 px move the value
 * as 30 px did before it landed. `filter.cutoff` is linear (30–130).
 */
test('a second finger resting on a knob makes its drag fine', async ({ page }) => {
  await gotoAndStart(page);
  const cdp = await page.context().newCDPSession(page);
  const dial = page.getByTestId('knob-filter.cutoff').locator('.knob-dial');
  await dial.scrollIntoViewIfNeeded();
  const b = (await dial.boundingBox())!;
  const cx = Math.round(b.x + b.width / 2);
  const cy = Math.round(b.y + b.height / 2);
  // Low, so the whole test's travel (about 40 units) stays clear of the 130 ceiling.
  await page.evaluate(() => (window as any).__synth.bus.set('filter.cutoff', 40));
  const start = await param(page, 'filter.cutoff');

  const drag = (y: number): Promise<unknown> =>
    cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y, id: 1 }, ...rest] });
  let rest: Pt[] = [];
  // Chromium swallows the first pixels of a touch sequence (its slop), so each
  // phase is measured from its second move on: value per pixel, not per gesture.
  // It also delivers touch moves once a frame, after the CDP call has resolved: read
  // the value only once the page has seen the move, or it is a step or more behind.
  await page.evaluate(() => window.addEventListener('pointermove', (e) => { (window as any).__lastY = e.clientY; }));
  const arrived = (y: number) => page.waitForFunction((want) => Math.round((window as any).__lastY) === want, y);
  const slope = async (from: number, to: number): Promise<number> => {
    await drag(cy - from);
    await arrived(cy - from);
    const v0 = await param(page, 'filter.cutoff');
    for (let dy = from + 5; dy <= to; dy += 5) await drag(cy - dy);
    await arrived(cy - to);
    return ((await param(page, 'filter.cutoff')) - v0) / (to - from);
  };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
  for (let dy = 5; dy <= 30; dy += 5) await drag(cy - dy); // clear of Chromium's touch slop
  const coarse = await slope(35, 55); // coarse, per px
  expect(coarse).toBeGreaterThan(0);

  // The finger has slid up off the dial; a second one rests on it.
  rest = [{ x: cx, y: cy, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: cx, y: cy - 55, id: 1 }, ...rest],
  });
  await expect(page.getByTestId('knob-filter.cutoff')).toHaveClass(/fine/);
  const fine = await slope(60, 120); // fine, per px
  expect(fine / coarse).toBeCloseTo(1 / 3, 2); // KNOB_DRAG_PX / KNOB_FINE_DRAG_PX
  expect(start).toBeLessThan(await param(page, 'filter.cutoff'));

  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
});

test('a dock shortcut opens its window from a tap while a key is held (shortcut-dock.md REQ-a-shortcut-presses-under-a-held-chord)', async ({ page }) => {
  const { cdp, key } = await setup(page);
  const tile = await pointOf(page, 'dock-tile-win:transport', null, 2);
  const keyEl = page.locator('[data-testid="keyboard"] [data-note]').first();
  await tapWhileHolding(cdp, key, tile, async () => {
    await expect(page.getByTestId('transport-window')).toBeVisible();
    await expect(keyEl).toHaveClass(/active/);
  });
  // Exactly once: no late click closing it again.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('transport-window')).toBeVisible();
});

// playlist.md REQ-every-playlist-control-presses-under-a-chord: a set is played live.
test('a playlist control answers a tap while a key is held', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('websynth.playlists')) {
      localStorage.setItem('websynth.playlists', JSON.stringify([{ id: 'touch', name: 'Set' }]));
    }
  });
  const { cdp } = await setup(page);
  await page.getByTestId('tab-song').click();
  await page.getByTestId('playlist-open').click();
  const shuffle = page.getByTestId('playlist-shuffle');
  await expect(shuffle).toHaveAttribute('aria-pressed', 'false');
  const tap = await pointOf(page, 'playlist-shuffle', null, 2);
  const key = await pointOf(page, null, '[data-testid="keyboard"] [data-note]', 1);
  await tapWhileHolding(cdp, key, tap, async () => {
    await expect(shuffle).toHaveAttribute('aria-pressed', 'true');
  });
  await page.waitForTimeout(400);
  await expect(shuffle).toHaveAttribute('aria-pressed', 'true');
});
