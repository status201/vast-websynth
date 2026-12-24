import { test, expect } from './fixtures';
import { gotoAndStart } from './helpers';

/**
 * specs/features/runtime-performance.md REQ-a-hidden-panel-is-built-after-boot: the
 * Drums, Sampler and Motion panels come after boot. Everything else in this suite meets them
 * already built; these hold the code back to meet them late.
 */
test('a tab opened before its panel has loaded fills in when it does', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/panels/sampler-panel.ts*', async (route) => { await held; await route.continue(); });
  await gotoAndStart(page);
  await page.getByTestId('info-badges').click();
  await expect(page.getByTestId('info-badge-sampler')).toBeVisible();
  await page.getByTestId('tab-sampler').click();
  await expect(page.getByTestId('sampler-step-0-0')).toHaveCount(0);

  release();
  await expect(page.getByTestId('sampler-step-0-0')).toBeVisible();
  // The badges were on first (info-badges.md REQ-a-late-panel-gets-its-badges).
  await expect(page.getByTestId('info-badge-transport.ruler.sampler')).toBeVisible();
});

test('a drum-kit file that beats the Drums panel still opens its review', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/panels/drum-panel.ts*', async (route) => { await held; await route.continue(); });
  await gotoAndStart(page);
  await page.getByTestId('tab-song').click();
  await page.getByTestId('song-paste').click();
  await page.getByTestId('paste-input').fill(
    '{"format":"websynth-drum-kits","version":1,"name":"K","kits":{"Dub":{"drum.choke":1}}}');
  await page.getByTestId('paste-confirm').click();
  await expect(page.getByTestId('kit-manager')).toHaveCount(0);

  release();
  await expect(page.getByTestId('kit-import-row-Dub')).toContainText('new');
});

test('a panel whose code will not load says so, and Retry builds it', async ({ page }) => {
  let blocked = true;
  await page.route('**/panels/motion-panel.ts*', (route) => (blocked ? route.abort() : route.continue()));
  await gotoAndStart(page);
  await page.getByTestId('tab-motion').click();
  const toast = page.getByTestId('lazy-load-failed-toast');
  await expect(toast).toContainText('the Motion sequencer');
  blocked = false;
  await toast.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('motion-step-0')).toBeVisible();
});
