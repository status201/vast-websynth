// What the scripts that drive the app share (`audio-bench.mjs`, `perf-bench.mjs`,
// `readme-screenshots.mjs`): a dev server of their own and an app booted past
// onboarding and the start gate.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`server did not come up at ${url}`);
}

/**
 * Spawn vite on `port` and resolve with its URL once it answers. Returns
 * `{ url, stop }`; `stop` is also wired to process exit and the usual signals,
 * so the server dies with the script however it leaves.
 *
 * Vite's own binary under the running Node: no `npx`, no shell. On Windows
 * `kill()` reaches only the cmd wrapper, so anything spawned through one survives
 * as an orphan holding the port and rolldown's native binding, and the next
 * `npm ci` fails with EPERM on a file nobody can see is in use. The host is
 * pinned because `localhost` can resolve to the address family vite is not
 * listening on.
 */
export async function startDevServer({ root, port, tag }) {
  const viteBin = `${root}node_modules/vite/bin/vite.js`;
  if (!existsSync(viteBin)) {
    console.error(`${tag}: ${viteBin} is missing — run \`npm install\` first.`);
    process.exit(1);
  }
  const url = `http://127.0.0.1:${port}/`;
  let server = spawn(process.execPath, [viteBin, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: root,
    stdio: 'ignore',
  });
  // Kill once, from wherever we leave: the caller's `finally`, Ctrl-C, or a crash.
  const stop = () => {
    const s = server;
    server = null;
    if (s) s.kill();
  };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stop(); process.exit(130); });
  console.log(`${tag}: starting vite on ${url}`);
  await waitForServer(url);
  return { url, stop };
}

/**
 * Open the app at `url` with the e2e helpers' boot flags (no onboarding, a pinned
 * performance tier so a run is reproducible across machines) and wait until the
 * AudioContext runs.
 *
 * Gets past whichever start gate this browser gets (audio-lifecycle.md
 * REQ-the-gesture-is-required-only-when-required): the modal exists only to buy a
 * user gesture, and Playwright launches both engines with autoplay permitted, so
 * usually there is none. Waiting for the button alone times out on that path;
 * wait for either outcome, as `e2e/helpers.ts` startAudio does.
 */
export async function bootApp(page, url, { tier = 'medium', storage = {} } = {}) {
  await page.addInitScript(({ t, extra }) => {
    try {
      localStorage.setItem('websynth.onboarding.done', '1');
      localStorage.setItem('websynth.perf', t);
      localStorage.setItem('websynth.hint.emptyplay', '1');
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
    } catch { /* ignore */ }
  }, { t: tier, extra: storage });
  await page.goto(url);
  await page.waitForFunction(() =>
    Boolean(document.querySelector('.start-btn'))
    || window.__synth?.engine.ctx.state === 'running');
  const start = page.getByRole('button', { name: 'Tap to start' });
  if (await start.count() > 0) {
    await start.click();
    await start.waitFor({ state: 'hidden' });
  }
  await page.waitForFunction(() => window.__synth?.engine.ctx.state === 'running');
}

/**
 * Wait for a project's clips to finish landing in their slots.
 *
 * `applyProjectBundle` applies the song first and then decodes the clips
 * **sequentially** (8 x multi-MB WAVs, project-export.md REQ-clip-codec-is-memory-aware), so the song is
 * live well before the sampler is. A fixed timeout either races the decodes or
 * pads every take; polling the slots settles as soon as they do and gives the
 * caller the count to report.
 */
export async function waitForClips(page, deadlineMs = 30_000) {
  const filled = () => page.evaluate(
    () => window.__synth.engine.sampler.buffers.filter(Boolean).length,
  );
  const until = Date.now() + deadlineMs;
  let last = await filled();
  let stableSince = Date.now();
  while (Date.now() < until) {
    await page.waitForTimeout(250);
    const now = await filled();
    if (now !== last) { last = now; stableSince = Date.now(); continue; }
    // Settled: the count stopped moving. 1 s of quiet is many decodes' worth of
    // margin, and a song with no clips at all falls straight through it.
    if (Date.now() - stableSince > 1000) break;
  }
  return last;
}

/**
 * Load a demo song by its display name through the Song panel's own button,
 * and resolve with the number of sampler clips it brought (0 for a JSON demo).
 */
export async function loadDemo(page, name) {
  // The demo buttons live on the Song tab, and only the first few are inline —
  // the rest sit behind "All Demos" (song-mode.md REQ-the-demo-row-overflows-into-a-menu).
  await page.getByTestId('tab-song').click();
  const btn = page.getByTestId(`song-demo-${name}`);
  if (await btn.count() === 0) {
    throw new Error(`no demo named "${name}" (check the Song panel's Demos row)`);
  }
  if (!(await btn.isVisible())) await page.getByTestId('song-demo-more').click();
  await btn.click();
  // A demo is fetched on demand, so wait for it to have APPLIED: the loaded
  // demo's ⓘ moves beside it, labelled with its name, only after the song is
  // in (demo-library.md REQ-the-loaded-demo-carries-an-info-button). This was a flat 800 ms, and a slow
  // fetch (Firefox, often) then exported the default session's 4-bar fallback —
  // with any param writes made after it wiped by the late load.
  await page.locator(`[data-testid="demo-loaded-info"][aria-label="About ${name}"]`)
    .waitFor({ state: 'attached', timeout: 30_000 });
  // A ZIP demo (project-export.md) carries sampler clips and decodes them
  // sequentially after the song applies — so the wait above is not enough for
  // one. Settling on the slots costs a JSON demo nothing: the count never moves.
  return waitForClips(page, 20_000);
}

/**
 * Apply a factory preset the way the header selector does (`Presets.apply`:
 * every sound param to its default, then the preset). The dev server serves the
 * app's own module at its source URL, so this is the app's instance, not a copy.
 * Resolves with the bank's names, so a caller can list them without a second import.
 */
export async function applyPreset(page, name) {
  return page.evaluate(async (n) => {
    const { Presets } = await import('/src/state/preset.ts');
    const bank = await Presets.ready();
    if (n !== null) {
      if (!bank[n]) throw new Error(`no factory preset named "${n}"`);
      Presets.apply(window.__synth.bus, bank[n]);
    }
    return Object.keys(bank);
  }, name);
}
