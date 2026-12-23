# Recipe — write a test

```yaml
id: write-a-test
status: implemented
version: 5
owner: core
related:
  - architecture
  - song-mode          # the demo library a test must not name
source:
  - tests/audio/mock-audio-context.ts
  - tests/storage-mock.ts
  - tests/fixtures/song-fixture.ts        # the test-owned song, in place of a demo
  - tests/state/demo-files.ts             # the drop-in glob + dropInDeclaring
  - tests/no-shipped-demo-names.test.ts   # enforces the rule below
  - e2e/fixtures.ts                       # the suite's test: fails on an uncaught page error or a crashed worklet
  - tests/e2e-fixtures-import.test.ts     # enforces importing it
  - e2e/helpers.ts
  - playwright.config.ts
  - e2e/shipped.build.ts                  # the build suite, run by pw-build.config.ts
  - pw-build.config.ts
  - tsconfig.tests.json
  - vite.config.ts                        # test.projects: which files get a DOM
```

How to add a unit (Vitest) or E2E (Playwright) test, following the repo's
conventions. There is no linter — tests + `typecheck` are the safety net.

## Background / Why

Tests live **outside `src/`** (under `tests/` and `e2e/`) so the build
never sees them. `npm run typecheck` does check them, through `tsconfig.tests.json`:
the same strict options as `src/`, plus Node's types, which `src/` must not see.
A stub that leaves out part of the real type says so with a cast, and a fixture
fills in every field, so it fails here when the type grows. Pure logic is tested directly; audio
graph code is tested against mocks so no real audio runs.

## Unit test (Vitest) — `tests/<mirror of src path>.test.ts`

- **Pure logic** (params, patterns, song, step-hits, encode, buffer-dsp): import and
  assert directly.
- **Transport / audio modules** whose constructor builds a graph: pass the mock
  `AudioContext` from `tests/audio/mock-audio-context.ts` (chainable node stubs with
  `vi.fn()` `AudioParam`s — the wiring builds, no audio runs). Use
  `tests/audio/transport/test-clock.ts` to drive ticks deterministically.
- **`localStorage`-backed** suites: install the in-memory `Storage` from
  `tests/storage-mock.ts` (jsdom's isn't reliably wired under Vitest).
- **Worklet DSP**: stub the worklet globals and import `public/worklets/<x>.js`
  directly (see `tests/audio/compressor-worklet.test.ts`).
- **DOM components**: build the component in jsdom and assert DOM + `bus`
  interactions (mirror `tests/ui/switch.test.ts`). `tests/jsdom-setup.ts` removes
  jsdom's pointer capture and `matchMedia` before every file, since neither answers
  usefully for a dispatched event or an unnamed device; a test about either one
  supplies its own stand-in.

### A DOM is opt-in

Building a jsdom environment costs ~0.9 s per file, so a file only gets one if it
needs one (`vite.config.ts` `test.projects`):

| Where the test lives | Environment |
| --- | --- |
| `tests/ui/**` | **jsdom**, automatically — every file there is a component test |
| anywhere else | **node**, unless it opts in |

To opt in, put the directive on **line 1**:

```ts
// @vitest-environment jsdom
```

Some files under `tests/audio` and `tests/state` do — for `window` listeners, an
`Audio` element, `navigator`, or `localStorage` reached through an import rather
than written in the test itself. **You do not have to work out which you are**: a
test that needs a DOM and lacks the directive fails immediately on
`document is not defined`, which is the whole reason `node` is the default rather
than `jsdom`. Add the line and move on.

Measured on 2026-09-09: the 89 DOM-free files took 81.5 s under jsdom and 19.9 s
under node, unchanged; the full suite went 163.8 s -> 109.5 s. Vitest's own hint
suggests `pool: 'vmThreads'` or `isolate: false` instead — **both break this
suite**, and `isolate: false` breaks it for a reason worth knowing: sharing one
environment across files turns every process-wide cache into a cross-file leak,
and this repo has three by design (the reverb IR bank
[effects](../features/effects.md) REQ-the-reverb-ir-bank-is-lazy-and-shared, the drive-curve cache, the PWM wave
tables). `fx-cost.test.ts` catches it, because it asserts the IR bank is built
cold.

Run: `npm test` (or `npm run test:watch`).

## E2E test (Playwright, Chromium) — `e2e/<name>.spec.ts`

- Import `test` and `expect` from **`./fixtures`**, never from `@playwright/test`
  (types may still come from there). The fixture's `test` fails any test that
  leaves an uncaught exception or unhandled rejection in a page it opened, or an
  AudioWorklet processor that crashed (its `processorerror` is rethrown in the
  page, naming the processor: a crashed node goes silent for good and no page
  error would say so). A spec that provokes one on purpose names it narrowly with
  `test.use({ allowedPageErrors: [/…/] })`.
- Select by **`data-testid`** / text / role — CSS-Module class names are hashed.
  Prefer testids over capitalised button text (case-insensitive collisions).
- Get past the start gate with **`startAudio(page)`** (or `gotoAndStart`), never
  by clicking "Tap to start" yourself: the modal is shown only where the browser
  demands a gesture, and this suite runs with autoplay permitted, so usually there
  is no modal at all ([audio-lifecycle](../features/audio-lifecycle.md) REQ-the-gesture-is-required-only-when-required).
  Playwright clicks are trusted gestures, so the modal path really does unlock.
- Assert engine state through the DEV bridge `window.__synth` (e.g.
  `window.__synth.bus.get('filter.cutoff')`).
- `prompt`/`confirm`: `page.once('dialog', …)`. Downloads:
  `page.waitForEvent('download')`.
- Shared helpers (WAV fixtures etc.) live in `e2e/helpers.ts`; config +
  fake-media-device flags are in `playwright.config.ts`.

Run: `npm run e2e` (or `npm run e2e:ui`).

### The build suite — `e2e/<name>.build.ts`

`npm run build`, then `npm run e2e:build`: a handful of tests of the app as shipped,
in Chromium **and Firefox**, which CI's `build` job runs. Only what the dev server
cannot show belongs there: the real Content Security Policy, the bundled chunks, the
service worker.

- It tests the `dist/` that is there and never builds one.
- A build has no `window.__synth`, so a test touches what a player can and listens to
  a tap on the output (`installProbe`).
- For an outage, take the server away. Playwright's `setOffline` leaves Firefox
  online, and the test then passes whatever the worker does.
- Firefox needs a sound device, or its `AudioContext` never starts and every peak
  reads 0. CI's runner has none, so the job gives it a virtual one.
- Prove a new one can fail: break `dist/` by hand, run it, and build again.

## Never name a shipped demo song

`src/state/demos/` is a **drop-in directory**: adding, editing, renaming or
removing a song there is a data change that
[add-a-demo-song](add-a-demo-song.md) promises needs no code change. A test that
spells a demo's name, or pins one's BPM or step notes, silently revokes that
promise — and it broke for real: adding one demo pushed another past
`DEMO_ROW_LIMIT` into the collapsed overflow, and every spec that clicked that
one by name started timing out.

So a test may never name a shipped demo. `tests/no-shipped-demo-names.test.ts`
enforces it, scanning `tests/**` and `e2e/**` for the `song-demo-<name>` testid
and for exact quoted tokens (comments included — a comment quoting a demo name
goes stale too).

- **Pick by *kind*, not by name.** Kind is what a spec actually cares about: a
  drop-in exercises the fetch path, a built-in is synchronous, a zip is the
  project-bundle path. In E2E, `e2e/helpers.ts` gives
  `pickDemo(page, 'drop-in' | 'built-in' | 'zip')`, `clickDemo(page, name)`
  (which reveals the overflow if the button is hidden), `demoLibrary`,
  `renderedDemoNames` and `visibleDemoNames`.
- **Read expected values from the shipped file**, so editing a demo moves the
  assertion with it: `dropInDeclaring([...keys])` returns the first drop-in that
  states those params, throwing rather than skipping if none does. There is a
  unit-side twin in `tests/state/demo-files.ts`.
- **Assert over the whole library, not one song.** `it.each` over
  `DROP_IN_DEMOS` / `DEMO_SONGS` (see `tests/state/song-validate.test.ts`) means
  a new demo gains coverage for free instead of needing a test edit.
- **A test that needs to assert on a song's contents uses the test-owned
  fixture**, `tests/fixtures/song-fixture.ts` — not a demo.
- **Test-owned song and slot names use the reserved `test-` prefix.** No shipped
  demo may claim it (also enforced), so *adding* a demo can never collide with a
  name a test invented.

Derived discriminators beat literals in general: where a test needs "the other
tempo", `otherBpm(theDemos)` picks a valid one that differs, instead of hoping
96 is never a demo's BPM.

## Gotchas

- Keep tests **outside `src/`** — a test under `src/` would be built with the app.
- Don't reach for a real `AudioContext` in unit tests; use the mock.
- `window.__synth` exists only in DEV builds — fine for E2E against the dev server.
- **The mock proves wiring, not sound.** No suite here can tell you whether a
  change is *musical* — that is [ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md)'s
  first priority and nothing automated covers it. A DSP or routing change is not
  verified until it has been heard: render a take through the real graph with
  `npm run bench:audio` and listen to it
  ([verify-audio-by-ear](verify-audio-by-ear.md)). Tests are the regression
  guard; the acceptance test is a person.

## Scenarios (BDD)

```gherkin
Scenario: A new unit test pins behaviour without real audio
  Given a transport module under test
  When it is constructed with the mock AudioContext and driven by the test clock
  Then its logic is asserted with no audio output
# pinned by: tests/audio/transport/*.test.ts (pattern)

Scenario: A test may not name a shipped demo song
  Given a file under tests/ or e2e/
  When it contains a song-demo-<name> testid or a demo's name as a quoted token
  Then the guard fails, naming the file, the line and the demo
  And it points at pickDemo/clickDemo/dropInDeclaring and the test-owned fixture
# pinned by: tests/no-shipped-demo-names.test.ts

Scenario: An e2e test fails on an uncaught page error
  Given a spec that imports test from e2e/fixtures.ts
  When any page it opened throws an uncaught exception or leaves a rejection unhandled
  Then the test fails at teardown, listing every such error
  Unless the spec allowed that message with allowedPageErrors
# pinned by: tests/e2e-fixtures-import.test.ts (every spec imports the fixture)

Scenario: An e2e test fails on a crashed AudioWorklet processor
  Given a spec that imports test from e2e/fixtures.ts
  When an AudioWorklet node in any page it opened fires processorerror
  Then the test fails at teardown, with an error naming the processor
  Unless the spec allowed that message with allowedPageErrors
# pinned by: e2e/fixtures.ts (the context init script), checked by hand with a throwing processor

Scenario: No shipped demo may claim the reserved test- prefix
  Given test-owned song and slot names all begin with "test-"
  Then no demo in demoNames() begins with it, so adding one cannot collide
# pinned by: tests/no-shipped-demo-names.test.ts
```

## Tests & verification

- `npm test` (Vitest), `npm run e2e` (Playwright), `npm run typecheck`.
- For anything that changes the *sound*: `npm run bench:audio` +
  `npm run bench:metrics` ([verify-audio-by-ear](verify-audio-by-ear.md)).
- For anything that should *cost* less: a before/after pair of `npm run bench:perf`
  runs (`--name`, then `--compare`; [runtime-performance](../features/runtime-performance.md)).
