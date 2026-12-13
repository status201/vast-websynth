# Empty-play hint (nothing to play modal)

```yaml
id: empty-play-hint
status: implemented
version: 4
owner: core
related:
  - play-button-blink
  - song-mode
  - dialog
  - midi-clock-sync
source:
  - src/audio/transport/anything-to-play.ts   # the pure "would it sound?" rule
  - src/ui/components/empty-play-modal.ts     # the modal (REQ-the-hint-loads-on-the-press)
  - src/ui/components/empty-play-pref.ts      # the persisted opt-out, read at every press
  - src/ui/shell/play-button.ts               # createPlayButton — Play-click intercept
  - src/state/song.ts                         # randomDemoName — the showcase pick (REQ-the-random-demo-is-a-showcase)
  - src/ui/styles/empty-play-modal.module.css
```

Pressing Play with nothing loaded starts a transport nobody can hear. Instead
of silence, a modal explains why, tells the user what to do about it, and
offers to start a demo — with a persistent "don't show again" opt-out.

## Background / Why

The [attract/cue blinks](play-button-blink.md) get users *to* the Play button,
but a fresh boot has every machine switched off — pressing Play then runs a
silent transport and looks broken. The modal converts that dead end into a
guided next step. Users who know the synth opt out once and are never nagged
again (the flag survives sessions).

## Requirements

- **REQ-play-on-empty-shows-the-hint** (trigger) — Clicking Play while the
  transport is **stopped** shows the modal *instead of starting* when nothing
  would sound (REQ-anything-to-play-is-pure) — unless the user opted out
  (REQ-hint-opt-out-is-device-scoped) or a sync mode is active
  (REQ-no-hint-while-syncing). Stopping is never intercepted. All start surfaces
  that click the real button (Space bar, `UiBridge.toggleTransport`) inherit the
  check.
- **REQ-anything-to-play-is-pure** (the pure rule) — `anythingToPlay(get,
  patterns, lanes, buffers)` returns true when any of:
  - `arp.on` — an enabled arp sounds as soon as a key is held (never nag it);
  - `seq.on` and a bank the sequencer *would play* has an active step;
  - `drum.on` and such a drum bank has an active cell;
  - `sampler.on` and such a sampler bank has an active cell **on a slot with a
    loaded buffer**.
  "Would play" = the distinct banks in the lane's chain (RESTs skipped) when
  the chain is enabled, else the machine's edit bank. Pure and dependency-
  injected (a `get(id)` fn, the `PatternStore`, `ChainLane`s, the buffer
  array), so it is unit-testable without an engine.
- **REQ-hint-modal-content-and-actions** (modal content) — Explains that Play
  runs the pattern machines and none has anything to play; lists what to do
  (switch a machine on + add steps, load/import a song from the Song tab); notes
  the keyboard always plays live. Actions: **▶ Play a demo** (primary, focused)
  and **Close**. Built on the shared [Modal](dialog.md) (Escape / backdrop-click
  close).
- **REQ-hint-demo-action-awaits-the-load** (play a demo) — The demo action
  closes the modal, loads a random demo — any of the three sources, picked by
  `randomDemoName()` (REQ-the-random-demo-is-a-showcase) — through the Song panel's `loadDemo` (dropdown stays in sync),
  then re-clicks Play: the check now passes and the transport starts. The load
  is **awaited**: all but the built-in are fetched on click
  ([song-mode](song-mode.md) REQ-drop-in-demos-are-fetched-on-click), and re-clicking Play before the song lands
  just re-runs `anythingToPlay` against the old (still empty) state and reopens
  this very modal. `onPlayDemo` is therefore typed
  `() => void | Promise<void>` and the modal fires it without awaiting — closing
  is not conditional on the load succeeding.
- **REQ-the-random-demo-is-a-showcase** — The random pick is meant to show a
  newcomer what the synth can do, so it draws only from demos that showcase it.
  `randomDemoName(names = demoNames(), rand = Math.random)` leaves out every name
  matching `NOT_A_SHOWCASE` — the **Illusion** series (`Illusion 1` … and any
  later one), auditory experiments that are deliberately unpolished and
  sometimes harsh. They stay in the Song panel's shelf, one click away; only the
  dice skip them. Should the filter ever leave nothing, the pick falls back to
  every demo rather than to none, and an empty library yields `undefined`. Pure
  and injectable (names, random source), so it is testable without demo data.
- **REQ-hint-opt-out-is-device-scoped** (persistent opt-out) — A "Don't show
  this again" checkbox persists `localStorage['websynth.hint.emptyplay'] = '1'`
  the moment it is checked (unchecking removes it). Device-scoped like
  `websynth.perf` — **not** a bus param, never part of songs/presets. The flag
  is read at click time, not boot. localStorage failures (private mode) fail
  open: the hint just shows again.
- **REQ-no-hint-while-syncing** (sync exception) — No modal while
  `engine.sync.activeMode !== 'off'` (the mode actually running, not the
  selected preference): a sync **master** legitimately runs an empty transport
  to drive external gear, and a **slave**'s transport belongs to its master.
- **REQ-the-hint-loads-on-the-press** (v3) — **The modal is a lazy chunk**,
  imported by the press that finds nothing to play, through `loadSurface`, whose
  Retry presses Play again ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request). The opt-out read the press makes first
  (`emptyPlayHintDismissed`) lives apart, in `empty-play-pref.ts`, so a press
  that plays never fetches it. Warmed on idle.

## Technical design

### Contract / public interface

```yaml
anything-to-play.ts (pure):
  anythingToPlay(get: (id) => number, patterns: PatternStore,
                 lanes: { seq, drum, sampler: ChainLane },
                 samplerBuffers: (AudioBuffer|null)[]): boolean
empty-play-pref.ts:
  EMPTY_PLAY_HINT_KEY = 'websynth.hint.emptyplay'
  emptyPlayHintDismissed(): boolean
empty-play-modal.ts (lazy):
  openEmptyPlayModal({ onPlayDemo }): void
song.ts:
  randomDemoName(names = demoNames(), rand = Math.random): string | undefined
    # skips NOT_A_SHOWCASE (/^Illusion\b/); falls back to every name if that leaves none
testids: empty-play-modal, empty-play-demo, empty-play-close, empty-play-dismiss
```

### Layer touchpoints & ordering

```yaml
createPlayButton (shell/play-button.ts): playBtn onClick gates start on
  !dismissed && sync.activeMode === 'off' && !anythingToPlay(...)
  onPlayDemo -> await loadDemo(randomDemoName()) -> playBtn.click()
    (re-entry passes; the await is load-bearing — see REQ-hint-demo-action-awaits-the-load)
mountApp: threads a lazy loadDemo closure into buildHeader (reads the
  late-bound songLoadDemo, which buildPatternRow rebinds to the Song panel's
  dropdown-syncing loader — same pattern as the tour's applyDemo)
e2e: helpers.gotoAndStart seeds the opt-out flag (like websynth.onboarding.done)
  so legacy specs press Play unhindered; the dedicated spec removes the key.
```

### Persistence

`websynth.hint.emptyplay` (localStorage, device-scoped): `'1'` = opted out;
absent = show the hint. Deliberately not persisted anywhere else.

## Scenarios (BDD)

```gherkin
Scenario: Play on a fresh boot shows the hint instead of silence
  Given a fresh boot (all machines off) and no opt-out flag
  When the user clicks Play
  Then the transport does NOT start and the empty-play modal is shown
# pinned by: e2e/empty-play.spec.ts

Scenario: Play a demo starts sound in one click
  Given the empty-play modal is open
  When the user clicks "Play a demo"
  Then a demo song is applied and the transport is playing
# pinned by: e2e/empty-play.spec.ts

Scenario: The random demo skips the Illusion series (REQ-the-random-demo-is-a-showcase)
  Given the demo names include Illusion entries beside showcase demos
  When a random demo is picked, for every value the random source can return
  Then the pick is never an Illusion demo
   And a list of only Illusion demos still yields one of them
   And an empty list yields nothing
# pinned by: tests/state/random-demo.test.ts

Scenario: The opt-out survives sessions
  Given the user checked "Don't show this again" and reloaded the page
  When the user clicks Play with nothing to play
  Then no modal appears and the transport starts (silent, as asked)
# pinned by: e2e/empty-play.spec.ts

Scenario: Something to play → no modal
  Given a demo/song is loaded or a machine with steps is on
  When the user clicks Play
  Then the transport starts immediately
# pinned by: e2e/song.spec.ts (post-demo play), tests/audio/transport/anything-to-play.test.ts

Scenario: The rule ignores content on silent machines (edge)
  Given drum bank A has the seeded groove but drum.on is 0
  Then anythingToPlay is false
   And with drum.on 1 it is true
# pinned by: tests/audio/transport/anything-to-play.test.ts

Scenario: Sampler hits without buffers do not count (edge)
  Given sampler.on is 1 and a cell is active on an empty slot
  Then anythingToPlay is false until that slot has a buffer
# pinned by: tests/audio/transport/anything-to-play.test.ts

Scenario: Sync master keeps its empty transport (edge)
  Given sync mode is master and nothing would sound
  When the user clicks Play
  Then no modal appears (the clock must drive external gear)
# by design: mode gate in buildHeader; timing pinned by midi-clock-sync tests
```

## Tests & verification

- Unit: `tests/audio/transport/anything-to-play.test.ts`,
  `tests/state/random-demo.test.ts` — `npm test`
- E2E: `e2e/empty-play.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`

## Open questions / future

- The chain-aware bank walk intentionally ignores lane mute/solo: a muted lane
  is one click from audible, so nagging there would be wrong more often than
  right.
