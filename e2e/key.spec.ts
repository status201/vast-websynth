import { test, expect } from './fixtures';
import { gotoAndStart } from './helpers';

/**
 * The KEY tab and the sequencer's chord tools end to end
 * (scale-quantization.md, chord-tools.md).
 *
 * The point of these three is that the feature is *reachable* and that the two
 * destructive editor actions land in the store — the pitch maths itself is unit
 * tested, and whether the result is musical is a listening job (ADR-010).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const get = (page: import('@playwright/test').Page, id: string) =>
  page.evaluate((p) => (window as any).__synth.bus.get(p) as number, id);
const seqNote = (page: import('@playwright/test').Page, track: number, step: number) =>
  page.evaluate(
    ([t, s]) => (window as any).__synth.patterns.seqTrack(t)[s].note as number,
    [track, step] as const,
  );

/** Pick a labelled option out of one of the KEY tab's dropdowns. */
async function choose(
  page: import('@playwright/test').Page, testid: string, label: string,
): Promise<void> {
  const dd = page.getByTestId(testid);
  await dd.click();
  // Not by name: the toggle carries the current value too (dropdown.md REQ-an-option-carries-the-bridge-class).
  await dd.locator('.dropdown-option', { hasText: new RegExp(`^${label}$`) }).click();
}

test.describe('key & chord tools', () => {
  test('choosing a scale lights the tab lamp and quantizes playback', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    expect(await get(page, 'scale.type')).toBe(0); // chromatic by default

    await expect(page.getByTestId('tab-key')).toHaveAttribute('aria-label', 'Key — off');
    await choose(page, 'key-scale', 'major');
    expect(await get(page, 'scale.type')).toBeGreaterThan(0);
    // machine-status.md REQ-the-arpeggiator-tab-has-a-lamp — readable without opening the tab.
    await expect(page.getByTestId('tab-key')).toHaveAttribute('aria-label', 'Key — on');
  });

  test('the map paints five visually distinct states', async ({ page }) => {
    // The unit tests pin the roles; this pins that the CSS actually resolves them to
    // five different colours — the half a jsdom test cannot see.
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    await choose(page, 'key-scale', 'major');
    await choose(page, 'key-chord', 'triad');
    await choose(page, 'key-extra', 'blue b5');     // F# over C (v4)
    // `.white` carries a 120ms transition, so let it settle before reading colours.
    await page.waitForTimeout(400);

    const bg = (semi: number) => page.getByTestId(`key-map-${semi}`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    // F# is a black key, so it is compared with the black out-of-scale C# as well as
    // with the four white states.
    const [root, chord, scale, out, extra] = await Promise.all([bg(0), bg(4), bg(2), bg(1), bg(6)]);
    expect(new Set([root, chord, scale, out, extra]).size).toBe(5);
  });

  // scale-quantization.md REQ-an-extra-note-is-admitted-not-a-degree / REQ-the-extra-note-wears-its-own-role (v4).
  test('an extra note reaches the keyboard and survives SNAP', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    await choose(page, 'key-root', 'E');
    await choose(page, 'key-scale', 'dorian');
    await choose(page, 'key-extra', 'blue b5');
    await expect(page.getByTestId('key-hint')).toContainText('A# (blue b5)');
    // C3-B5 drawn: three A#s.
    await expect(page.getByTestId('keyboard').locator('[data-role="extra"]')).toHaveCount(3);

    await page.getByTestId('tab-seq').click();
    await page.evaluate(() =>
      (window as any).__synth.patterns.setSeqStep(0, 0, { on: true, note: 46 }));
    await page.getByTestId('seq-snap').click();
    await expect(page.getByTestId('seq-snap-toast')).toBeVisible();
    expect(await seqNote(page, 0, 0)).toBe(46);   // Bb2 kept, not snapped to A2
  });

  test('the playable keyboard wears the key, and only while one is set', async ({ page }) => {
    // scale-quantization.md REQ-the-key-is-shown-where-you-play. The roles themselves are unit tested; what only an
    // E2E can show is that the real app wires the KEY tab's dropdowns through to the
    // keyboard at the bottom of the screen — two surfaces that never touch in a unit test.
    await gotoAndStart(page);
    const roles = (role: string) =>
      page.getByTestId('keyboard').locator(`[data-role="${role}"]`);

    await expect(roles('root')).toHaveCount(0); // chromatic: the keyboard is untouched
    await expect(roles('scale')).toHaveCount(0);

    await page.getByTestId('tab-key').click();
    await choose(page, 'key-scale', 'major');

    // C3-B5 is drawn on a desktop viewport: three C's, and D E F G A B in each octave.
    await expect(roles('root')).toHaveCount(3);
    await expect(roles('scale')).toHaveCount(18);
    await expect(roles('chord')).toHaveCount(0);   // no voicing chosen yet

    await choose(page, 'key-chord', 'triad');
    await expect(roles('chord')).toHaveCount(6);   // E and G, three octaves each
    await expect(roles('root')).toHaveCount(3);    // the root still outranks them
    await expect(roles('scale')).toHaveCount(12);

    await choose(page, 'key-scale', 'chromatic');
    await expect(page.getByTestId('keyboard').locator('[data-role]')).toHaveCount(0);
  });

  // user-scales.md — built, named and played from the KEY tab, and still there after a reload.
  test('a user scale is edited, named, shown on the keyboard and survives a reload', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    await expect(page.getByTestId('scale-editor')).toBeHidden();
    await choose(page, 'key-scale', 'UA');
    await expect(page.getByTestId('scale-editor')).toBeVisible();
    await expect(page.getByTestId('key-hint')).toContainText('UA is empty');
    await expect(page.getByTestId('tab-key')).toHaveAttribute('aria-label', 'Key — off');

    for (const step of [3, 7]) await page.getByTestId(`scale-editor-${step}`).click();
    const weight = (step: number) => page.getByTestId(`scale-editor-note-${step}`)
      .evaluate((l) => getComputedStyle(l).fontWeight);
    expect([await weight(3), await weight(4)]).toEqual(['700', '400']); // D# is lit, E is not
    await expect(page.getByTestId('tab-key')).toHaveAttribute('aria-label', 'Key — on');
    const inScale = page.getByTestId('keyboard').locator('[data-role="scale"]');
    await expect(inScale).toHaveCount(6); // D# and G, in three octaves

    // Every letter here is a note key too: typing a name must play nothing.
    await page.evaluate(() => {
      const w = window as any;
      w.__played = 0;
      const { bus } = w.__synth;
      const noteOn = bus.noteOn.bind(bus);
      bus.noteOn = (...a: unknown[]) => { w.__played++; return noteOn(...a); };
    });
    const name = page.getByTestId('scale-editor-name');
    await name.click();
    await name.pressSequentially('my scale');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => (window as any).__played)).toBe(0);
    await expect(page.getByTestId('key-hint')).toContainText('UA my scale');

    await page.waitForTimeout(1500); // the session autosave's debounce
    await page.reload();
    await page.getByTestId('tab-key').click();
    await expect(page.getByTestId('key-scale')).toContainText('UA my scale');
    await expect(name).toHaveValue('my scale');
    await expect(page.getByTestId('scale-editor-3')).toHaveAttribute('aria-pressed', 'true');
    await expect(inScale).toHaveCount(6);
  });

  test('both info badges resolve their anchors and open (onboarding REQ-about-is-the-single-door-for-help)', async ({ page }) => {
    // The unit test pins the copy; only this pins that the anchors actually resolve —
    // a typo'd testid in ANCHORS silently drops the badge and nothing else notices.
    await gotoAndStart(page);
    await page.getByTestId('info-badges').click();

    const keyBadge = page.getByTestId('info-badge-key');
    await expect(keyBadge).toBeVisible();
    await keyBadge.click();
    await expect(page.locator('.modal, [role="dialog"]').first()).toContainText('never rewritten');
    await page.keyboard.press('Escape');

    await page.getByTestId('tab-seq').click();
    // The Chord control sits under the step grid, close to the fold, and a badge
    // below the fold is hidden by design (info-badges.md). Header wrapping differs
    // with the platform's fonts, so bring the anchor into view rather than assume it.
    await page.getByTestId('seq-chord').scrollIntoViewIfNeeded();
    const chordBadge = page.getByTestId('info-badge-seq.chord');
    await expect(chordBadge).toBeVisible();
    await chordBadge.click();
    await expect(page.locator('.modal, [role="dialog"]').first()).toContainText('Undo');
  });

  test('chord memory is blocked until a scale is chosen', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();

    const chord = page.getByTestId('key-chord');
    await chord.click();
    await expect(chord.getByRole('button', { name: 'triad', exact: true })).toBeDisabled();
    await expect(page.getByTestId('key-hint')).toContainText('Chromatic');
  });

  // chord-tools.md REQ-the-writer-can-invert — the picker reaches the writer.
  test('the chord writer writes the chosen inversion', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    await choose(page, 'key-scale', 'major');
    await page.getByTestId('tab-seq').click();
    await page.evaluate(() =>
      (window as any).__synth.patterns.setSeqStep(0, 0, { on: true, note: 60 }));

    await choose(page, 'seq-chord-inversion', '1st');
    await choose(page, 'seq-chord', 'I — C');
    const notes = await Promise.all([0, 1, 2].map((t) => seqNote(page, t, 0)));
    expect(notes).toEqual([64, 67, 72]);   // E4 G4 C5: the third in the bass
  });

  test('SNAP rewrites the bank into the scale and one undo restores it', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-key').click();
    await choose(page, 'key-scale', 'major');

    await page.getByTestId('tab-seq').click();
    // Put a deliberately out-of-key note on track 1 step 0.
    await page.evaluate(() =>
      (window as any).__synth.patterns.setSeqStep(0, 0, { on: true, note: 61 }));
    expect(await seqNote(page, 0, 0)).toBe(61);

    await page.getByTestId('seq-snap').click();
    await expect(page.getByTestId('seq-snap-toast')).toBeVisible();
    expect(await seqNote(page, 0, 0)).toBe(60); // C# -> C

    await page.getByTestId('undo-seq').click();
    expect(await seqNote(page, 0, 0)).toBe(61);
  });
});
