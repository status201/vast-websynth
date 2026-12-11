// Loudness survey: render every demo, every factory preset and a reference hit
// per bus through the REAL graph, and measure each take the way a streaming
// service does (BS.1770 / EBU R128: integrated LUFS, true peak).
//
// This answers "how loud is the instrument, and how loud *should* it be" with
// numbers instead of impressions: where the median demo sits against the
// streaming reference (-14 LUFS), how much true-peak headroom the loudest one
// has, and whether the synth is quiet *relative to* the drums and the sampler
// (a balance problem) or everything is quiet together (a calibration problem).
//
//   npm run survey:loudness
//   npm run survey:loudness -- --browser firefox
//   npm run survey:loudness -- --only presets --presets bass,pad
//   npm run survey:loudness -- --only demos --demos "Night Rider,Neon" --stems
//
// Options
//   --browser <engine>  chromium | firefox                         [default chromium]
//   --only <groups>     comma list of demos, presets, buses        [default all three]
//   --demos <names>     only these demos (display names, comma list)
//   --presets <names>   only these factory presets (comma list)
//   --stems             also render each demo's synth and drum stems (x3 the time)
//   --stems-only        the two stems without the mix (a mix take you already have)
//   --limiter           leave the master limiter ON. Off by default: the survey
//                       measures what reaches the limiter, so a planned output
//                       gain can be sized against the peaks it would have to catch.
//   --fresh             re-render takes that are already on disk (default: reuse,
//                       so an interrupted run picks up where it stopped)
//   --url <url>         drive an already-running dev server
//   --set <id=v,...>    set these params after each item loads (a candidate
//                       retune: a preset's level, Dirt's mix), e.g.
//                       --presets bass --set fx.dist.mix=0.2,mixer.level=-3
//   --tag <name>        keep this run apart: takes in bench/loudness/<engine>-<name>/,
//                       the report in bench/loudness-<engine>-<name>.md/.json
//
// Takes land in bench/loudness/<engine>/, the report in
// bench/loudness-<engine>.md and .json. Demo takes are real time — the whole
// library is the best part of an hour per engine.

import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';
import { startDevServer, bootApp, loadDemo, applyPreset } from './lib/bench-app.mjs';
import { flag } from './lib/cli.mjs';
import { decodeWav, loudness } from './audio-metrics.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const PORT = 5198; // off the dev server's and audio-bench's ports
const argv = process.argv.slice(2);
const list = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : null);

const opts = {
  browser: flag('browser', 'chromium'),
  only: new Set(list(flag('only', 'demos,presets,buses'))),
  demos: list(flag('demos')),
  presets: list(flag('presets')),
  stems: argv.includes('--stems') || argv.includes('--stems-only'),
  stemsOnly: argv.includes('--stems-only'),
  limiter: argv.includes('--limiter'),
  fresh: argv.includes('--fresh'),
  tag: flag('tag'),
  set: (list(flag('set')) ?? []).map((kv) => {
    const [k, v] = kv.split('=');
    const n = Number(v);
    if (!k || v === undefined || !Number.isFinite(n)) throw new Error(`--set: "${kv}" is not id=number`);
    return [k, n];
  }),
  url: flag('url'),
};

const ENGINES = { chromium, firefox };
if (!ENGINES[opts.browser]) {
  console.error(`loudness-survey: --browser must be one of ${Object.keys(ENGINES).join(' | ')}`);
  process.exit(1);
}

/** Streaming services' reference (Spotify normal, YouTube, Tidal, Amazon). */
const TARGET_LUFS = -14;
/** The true-peak ceiling they ask a master to stay under. */
const TARGET_TP = -1;

// Held-note takes: one note mid-keyboard and a four-note voicing around it.
const NOTE = [48]; // C3
const CHORD = [48, 55, 60, 64]; // C3 G3 C4 E4
const HOLD_S = 4;
const VELOCITY = 0.9;

const takeDir = `${root}bench/loudness/${opts.browser}${opts.tag ? `-${opts.tag}` : ''}`;
mkdirSync(takeDir, { recursive: true });

const index = JSON.parse(readFileSync(`${root}src/state/demos-index.json`, 'utf8'));
const allDemos = Object.values(index).map((d) => ({
  name: d.name,
  // A 4/4 bar; the download wait is the song plus a generous margin.
  seconds: (d.bars * 4 * 60) / d.bpm,
  uses: d.uses ?? [],
}));

// ------------------------------------------------------------------- takes

/** Save the recorder's download for whatever `start` sets off. */
async function capture(page, path, timeoutMs, start) {
  const download = page.waitForEvent('download', { timeout: timeoutMs });
  download.catch(() => {}); // a failure in `start` must not surface as this
  await start();
  await (await download).saveAs(path);
}

async function held(page, notes, path) {
  await capture(page, path, 60_000, async () => {
    await page.evaluate((a) => {
      window.__synth.engine.recorder.startManual();
      for (const n of a.notes) window.__synth.bus.noteOn(n, a.velocity);
    }, { notes, velocity: VELOCITY });
    await page.waitForTimeout((HOLD_S - 1) * 1000);
    await page.evaluate((a) => { for (const n of a.notes) window.__synth.bus.noteOff(n); }, { notes });
    await page.waitForTimeout(1000);
    await page.evaluate(async () => {
      const rec = window.__synth.engine.recorder;
      await rec.stopManual();
      return rec.saveTake('wav');
    });
  });
}

async function song(page, path, seconds) {
  await capture(page, path, (seconds + 60) * 1000, () =>
    page.evaluate(() => window.__synth.engine.recorder.exportSong('wav', { runs: 1, tailBar: true })));
}

/** Hits by hand with the transport stopped: `fire(i)` triggers one, `gap` s apart. */
async function hits(page, path, count, gap, fire) {
  await capture(page, path, 60_000, async () => {
    await page.evaluate(() => window.__synth.engine.recorder.startManual());
    for (let i = 0; i < count; i++) {
      await page.evaluate(fire, i);
      await page.waitForTimeout(gap * 1000);
    }
    await page.waitForTimeout(1000);
    await page.evaluate(async () => {
      const rec = window.__synth.engine.recorder;
      await rec.stopManual();
      return rec.saveTake('wav');
    });
  });
}

// -------------------------------------------------------------------- items

/** Every take the survey makes: `{ group, id, label, run(page, path) }`. */
const items = [];

if (opts.only.has('demos')) {
  const wanted = opts.demos ? allDemos.filter((d) => opts.demos.includes(d.name)) : allDemos;
  for (const n of opts.demos ?? []) {
    if (!allDemos.some((d) => d.name === n)) console.warn(`loudness-survey: no demo named "${n}" — skipped`);
  }
  for (const d of wanted) {
    const stems = opts.stems
      ? [
        ...(opts.stemsOnly ? [] : [['mix', []]]),
        ['synth', ['drum.mute', 'sampler.mute']],
        ['drums', ['seq.mute', 'sampler.mute']],
      ]
      : [['mix', []]];
    for (const [stem, mutes] of stems) {
      items.push({
        group: stem === 'mix' ? 'demo' : `demo-${stem}`,
        id: `${stem}-${d.name}`,
        label: d.name,
        meta: { uses: d.uses.join('+') },
        async load(page) {
          await loadDemo(page, d.name);
          for (const id of mutes) await page.evaluate((p) => window.__synth.bus.set(p, 1), id);
        },
        record: (page, path) => song(page, path, d.seconds),
      });
    }
  }
}

if (opts.only.has('presets')) {
  // Expanded once a page is up: the bank's names come from the app itself, so
  // the survey never drifts from it.
  for (const [shape, notes] of [['note', NOTE], ['chord', CHORD]]) {
    items.push({ group: `preset-${shape}`, expand: opts.presets, notes });
  }
}

if (opts.only.has('buses')) {
  items.push({
    group: 'bus', id: 'drums-kit', label: 'drums: tracks 0-7 by hand, vel 0.9',
    load: (page) => page.evaluate(() => window.__synth.bus.set('drum.on', 1)),
    async record(page, path) {
      await hits(page, path, 8, 0.6, (i) => window.__synth.engine.drums.triggerTrack(i, 0.9));
    },
  });
  items.push({
    group: 'bus', id: 'sampler-sine', label: 'sampler: 440 Hz sine at 0 dBFS peak, vel 1',
    load: (page) => page.evaluate(() => {
        const { engine, bus } = window.__synth;
        const sr = engine.ctx.sampleRate;
        const buf = engine.ctx.createBuffer(1, sr, sr);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < ch.length; i++) ch[i] = Math.sin((2 * Math.PI * 440 * i) / sr);
        engine.sampler.setBuffer(0, buf);
        bus.set('sampler.on', 1);
      }),
    record: (page, path) => hits(page, path, 3, 1.5, () => window.__synth.engine.sampler.triggerSlot(0, 1)),
  });
}

// ---------------------------------------------------------------------- run

let url = opts.url;
let stopServer = () => {};
if (!url) ({ url, stop: stopServer } = await startDevServer({ root, port: PORT, tag: 'loudness-survey' }));

const browser = await ENGINES[opts.browser].launch({ headless: true });
const results = [];

/**
 * One take in a fresh context, so no session, sampler slot or mute leaks between
 * items: boot, `load`, then the limiter switch — after the load, since a demo's
 * song carries its own value — then `record`. A take already on disk is reused.
 */
async function take(item) {
  const path = `${takeDir}/${`${item.group}-${item.id}`.replace(/[^\w.-]+/g, '_')}.wav`;
  const sidecar = path.replace(/\.wav$/, '.json');
  let volume = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, 'utf8')).volume : null;
  if (opts.fresh || !existsSync(path)) {
    const context = await browser.newContext({ acceptDownloads: true });
    try {
      const page = await context.newPage();
      await bootApp(page, url);
      await item.load?.(page);
      if (opts.set.length) await page.evaluate((pairs) => {
        for (const [id, v] of pairs) window.__synth.bus.set(id, v);
      }, opts.set);
      volume = await page.evaluate((on) => {
        window.__synth.bus.set('fx.master.limit.on', on);
        return window.__synth.bus.get('master.volume');
      }, opts.limiter ? 1 : 0);
      await item.record(page, path);
      writeFileSync(sidecar, JSON.stringify({ volume }));
    } finally {
      await context.close();
    }
  }
  return { path, volume, wav: decodeWav(readFileSync(path)) };
}

/** The factory bank's names, asked of the app. */
async function bankNames() {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await bootApp(page, url);
    return await applyPreset(page, null);
  } finally {
    await context.close();
  }
}

const expanded = [];
let bank = null;
for (const item of items) {
  if (!item.expand && item.notes === undefined) { expanded.push(item); continue; }
  const names = item.expand ?? (bank ??= await bankNames());
  for (const name of names) {
    expanded.push({
      group: item.group,
      id: name,
      label: name,
      load: (page) => applyPreset(page, name),
      record: (page, path) => held(page, item.notes, path),
    });
  }
}

let failures = 0;
try {
  for (const [i, item] of expanded.entries()) {
    const tag = `[${i + 1}/${expanded.length}] ${item.group} ${item.label}`;
    try {
      const { path, wav, volume } = await take(item);
      const l = loudness(wav);
      results.push({ group: item.group, id: item.id, label: item.label, volume, ...item.meta, ...l, path });
      console.log(`${tag}: ${l.integrated.toFixed(1)} LUFS-I  ${l.truePeak.toFixed(1)} dBTP`);
    } catch (e) {
      failures++;
      console.error(`${tag}: FAILED — ${e.message.split('\n')[0]}`);
    }
  }
} finally {
  await browser.close();
  stopServer();
}

// ------------------------------------------------------------------- report

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '-inf');

const groups = [...new Set(results.map((r) => r.group))];
const lines = [];
lines.push(`# Loudness survey — ${opts.browser}, limiter ${opts.limiter ? 'ON' : 'OFF'}`, '');
lines.push(`Reference: ${TARGET_LUFS} LUFS integrated, ${TARGET_TP} dBTP. Takes: \`${takeDir.slice(root.length)}/\`.${opts.set.length ? ` Overrides: ${opts.set.map(([k, v]) => `${k}=${v}`).join(', ')}.` : ''}`, '');
lines.push('| group | n | median LUFS-I | min | max | median S-max | max dBTP | median PLR | to reach ' + TARGET_LUFS + ' |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const g of groups) {
  const rs = results.filter((r) => r.group === g && Number.isFinite(r.integrated));
  if (!rs.length) continue;
  const li = rs.map((r) => r.integrated);
  const med = median(li);
  lines.push(`| ${g} | ${rs.length} | ${f1(med)} | ${f1(Math.min(...li))} | ${f1(Math.max(...li))}` +
    ` | ${f1(median(rs.map((r) => r.shortTermMax)))} | ${f1(Math.max(...rs.map((r) => r.truePeak)))}` +
    ` | ${f1(median(rs.map((r) => r.plr)))} | +${f1(TARGET_LUFS - med)} dB |`);
}

const demos = results.filter((r) => r.group === 'demo' && Number.isFinite(r.integrated));
if (demos.length) {
  const trim = TARGET_LUFS - median(demos.map((r) => r.integrated));
  const over = (ceil) => demos.filter((r) => r.truePeak + trim > ceil);
  lines.push('', `## A trim of +${f1(trim)} dB (median demo to ${TARGET_LUFS} LUFS)`, '');
  lines.push(`- demos over ${TARGET_TP} dBTP after it: ${over(TARGET_TP).length} of ${demos.length}`);
  lines.push(`- demos over 0 dBTP after it (the limiter must act, or with it off, clipping): ${over(0).length}`);
  const worst = Math.max(...demos.map((r) => r.truePeak)) + trim;
  lines.push(`- loudest true peak after it: ${f1(worst)} dBTP → the limiter would take up to ~${f1(Math.max(0, worst))} dB off that peak`);
  lines.push(`- the largest trim that keeps every demo ≤ ${TARGET_TP} dBTP with no limiting: +${f1(TARGET_TP - Math.max(...demos.map((r) => r.truePeak)))} dB`);
}

for (const g of groups) {
  lines.push('', `## ${g}`, '');
  lines.push('| item | LUFS-I | M max | S max | dBTP | PLR | vol |' + (g.startsWith('demo') ? ' uses |' : ''));
  lines.push('|---|---|---|---|---|---|---|' + (g.startsWith('demo') ? '---|' : ''));
  for (const r of results.filter((x) => x.group === g).sort((a, b) => a.integrated - b.integrated)) {
    lines.push(`| ${r.label} | ${f1(r.integrated)} | ${f1(r.momentaryMax)} | ${f1(r.shortTermMax)} | ${f1(r.truePeak)}` +
      ` | ${f1(r.plr)} | ${r.volume ?? ''} |` + (g.startsWith('demo') ? ` ${r.uses ?? ''} |` : ''));
  }
}

const base = `${root}bench/loudness-${opts.browser}${opts.limiter ? '-limited' : ''}${opts.tag ? `-${opts.tag}` : ''}`;
writeFileSync(`${base}.md`, lines.join('\n') + '\n');
writeFileSync(`${base}.json`, JSON.stringify(results, (k, v) => (v === -Infinity ? null : v), 2));
console.log(`\n${lines.slice(0, 4 + groups.length + 8).join('\n')}`);
console.log(`\nloudness-survey: wrote ${base}.md / .json${failures ? ` — ${failures} take(s) FAILED` : ''}`);
if (failures) process.exitCode = 1;
