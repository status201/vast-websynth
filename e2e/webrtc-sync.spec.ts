import { test, expect, type Page } from '@playwright/test';
import { gotoAndStart } from './helpers';

/**
 * WebRTC WiFi sync — real two-page loopback (webrtc-sync.md). Two pages in one
 * headless-Chromium context establish a DataChannel with empty iceServers
 * (host candidates, mDNS obfuscation disabled in playwright.config.ts). One is
 * Master, the other Slave; transport start/stop + tempo cross the link.
 *
 * Blobs are exchanged through the dev-only `window.__synth.engine.rtcSync`
 * bridge — the modal's copy-paste/QR is what a human does; the wire is the same.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const rtc = (p: Page, method: string, arg?: unknown) =>
  p.evaluate(([m, a]) => (window as any).__synth.engine.rtcSync[m as string](a), [method, arg] as const);
const clockPlaying = (p: Page) => p.evaluate(() => (window as any).__synth.engine.clock.playing as boolean);
const followedBpm = (p: Page) => p.evaluate(() => ((window as any).__synth.engine.sync.status.followedBpm ?? 0) as number);

/** Two pages, A master and B slave, paired over the real DataChannel. */
async function pairMasterSlave(page: Page, pageB: Page): Promise<void> {
  await gotoAndStart(page);
  await gotoAndStart(pageB);

  // Roles via the Song-tab UI: A master, B slave.
  for (const p of [page, pageB]) await p.getByRole('button', { name: 'Song', exact: true }).click();
  await page.getByTestId('sync-mode-master').click();
  await pageB.getByTestId('sync-mode-slave').click();

  // Serverless handshake: A offer → B answer → A completes.
  const offer = (await rtc(page, 'createLink')) as string;
  const answer = (await rtc(pageB, 'acceptOffer', offer)) as string;
  await rtc(page, 'acceptAnswer', answer);

  // Both status lines report the link.
  await expect(page.getByTestId('sync-status')).toHaveText(/WiFi: linked/);
  await expect(pageB.getByTestId('sync-status')).toHaveText(/WiFi: linked/);
}

test('two pages pair over WiFi and follow the master transport', async ({ page, context }) => {
  const pageB = await context.newPage();
  await pairMasterSlave(page, pageB);

  // Play on A starts B.
  await page.getByTestId('transport-play').click();
  await expect.poll(() => clockPlaying(pageB)).toBe(true);

  // A tempo change on A is followed by B (pulse estimate + explicit tempo).
  await page.evaluate(() => (window as any).__synth.bus.set('transport.bpm', 140));
  await expect.poll(() => followedBpm(pageB), { timeout: 10_000 }).toBeGreaterThan(139);

  // Stop on A stops B.
  await page.getByTestId('transport-play').click();
  await expect.poll(() => clockPlaying(pageB)).toBe(false);
});

// sync-note-forwarding.md: with Send notes on, A's live key plays on B under the
// `peer` source, and turning the switch off mid-hold lets go of it on B.
test('a master with Send notes on plays its keys on the slave', async ({ page, context }) => {
  const pageB = await context.newPage();
  await pairMasterSlave(page, pageB);
  await pageB.evaluate(() => {
    const w = window as any;
    w.__heard = [] as string[];
    w.__synth.bus.onNote((on: boolean, note: number, _v: number, source: string) =>
      w.__heard.push(`${on ? 'on' : 'off'}:${note}:${source}`));
  });
  const heard = () => pageB.evaluate(() => (window as any).__heard as string[]);
  const keyOnA = (on: boolean) => page.evaluate((o) => {
    const bus = (window as any).__synth.bus;
    if (o) bus.noteOn(60, 0.8, 'keys'); else bus.noteOff(60, 'keys');
  }, on);

  // Off by default: nothing crosses.
  await keyOnA(true);
  await keyOnA(false);
  await page.getByTestId('sync-send-notes').click();
  await expect(page.getByTestId('sync-send-notes')).toHaveAttribute('aria-pressed', 'true');
  await keyOnA(true);
  await expect.poll(heard).toEqual(['on:60:peer']);

  // Switching off mid-hold releases it on B (REQ-no-note-is-left-hanging).
  await page.getByTestId('sync-send-notes').click();
  await expect.poll(heard).toEqual(['on:60:peer', 'off:60:peer']);
  await keyOnA(false);

  // The switch is remembered across a reload.
  await page.getByTestId('sync-send-notes').click();
  await page.reload();
  await page.getByRole('button', { name: 'Song', exact: true }).click();
  await expect(page.getByTestId('sync-send-notes')).toHaveAttribute('aria-pressed', 'true');
});
