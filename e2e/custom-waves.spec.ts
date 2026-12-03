import { test, expect } from '@playwright/test';
import { gotoAndStart } from './helpers';

/** specs/features/custom-waves.md — picking a wave family from the OSC title. */

test('the OSC title picks a family and the switch picks its shape', async ({ page }) => {
  await gotoAndStart(page);
  const wave = () => page.evaluate(() => (window as any).__synth.bus.get('osc1.wave') as number);
  const title = page.getByTestId('dropdown-osc1.family');

  await expect(title).toContainText('BASIC');
  await title.getByRole('button').click();
  await page.getByRole('option', { name: 'NATURAL' }).or(page.getByRole('button', { name: 'NATURAL', exact: true })).first().click();
  await expect(title).toContainText('NATURAL');
  expect(await wave()).toBe(5);

  await page.getByTestId('seg-osc1.wave-7').click();
  expect(await wave()).toBe(7);
  await expect(page.getByTestId('seg-osc1.wave-2')).toBeHidden();
});

/** specs/features/wave-editor.md REQ-the-draw-button-opens-the-editor. */
test('a wave drawn in the editor is saved with the preset', async ({ page }) => {
  await gotoAndStart(page);
  const points = () => page.evaluate(() => Array.from({ length: 32 }, (_, i) => (window as any).__synth.bus.get(`osc1.draw.${i}`) as number));
  await page.evaluate(() => (window as any).__synth.bus.set('osc1.wave', 4));
  await page.getByTestId('seg-osc1.wave-4').click();

  const graph = page.getByTestId('wave-graph');
  const box = (await graph.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 4);
  await page.mouse.up();
  const drawn = await points();
  expect(drawn.slice(0, 16).every((p) => p > 0.9)).toBe(true);

  const back = await page.evaluate(async () => {
    const { bus } = (window as any).__synth;
    const { Presets } = await import('/src/state/preset.ts' as string);
    Presets.save('drawn', Presets.capture(bus));
    bus.set('osc1.draw.0', 0);
    Presets.apply(bus, Presets.load('drawn'));
    return bus.get('osc1.draw.0') as number;
  });
  expect(back).toBeCloseTo(drawn[0]!, 2);
});
