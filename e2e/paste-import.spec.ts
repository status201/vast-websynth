import { test, expect } from '@playwright/test';
import { gotoAndStart, busGet, sessionDisplay } from './helpers';

/**
 * specs/features/paste-import.md — the paste door end to end. The payloads here
 * are shaped like real AI replies (fenced, with prose around them), which is the
 * whole reason the feature exists.
 */

const SONG = {
  format: 'websynth-song-author',
  version: 1,
  name: 'Pasted Loop',
  params: { 'transport.bpm': 137 },
  seq: [{ notes: ['A2', null, 'A2', null, 'C3', null, 'A2', null] }],
  drums: [{ kick: [0, 4, 8, 12], chat: [2, 6, 10, 14] }],
};

const BANK = {
  format: 'websynth-preset-bank',
  version: 1,
  name: 'pasted-bank',
  presets: {
    'Pasted Lead': { 'filter.cutoff': 88, 'filter.resonance': 1.1 },
    'Pasted Bass': { 'filter.cutoff': 52, 'filter.resonance': 2.2 },
  },
};

/** An agent's answer: prose, a fenced block, more prose. */
const asReply = (payload: unknown): string =>
  `Here you go!\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\`\n\nWant it faster?`;

async function openSongTab(page: import('@playwright/test').Page): Promise<void> {
  await page.getByTestId('tab-song').click();
}

test('pasting a fenced AI reply loads the song', async ({ page }) => {
  await gotoAndStart(page);
  await openSongTab(page);

  await page.getByTestId('song-paste').click();
  await expect(page.getByTestId('paste-modal')).toBeVisible();

  await page.getByTestId('paste-input').fill(asReply(SONG));
  // The status line recognizes it before anything is applied.
  await expect(page.getByTestId('paste-status')).toContainText('Pasted Loop');
  const confirm = page.getByTestId('paste-confirm');
  await expect(confirm).toHaveText('Load song');
  await confirm.click();

  await expect(page.getByTestId('paste-modal')).toBeHidden();
  // The song went through the normal import path: params applied, name active,
  // and the load-undo toast offered.
  expect(await busGet(page, 'transport.bpm')).toBe(137);
  expect(await sessionDisplay(page)).toContain('Pasted Loop');
  await expect(page.getByTestId('song-undo-toast')).toBeVisible();
});

test('pasting a bank routes into the preset import review step', async ({ page }) => {
  await gotoAndStart(page);
  await openSongTab(page);

  await page.getByTestId('song-paste').click();
  await page.getByTestId('paste-input').fill(asReply(BANK));
  await expect(page.getByTestId('paste-status')).toContainText('2 sounds');

  const confirm = page.getByTestId('paste-confirm');
  await expect(confirm).toHaveText('Review 2 presets');
  await confirm.click();

  // Straight to the wizard's review step — not the file-picker home.
  const review = page.getByTestId('preset-import-review');
  await expect(review).toBeVisible();
  await expect(page.getByTestId('preset-import-row-Pasted Lead')).toBeVisible();
  await page.getByTestId('preset-import-confirm').click();

  // Imported sounds reach the header dropdown; the live patch is untouched. The
  // list is built when the menu opens (dropdown.md REQ-options-are-built-when-the-menu-opens),
  // so look where a player would: in the open menu, not the closed toggle.
  const select = page.getByTestId('preset-select');
  await select.locator('button').first().click();
  await expect(select.locator('.dropdown-option', { hasText: /^Pasted Lead$/ })).toBeVisible();
  await page.keyboard.press('Escape');
});

// The paste door shows no errors of its own (REQ-paste-confirm-routes-by-kind/REQ-a-refused-load-leaves-the-text), so a bad pasted
// preset is explained by the wizard's strip or nowhere at all.
test('a malformed pasted bank lands on the wizard strip with every problem', async ({ page }) => {
  await gotoAndStart(page);
  await openSongTab(page);

  const presets: Record<string, unknown> = {};
  for (let i = 0; i < 5; i++) presets[`bad ${i}`] = { 'filter.cutoff': `nope-${i}` };
  await page.getByTestId('song-paste').click();
  await page.getByTestId('paste-input').fill(asReply({
    format: 'websynth-preset-bank', version: 1, name: 'Broken', presets,
  }));
  // The classifier only counts entries, so it happily offers to review them —
  // the validation that refuses them happens one step later, in the wizard.
  await expect(page.getByTestId('paste-status')).toContainText('5 sounds');
  await page.getByTestId('paste-confirm').click();

  const strip = page.getByTestId('preset-import-errors');
  await expect(strip).toBeVisible();
  await expect(strip).toContainText('5 problems');
  await expect(strip).toContainText('bad 4');
  await expect(page.getByTestId('preset-import-review')).toBeHidden();
});

test('junk is refused with a reason and the confirm stays disabled', async ({ page }) => {
  await gotoAndStart(page);
  await openSongTab(page);

  await page.getByTestId('song-paste').click();
  await page.getByTestId('paste-input').fill('Sorry — I can only describe it in words.');
  await expect(page.getByTestId('paste-status')).toContainText('No JSON');
  await expect(page.getByTestId('paste-confirm')).toBeDisabled();
});

test('the AI Prompt modal embeds the same paste step', async ({ page }) => {
  await gotoAndStart(page);
  await openSongTab(page);

  // The sparkle is an aria-hidden drawing now, so the accessible name is the
  // words alone — which is the point (iconography.md REQ-an-icon-is-aria-hidden).
  await page.getByRole('button', { name: 'AI Prompt' }).click();
  await page.getByTestId('paste-input').fill(asReply(SONG));
  await page.getByTestId('paste-confirm').click();

  // A successful load closes the AI modal so the user sees what landed.
  await expect(page.getByTestId('paste-input')).toBeHidden();
  expect(await busGet(page, 'transport.bpm')).toBe(137);
});

// ai-prompt.md REQ-one-window-serves-songs-and-sounds — the Presets window's own AI Prompt.
test.describe('the AI Prompt for a sound', () => {
  const openSoundPrompt = async (page: import('@playwright/test').Page): Promise<void> => {
    await gotoAndStart(page);
    await page.getByTestId('preset-save').click();
    await page.getByTestId('preset-mgr-ai').click();
    await expect(page.getByRole('dialog', { name: 'Generate a sound with AI' })).toBeVisible();
    await expect(page.getByTestId('preset-manager')).not.toBeAttached();
  };

  test('a pasted sound goes through the review into the Preset menu', async ({ page }) => {
    await openSoundPrompt(page);
    await page.getByTestId('paste-input').fill(asReply({
      format: 'websynth-preset', version: 1, name: 'AI Glass', params: { 'filter.cutoff': 88 },
    }));
    await page.getByTestId('paste-confirm').click();

    await expect(page.getByTestId('preset-import-row-AI Glass')).toBeVisible();
    await expect(page.getByTestId('paste-input')).toBeHidden();
    await page.getByTestId('preset-import-confirm').click();

    const select = page.getByTestId('preset-select');
    await select.click();
    await select.getByText('AI Glass', { exact: true }).click();
    await expect.poll(() => busGet(page, 'filter.cutoff')).toBe(88);
  });

  test('a song pasted there still loads', async ({ page }) => {
    await openSoundPrompt(page);
    await page.getByTestId('paste-input').fill(asReply(SONG));
    await page.getByTestId('paste-confirm').click();
    await expect(page.getByTestId('paste-input')).toBeHidden();
    expect(await busGet(page, 'transport.bpm')).toBe(137);
  });
});

/**
 * paste-import.md REQ-a-dropped-file-takes-the-paste-routes — a real File through a
 * real DataTransfer, dispatched where the browser would: on the page. Left
 * unclaimed, Chromium would navigate the tab to the file.
 */
test.describe('dropping a file on the window', () => {
  const drop = async (page: import('@playwright/test').Page, name: string, body: string): Promise<void> => {
    const dt = await page.evaluateHandle(([n, b]) => {
      const d = new DataTransfer();
      d.items.add(new File([b], n, { type: 'application/json' }));
      return d;
    }, [name, body] as const);
    await page.dispatchEvent('body', 'dragenter', { dataTransfer: dt });
    await page.dispatchEvent('body', 'dragover', { dataTransfer: dt });
    await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
  };

  test('a song file imports, and the tab stays on the app', async ({ page }) => {
    await gotoAndStart(page);
    const url = page.url();
    await drop(page, 'dropped.json', JSON.stringify({ ...SONG, name: 'Dropped Loop' }));
    await expect.poll(() => busGet(page, 'transport.bpm')).toBe(137);
    expect(page.url()).toBe(url);
  });

  test('a preset bank opens the import review', async ({ page }) => {
    await gotoAndStart(page);
    await drop(page, 'bank.json', JSON.stringify(BANK));
    await expect(page.getByTestId('preset-import-review')).toBeVisible();
  });
});
