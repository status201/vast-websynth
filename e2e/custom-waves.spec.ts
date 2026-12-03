import { test, expect } from '@playwright/test';
import { gotoAndStart } from './helpers';

/** specs/features/custom-waves.md — picking a wave family from the OSC title. */

test('the OSC title picks a family and the switch picks its shape', async ({ page }) => {
  await gotoAndStart(page);
  const wave = () => page.evaluate(() => (window as any).__synth.bus.get('osc1.wave') as number);
  const title = page.getByTestId('dropdown-osc1.family');

  await expect(title).toContainText('BASIC');
  await title.getByRole('button').click();
  await page.getByRole('option', { name: 'ORGAN' }).or(page.getByRole('button', { name: 'ORGAN', exact: true })).first().click();
  await expect(title).toContainText('ORGAN');
  expect(await wave()).toBe(5);

  await page.getByTestId('seg-osc1.wave-7').click();
  expect(await wave()).toBe(7);
  await expect(page.getByTestId('seg-osc1.wave-2')).toBeHidden();
});
