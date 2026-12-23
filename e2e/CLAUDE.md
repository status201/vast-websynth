# E2E (Playwright)

Loaded when working with files under `e2e/`. The conventions for *writing* a spec
are `specs/recipes/write-a-test.md`; the **selector catalogue** — every stable
`data-testid` and the rules for minting one — is `specs/features/testids.md`.
This file holds only what is specific to running them here.

E2E lives in `e2e/` (outside `src/`; `npm run typecheck` reads it through `tsconfig.tests.json`), config in
`playwright.config.ts`. It drives the **dev server** in headless Chromium.

**Import `test`/`expect` from `./fixtures`, not `@playwright/test`.** That `test`
fails any test that leaves an uncaught page error behind, or a crashed
AudioWorklet processor (its `processorerror` is rethrown as a page error, naming
the processor); an expected one is allowed per spec with
`test.use({ allowedPageErrors: [/…/] })`. The rule is the recipe's, and `tests/e2e-fixtures-import.test.ts` enforces it.

**CI runs the suite in two shards** (`--shard=N/2`), so a spec must not assume
another file ran before it in the same worker — which `fullyParallel` already
rules out locally.

**Getting past the start gate: always `await startAudio(page)`** (or
`gotoAndStart`, which calls it). Never click "Tap to start" directly. The modal
is shown only where the browser demands a gesture (`audio-lifecycle.md` REQ-the-gesture-is-required-only-when-required),
and the default project launches with `--autoplay-policy=no-user-gesture-required`
— so in this suite the context is created **running** and *there is no modal at
all*. `startAudio` takes whichever gate it is given and returns once the
`AudioContext` is running. `audio-autostart.spec.ts` is the one spec that asserts
which gate appears; it covers the blocked branch by **stubbing** what the app reads,
because headless Chromium starts the context running under every autoplay flag.

**Launch options are per file, never per describe.** Playwright refuses
`test.use({ launchOptions })` inside a `describe` (it would force a new worker), so
a spec that needs different browser flags is a file of its own with a top-level
`test.use`. The example is `page-scrollbar.spec.ts`, which turns real scrollbars
back on. Playwright hides them by default, so a layout that feeds back through the
scrollbar's width can't happen in any other spec.

## When the pinned browser will not download

`npm run e2e` drives Playwright's own pinned Chromium. Where that download is
blocked — a locked-down network, or an IPv6 route to `storage.googleapis.com`
that black-holes, which is what the installer's 30 s timeout usually means — use
the **installed** Chrome instead:

```
npm run e2e:chrome        # = playwright test --config=pw-chrome.config.ts
```

`pw-chrome.config.ts` is the repo config with `channel: 'chrome'` layered over
every project; nothing else changes. It is a **local escape hatch, not the
contract** — CI runs the pinned build, and a spec that passes only under one of
them is a spec that has found something. Two known differences to keep in mind:
real Chrome throttles background tabs where the headless shell does not (which
`motion.spec.ts` REQ-the-motion-frame-loop-is-visibility-independent is sensitive to), and it takes the launch flags from
`playwright.config.ts` unchanged.

There is no Firefox equivalent: Playwright needs its own *patched* Gecko build,
so a stock Firefox cannot stand in.

## Selecting

CSS Modules hash every class name, so select by `data-testid`, text or role.
**Prefer testids over labels**: capitalised button text collides with lowercase
siblings under Playwright's case-insensitive matching — the header `Play` vs the
Arpeggiator's `play`, the `Sampler` tab vs the Song panel's `sampler` lane.

Assert engine state through the dev-only bridge `window.__synth =
{ engine, bus, patterns, session, xy, patternUndo }` (gated on
`import.meta.env.DEV`, absent in production) — e.g.
`window.__synth.bus.get('filter.cutoff')`.

## Gotchas

- `prompt`/`confirm`: `page.once('dialog', …)`. Blob downloads:
  `page.waitForEvent('download')`.
- The mic spec needs the `--use-fake-device/ui-for-media-stream` Chromium flags
  (already in `playwright.config.ts`) plus
  `context.grantPermissions(['microphone'])`, so `getUserMedia` resolves with a
  synthetic stream — and a secure context, which `localhost` satisfies.
- Shared fixtures (WAV builders etc.) live in `e2e/helpers.ts`.
- **A worklet's module fetch cannot be routed.** Neither `page.route` nor
  `context.route` intercepts `audioWorklet.addModule`'s request in Chromium, so a
  missing worklet is simulated at `addModule` instead —
  `worklet-sound.spec.ts`'s `recordWorklets(page, fail)`.
- **A load over edited work asks first.** A demo, Load, Import, paste, link or
  MIDI file opened after the spec changed a knob or a step raises the in-app
  "Replace your unsaved changes?" dialog (`unsaved-changes.md`
  REQ-a-load-over-unsaved-work-asks-first), not a native `confirm`. Answer it with
  `loadAnyway(page)`, which also asserts it appeared. A load into an untouched
  session never asks.
- **Multi-touch is CDP `Input.dispatchTouchEvent`** under `test.use({ hasTouch: true })`
  — synthetic pointer events never reach Chromium's gesture detector, which is
  where a tap's click gets dropped (`multi-touch.spec.ts` is the model). Three
  traps:
  - A `touchStart` lists every point down; the new one is pressed.
  - A `touchEnd` naming one point lifts that point alone. A `touchMove` that
    drops a point lifts the *wrong* finger.
  - The first pixels of a touch drag are swallowed by Chromium's touch slop
    (roughly 10–15 px), so measure a drag's rate after that, not from its start.
- **Never spell a demo song's name.** `src/state/demos/` is a drop-in directory,
  so naming one couples the spec to data — and to the demo *row position* that
  decides whether its button is inline or hidden behind "All Demos". Pick by kind
  with `pickDemo(page, 'drop-in' | 'built-in' | 'zip')` + `clickDemo`, and read
  expected values from the shipped file via `dropInDeclaring` (all in
  `helpers.ts`). `tests/no-shipped-demo-names.test.ts` fails the build otherwise;
  the full rule is `specs/recipes/write-a-test.md`.

## Environment-bound specs

- `sync` covers presence + mode persistence only — headless Chromium has no MIDI
  ports. The timing math is unit-tested under `tests/audio/transport/sync/`.
- `export-project` is WAV-only: CI Chromium can't decode MP3.
