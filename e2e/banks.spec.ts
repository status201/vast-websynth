import { test, expect, type Page } from './fixtures';
import { gotoAndStart, busSet } from './helpers';
import { MIN_BANK_COUNT, MAX_BANK_COUNT } from '../src/state/patterns';

/**
 * Sequencer bank switching via the BankBar. Editing a step writes to
 * the current edit bank; switching banks should reveal a different (here empty)
 * grid; the Copy arm clones the current bank into the next-clicked one.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const stepOnInBank = (page: Page, bank: number, step: number) =>
  page.evaluate((a) => (window as any).__synth.patterns.seqBanks[a.bank][0][a.step].on as boolean, { bank, step });
const editBank = (page: Page) =>
  page.evaluate(() => (window as any).__synth.patterns.seqEditBank as number);

test.describe('sequencer banks', () => {
  test('editing, switching and copying banks', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();

    // Turn step 0 on in bank A (the default edit bank).
    if (!(await stepOnInBank(page, 0, 0))) {
      await page.getByTestId('seq-step-0').click();
    }
    expect(await stepOnInBank(page, 0, 0)).toBe(true);

    // Switch to bank B → its grid is independent and empty here. (The grid
    // renders from this same PatternStore state read via the bridge.)
    await page.getByTestId('bank-seq-1').click();
    expect(await editBank(page)).toBe(1);
    expect(await stepOnInBank(page, 1, 0)).toBe(false);

    // Copy bank A into bank B: select A, arm Copy, click B.
    await page.getByTestId('bank-seq-0').click();
    await page.getByTestId('bank-seq-copy').click();
    await page.getByTestId('bank-seq-1').click();

    expect(await editBank(page)).toBe(1); // copy also selects the target
    expect(await stepOnInBank(page, 1, 0)).toBe(true); // clone landed
  });

  test('Follow tracks the arrangement; a manual click disables it', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();

    // Follow is on by default.
    await expect(page.getByTestId('bank-seq-follow')).toHaveClass(/\bon\b/);

    // Enable a seq chain A,B,B,B via the dev bridge and start the transport
    // (B holds for three bars so the manual-click step below can't race the
    // chain wrapping back to A).
    await page.evaluate(() => (window as any).__synth.engine.arrangement.setSeqChain([0, 1, 1, 1], true));
    // A 1 s bar: the wait below is one bar of real time, and B's three bars
    // still leave the manual click seconds of room.
    await busSet(page, 'transport.bpm', 240);
    await page.getByTestId('transport-play').click();

    // After a bar the play bank advances to B — the edit bank follows.
    await expect(page.getByTestId('bank-seq-1')).toHaveClass(/\bactive\b/, { timeout: 15_000 });
    expect(await editBank(page)).toBe(1);

    // Manually picking another bank while the song runs = editing intent:
    // Follow turns off and the view stays put from then on.
    await page.getByTestId('bank-seq-0').click();
    await expect(page.getByTestId('bank-seq-follow')).not.toHaveClass(/\bon\b/);
    expect(await editBank(page)).toBe(0);

    await page.getByTestId('transport-play').click(); // stop
  });
});

/**
 * Growing and shrinking a machine's bank count (specs/features/banks.md
 * REQ-a-bank-is-added-on-demand / REQ-a-bank-is-removed-only-when-unused).
 */
const bankCount = (page: Page, lane: string) =>
  page.evaluate((l) => (window as any).__synth.patterns.bankCount(l) as number, lane);

test.describe('growing a machine past four banks', () => {
  test('+ reveals banks one at a time, per machine, up to the ceiling', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();

    // Four to start, and no E.
    expect(await bankCount(page, 'seq')).toBe(4);
    await expect(page.getByTestId('bank-seq-4')).toHaveCount(0);

    await page.getByTestId('bank-seq-add').click();
    await expect(page.getByTestId('bank-seq-4')).toBeVisible();
    expect(await bankCount(page, 'seq')).toBe(5);
    // Per machine: the drum machine did not grow with it.
    expect(await bankCount(page, 'drum')).toBe(4);

    // Up to the ceiling; the + arm then disappears rather than sitting there dead.
    for (let i = MIN_BANK_COUNT + 1; i < MAX_BANK_COUNT; i++) await page.getByTestId('bank-seq-add').click();
    expect(await bankCount(page, 'seq')).toBe(MAX_BANK_COUNT);
    await expect(page.getByTestId(`bank-seq-${MAX_BANK_COUNT - 1}`)).toBeVisible();
    await expect(page.getByTestId('bank-seq-add')).toHaveCount(0);
  });

  // banks.md REQ-the-bank-bar-wraps-rather-than-pages /
  // responsive-machine-header.md REQ-the-bank-segment-wraps-internally
  test('a fully grown bank bar wraps on a phone instead of scrolling sideways', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();
    while (await bankCount(page, 'seq') < MAX_BANK_COUNT) {
      await page.getByTestId('bank-seq-add').click();
    }
    const first = page.getByTestId('bank-seq-0');
    const last = page.getByTestId(`bank-seq-${MAX_BANK_COUNT - 1}`);
    await expect(first).toBeVisible();
    await expect(last).toBeVisible();
    // Every letter is inside the viewport, so nothing is reached by scrolling.
    for (let i = 0; i < MAX_BANK_COUNT; i++) {
      const box = (await page.getByTestId(`bank-seq-${i}`).boundingBox())!;
      expect(box.x, `bank ${i}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `bank ${i}`).toBeLessThanOrEqual(375);
    }
    // ...because the row wrapped: P sits on a lower line than A.
    const a = (await first.boundingBox())!;
    const p = (await last.boundingBox())!;
    expect(p.y).toBeGreaterThan(a.y);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('a grown bank holds its own pattern and can be chained', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();
    await page.getByTestId('bank-seq-add').click();

    // Write into bank E; A is untouched.
    await page.getByTestId('bank-seq-4').click();
    expect(await editBank(page)).toBe(4);
    await page.getByTestId('seq-step-2').click();
    expect(await stepOnInBank(page, 4, 2)).toBe(true);
    expect(await stepOnInBank(page, 0, 2)).toBe(false);

    // It survives a round trip through another bank.
    await page.getByTestId('bank-seq-0').click();
    await page.getByTestId('bank-seq-4').click();
    expect(await stepOnInBank(page, 4, 2)).toBe(true);

    // And the Song tab offers it as a chain slot, which appends a real chip.
    await page.getByTestId('tab-song').click();
    await expect(page.getByTestId('chain-add-seq-4')).toBeVisible();
    await page.getByTestId('chain-add-seq-4').click();
    const steps = await page.evaluate(
      () => (window as any).__synth.engine.arrangement.seq.steps as number[]);
    expect(steps.at(-1)).toBe(4);
  });

  test('- refuses while the top bank is in use, then drops it', async ({ page }) => {
    await gotoAndStart(page);
    await page.getByTestId('tab-seq').click();
    await page.getByTestId('bank-seq-add').click();
    await page.getByTestId('bank-seq-4').click();
    await page.getByTestId('seq-step-3').click();

    const minus = page.getByTestId('bank-seq-remove');
    await expect(minus).toBeDisabled();
    await expect(minus).toHaveAttribute('title', /clear it first/i);

    // Clear bank E and the arm comes alive.
    await page.getByTestId('clear-seq').click();
    await page.getByTestId('clear-seq-bank').click();
    await expect(minus).toBeEnabled();
    await minus.click();
    expect(await bankCount(page, 'seq')).toBe(4);
    await expect(page.getByTestId('bank-seq-4')).toHaveCount(0);
  });
});
