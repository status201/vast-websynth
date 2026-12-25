import type { Server } from 'node:http';
import { createServer } from 'node:net';
import { preview } from 'vite';
import { test, expect, type Page } from './fixtures';

/**
 * The app as shipped, run by `pw-build.config.ts` (`npm run e2e:build`) against
 * `vite preview`: the real Content Security Policy, bundled chunks, the service
 * worker. A smoke test, not a second suite — what the dev server can show belongs
 * in a `.spec.ts`.
 *
 * There is no `window.__synth` in a build, so these tests touch only what a player
 * can, plus a tap on whatever the app connects to the speakers.
 */

interface Probe { violations: string[]; peak(): number }

/** Before any app script: record policy violations, and tap the output. */
function installProbe(): void {
  const violations: string[] = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    violations.push(`${e.effectiveDirective}: ${e.blockedURI || e.sample}`);
  });
  let tap: AnalyserNode | null = null;
  // Typed loosely: `connect` is overloaded, and this forwards whatever it is given.
  type Connect = (this: AudioNode, ...args: unknown[]) => unknown;
  const proto = AudioNode.prototype as unknown as { connect: Connect };
  const connect = proto.connect;
  proto.connect = function (...args) {
    const target = args[0];
    if (target instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      if (tap?.context !== this.context) {
        tap = this.context.createAnalyser();
        tap.fftSize = 32768; // ~0.7 s, so a poll cannot fall between two notes
      }
      connect.call(this, tap);
    }
    return connect.apply(this, args);
  };
  const probe: Probe = {
    violations,
    peak: () => {
      if (!tap) return 0;
      const data = new Float32Array(tap.fftSize);
      tap.getFloatTimeDomainData(data);
      return data.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
    },
  };
  (window as unknown as { __probe: Probe }).__probe = probe;
  try {
    localStorage.setItem('websynth.onboarding.done', '1');
    localStorage.setItem('websynth.hint.emptyplay', '1');
  } catch { /* ignore */ }
}

const peak = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __probe: Probe }).__probe.peak());
const violations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __probe: Probe }).__probe.violations);

/** Past the start gate, where the browser shows one (`startAudio` needs the dev bridge). */
async function start(page: Page): Promise<void> {
  const tapToStart = page.getByRole('button', { name: 'Tap to start' });
  const play = page.getByTestId('transport-play');
  await expect(tapToStart.or(play).first()).toBeVisible();
  if (await tapToStart.isVisible()) await tapToStart.click();
  await expect(tapToStart).toBeHidden();
  await expect(play).toBeVisible();
}

/** Hold a computer key until the app is heard. */
async function hearANote(page: Page): Promise<void> {
  await page.keyboard.down('KeyZ');
  await expect.poll(() => peak(page), { message: 'a held key reaches the speakers' }).toBeGreaterThan(0.001);
  await page.keyboard.up('KeyZ');
}

test.beforeEach(async ({ page }) => { await page.addInitScript(installProbe); });

test('boots and sounds under the shipped policy, lazy chunks included', async ({ page }) => {
  await page.goto('/');
  await start(page);
  expect(await peak(page), 'silent before a note').toBeLessThan(0.001);
  await hearANote(page);

  // A dialog is a chunk of its own, with a stylesheet of its own.
  await page.getByTestId('about-button').click();
  const card = page.getByTestId('play-offline-button');
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  // The Motion tab, and a transport that runs.
  await page.getByTestId('tab-motion').click();
  await page.getByTestId('transport-play').click();
  await expect(page.getByTestId('transport-play')).toHaveClass(/\bon\b/);

  expect(await violations(page), 'Content Security Policy violations').toEqual([]);
});

// start-placeholder.md. Holding the boot chunk back stands in for a slow device.
test('says it is loading until the instrument is there', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/assets/boot-*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  const placeholder = page.locator('.boot-placeholder');
  await expect(placeholder).toContainText('VAST G1-J8');
  await expect(placeholder).toContainText('Loading…');
  await expect(placeholder).toHaveCSS('opacity', '1');
  release();
  await start(page);
  await expect(placeholder).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});

test('stops saying so when the start fails', async ({ page }) => {
  // Not a blocked route: Chromium's worklet fetches never reach Playwright.
  await page.addInitScript(() => {
    AudioWorklet.prototype.addModule = () => Promise.reject(new Error('no worklet today'));
  });
  const failure = page.waitForEvent('dialog');
  await page.goto('/', { waitUntil: 'commit' });
  await (await failure).dismiss();
  await expect(page.locator('.boot-status')).toHaveText('Could not start. Reload the page to try again.');
});

// pwa-install.md REQ-service-worker-is-registered: what a visit fetched is cached, so a
// second visit is enough to come back without a network. The outage is a server of the
// test's own that goes away: Playwright's `setOffline` leaves Firefox online, and this
// test then passed there with a worker that cached nothing. Something still answers the
// port, by hanging up: Firefox on Windows takes seconds to give up on a closed one, and
// the worker asks the network first for every worklet. (Not `localhost`, for the reason in
// pw-build.config.ts.)
test('starts and sounds with the server gone, after a second visit', async ({ page }) => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' });
  const url = server.resolvedUrls!.local[0]!;
  try {
    await page.goto(url);
    await start(page);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await page.reload(); // through the worker this time, so it caches what boot needs
    await start(page);
    // The idle warm is done once the dialog opened below is in the cache and nothing was
    // added since the last look. A count alone cut the server off halfway down the list.
    let before = -1;
    await expect.poll(async () => {
      const urls = await page.evaluate(async () => {
        const cache = await caches.open((await caches.keys()).find((k) => k.startsWith('websynth-'))!);
        return (await cache.keys()).map((r) => r.url).filter((u) => u.endsWith('.js'));
      });
      const settled = urls.length === before && urls.some((u) => u.includes('/preset-manager-modal-'));
      before = urls.length;
      return settled;
    }, { message: 'the deferred chunks are cached', intervals: [500] }).toBe(true);
  } finally {
    (server.httpServer as Server).closeAllConnections();
    await server.close();
  }
  const outage = createServer((socket) => socket.destroy());
  await new Promise<void>((up) => { outage.listen(Number(new URL(url).port), '127.0.0.1', up); });
  try {
    await page.reload();
    await start(page);
    await hearANote(page);
    // Neither was used while online: the transport, whose timer is a script of its
    // own, and a dialog (pwa-install.md REQ-deferred-chunks-are-warmed-on-idle).
    await page.getByTestId('tab-seq').click(); // the start tab has no step grid
    await page.getByTestId('transport-play').click();
    const at = (): Promise<string | null> =>
      page.evaluate(() => document.querySelector<HTMLElement>('[data-testid^="ruler-seq-"].playing')?.dataset.testid ?? null);
    await expect.poll(at, { message: 'the playhead shows' }).not.toBeNull();
    const first = await at();
    await expect.poll(at, { message: 'the playhead moves' }).not.toBe(first);
    await page.getByTestId('transport-play').click();
    await page.getByTestId('preset-save').click();
    await expect(page.getByTestId('preset-manager')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  } finally {
    outage.close();
  }
});
