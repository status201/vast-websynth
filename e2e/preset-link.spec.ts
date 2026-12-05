import { test, expect, type Page } from '@playwright/test';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { gotoAndStart, startAudio, busGet, busSet } from './helpers';

/**
 * Sound links (specs/features/preset-share-link.md): `#preset=<payload>` opens
 * the preset import wizard, whose Import and load stores and plays the sound
 * and clears the hash; and the preset manager's Share link row.
 */

/** Node-side twin of encodePresetLink's wire format: deflate-raw → base64url. */
const encodePayload = (json: string): string =>
  deflateRawSync(Buffer.from(json, 'utf8')).toString('base64url');

const LINKED = JSON.stringify({
  format: 'websynth-preset', version: 1, name: 'linked',
  params: { 'filter.cutoff': 40, 'filter.resonance': 2.4 },
});

/** Boot on a link and unlock audio (the wizard opens from the start handler). */
async function gotoLinkAndStart(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('websynth.onboarding.done', '1');
      localStorage.setItem('websynth.perf', 'off');
    } catch { /* ignore */ }
  });
  await page.goto('/' + hash);
  await startAudio(page);
}

const stored = (page: Page, name: string): Promise<boolean> =>
  page.evaluate((n) => Object.keys(localStorage).some((k) => k.startsWith('websynth.preset.') && k.endsWith(n)), name);

test.describe('sound share links', () => {
  // REQ-a-preset-link-opens-the-import-wizard, REQ-a-one-sound-link-imports-and-loads, REQ-a-preset-link-clears-when-imported
  test('a #preset= link opens the wizard, and Import and load plays the sound', async ({ page }) => {
    await gotoLinkAndStart(page, `#preset=${encodePayload(LINKED)}`);

    await expect(page.getByTestId('preset-import-review')).toBeVisible();
    await expect(page.getByTestId('preset-import-row-linked')).toContainText('new');
    const confirm = page.getByTestId('preset-import-confirm');
    await expect(confirm).toHaveText('Import and load');
    await confirm.click();

    await expect.poll(() => busGet(page, 'filter.cutoff')).toBe(40);
    expect(await busGet(page, 'filter.resonance')).toBe(2.4);
    expect(await stored(page, 'linked')).toBe(true);
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('');
  });

  test('cancelling leaves the sound, the store and the hash alone', async ({ page }) => {
    await gotoLinkAndStart(page, `#preset=${encodePayload(LINKED)}`);
    const before = await busGet(page, 'filter.cutoff');
    await expect(page.getByTestId('preset-import-review')).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('preset-manager')).toHaveCount(0);
    expect(await busGet(page, 'filter.cutoff')).toBe(before);
    expect(await stored(page, 'linked')).toBe(false);
    expect(await page.evaluate(() => window.location.hash)).toContain('#preset=');
  });

  // REQ-the-preset-manager-shares-a-link
  test('Share link shows the live sound as a link and a QR', async ({ page, baseURL }) => {
    await gotoAndStart(page);
    await busSet(page, 'filter.cutoff', 40);
    await page.getByTestId('preset-save').click();
    await page.getByTestId('preset-mgr-share').click();

    await expect(page.getByTestId('share-dialog')).toBeVisible();
    await expect(page.getByTestId('share-qr')).toBeVisible();
    const url = await page.getByTestId('share-url').inputValue();
    expect(url.startsWith(`${baseURL?.replace(/\/$/, '')}/#preset=`)).toBe(true);
    const file = JSON.parse(inflateRawSync(Buffer.from(url.split('#preset=')[1]!, 'base64url')).toString('utf8')) as
      { format: string; params: Record<string, number> };
    expect(file.format).toBe('websynth-preset');
    expect(file.params['filter.cutoff']).toBe(40);
  });
});
