import { test, expect, type Page } from './fixtures';
import { gotoAndStart, demoLibrary } from './helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * MIDI program changes in the real app (specs/features/midi-program-change.md), from
 * the bytes of a fake MIDI keyboard to the song or the sound they bring up. The unit
 * suites pin each half; only this crosses the lazy load, the bridge and the Song panel.
 */
async function withKeyboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const input: any = { id: 'k', name: 'Keys', type: 'input', state: 'connected', onmidimessage: null };
    (window as any).__midi = (...bytes: number[]) =>
      input.onmidimessage({ data: new Uint8Array(bytes), timeStamp: performance.now() });
    (window as any).__wired = () => input.onmidimessage !== null;
    (navigator as any).requestMIDIAccess = async () =>
      ({ inputs: new Map([['k', input]]), outputs: new Map(), onstatechange: null });
  });
  await gotoAndStart(page);
  await page.getByTestId('tab-song').click(); // MIDI waits for the first gesture
  await page.waitForFunction(() => (window as any).__wired());
  await expect(page.getByTestId('sync-programs')).toBeVisible();
}

const program = (page: Page, value: number) => page.evaluate((v) => (window as any).__midi(0xc0, v), value);
const playing = (page: Page) => page.evaluate(() => (window as any).__synth.engine.clock.playing as boolean);

async function choose(page: Page, option: string): Promise<void> {
  await page.getByTestId('sync-programs').getByRole('button').first().click();
  await page.locator('[data-testid="sync-programs"] .dropdown-option', { hasText: option }).click();
}

test('a program change loads its playlist row, and while playing changes song without stopping', async ({ page }) => {
  await withKeyboard(page);
  const [a, b] = (await demoLibrary(page)).filter((d) => d.kind !== 'zip').map((d) => d.name);
  await page.getByTestId('playlist-open').click();
  await page.getByTestId('playlist-new').click();
  await page.getByTestId('dialog-input').fill('Gig');
  await page.getByTestId('dialog-confirm').click();
  await page.getByTestId('playlist-add').click();
  await page.getByTestId(`playlist-add-pick-demo:${a}`).click();
  await page.getByTestId(`playlist-add-pick-demo:${b}`).click();
  await page.getByTestId('playlist-add-picker-done').click();
  await expect(page.getByTestId(`playlist-number-demo:${b}`)).toHaveText('2');
  const row = (name: string) => page.getByTestId(`playlist-row-demo:${name}`);

  // Off, the default: a keyboard that sends one of its own accord changes nothing.
  await program(page, 1);
  await expect(row(b!)).toHaveAttribute('data-state', '');

  await choose(page, 'Playlist: Gig');
  await program(page, 1);
  await expect(row(b!)).toHaveAttribute('data-state', 'playing', { timeout: 10_000 });
  expect(await playing(page)).toBe(false);

  await page.getByTestId('playlist-play').click();
  await expect.poll(() => playing(page)).toBe(true);
  await program(page, 0);
  await expect(row(a!)).toHaveAttribute('data-state', 'playing', { timeout: 10_000 });
  expect(await playing(page)).toBe(true);
});

test('a sound is taught by sending its program, then brought up by it after a reload', async ({ page }) => {
  await withKeyboard(page);
  await choose(page, 'Sounds');
  await page.getByTestId('sync-programs-assign').click();
  const pick = page.getByTestId('midi-sounds-pick');
  await pick.getByRole('button').first().click();
  await pick.locator('.dropdown-option').filter({ hasText: /^acid$/ }).click();
  await expect(page.getByTestId('midi-sounds-status')).toContainText('Waiting for a program change for “acid”');
  await program(page, 4);
  await expect(page.getByTestId('midi-sounds-row-5')).toContainText('acid');
  await page.getByTestId('midi-sounds-close').click();

  await page.reload();
  await page.getByTestId('tab-song').click();
  await page.waitForFunction(() => (window as any).__wired());
  await expect(page.getByTestId('sync-programs')).toContainText('Sounds');
  const preset = page.getByTestId('preset-select');
  await preset.getByRole('button').first().click();
  await preset.locator('.dropdown-option').filter({ hasText: /^basic$/ }).click();
  await expect(preset.getByRole('button').first()).toContainText('basic');
  await program(page, 4);
  await expect(preset.getByRole('button').first()).toContainText('acid');
});
