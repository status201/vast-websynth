# LIVE FX window

```yaml
id: live-fx-window
status: implemented
version: 4
owner: core
related:
  - performance
  - floating-window
  - xy-pad
  - song-mode
  - onboarding
  - transport-window
source:
  - src/ui/components/live-fx.ts          # shared DJ-control builder + LIVE FX window controller and door
  - src/ui/components/xy-pad-window.ts     # single shared XY Pad window controller
  - src/ui/panels/song-panel.ts           # hosts both launchers in the Live FX row
  - src/ui/components/floating-window.ts   # the host window
```

## Background / Why

The live [DJ FX](performance.md) (DJ Filter, Fill, Stutter, Drop, Tape Stop) lived
only inside the Song tab's "Live FX" row, so they were unreachable while editing a
patch on another tab. This feature surfaces them in a non-modal
[FloatingWindow](floating-window.md) titled **"LIVE FX"** that — like every floating
window — is appended to `document.body` and therefore keeps floating over **any**
tab once opened. It becomes the hub for live-performance tools by also hosting an
**XY Pad launcher**.

The DJ controls were previously built inline in `buildSongPanel`; they are extracted
into a shared builder so the Song panel and the LIVE FX window render the *same*
controls from one source (DRY). Because the XY Pad can now be launched from two
places (the Song panel and the LIVE FX window), its window is owned by a single
shared controller so both launchers toggle one instance (never two).

## Requirements

- **REQ-one-builder-for-dj-controls** — **Shared DJ-control builder**:
  `buildLiveFxControls(engine, opts?)` builds the momentary DJ controls — Fill,
  Stutter (+ bar-size segmented 1 / 1/8 / 1/4), Drop, Tape Stop — bound to
  `engine.perf.*`, identical in behaviour to the old inline Song-panel controls.
  `opts.testIdPrefix` (default `'perf'`) prefixes every testid so a second
  instance can coexist without id collisions. The Song panel keeps `perf-*`; the
  LIVE FX window uses `livefx-*`. The DJ Filter knob is NOT part of the builder
  (it needs `bus`); each caller adds its own one-liner.

- **REQ-a-momentary-holds-until-the-last-finger-lifts** — **A momentary DJ
  control (Fill, Stutter, Drop, Tape Stop) stays on while any finger is on it.**
  It counts the pointers down on it by `pointerId`: the first starts the effect,
  and only the last one's `pointerup`, `pointerleave` or `pointercancel` ends it.
  A second finger landing on a held Fill and lifting again does not cut the fill
  short. The releases are heard on the `window`, attached only while a finger is
  held ([runtime-performance](runtime-performance.md)
  REQ-global-listeners-live-only-for-a-gesture). A button that leaves the DOM
  mid-hold (its window closed) no longer hears its finger's release, and a
  release it never heard would keep the effect on until a reload. Its other buttons (the stutter size, the launchers) press through
  [touch-press](touch-press.md).

- **REQ-live-fx-is-a-floating-window** — **LIVE FX floating window**: a launcher
  button (`livefx-open`) toggles a `FloatingWindow` (`title: 'LIVE FX'`,
  `testId: 'livefx-window'`). Its body contains, in order: a DJ Filter `Knob`
  (`fx.djfilter`), the shared DJ controls (`testIdPrefix: 'livefx'`), and an XY
  Pad launcher button (`livefx-xypad`). The window is built lazily on first open
  and kept alive across closes, by `createLiveFxWindowController` — one per app
  ([floating-window](floating-window.md) REQ-one-controller-many-doors), so the
  launcher and a [shortcut](shortcut-dock.md) toggle the same window.

- **REQ-one-shared-xy-pad-window** — **Single shared XY Pad window**:
  `createXyPadWindowController(bus, xy)` owns exactly one XY Pad
  `FloatingWindow`. All **three** launchers call the same controller's
  `toggle()` — the Song panel's (`perf-xypad`), the LIVE FX window's
  (`livefx-xypad`) and the Motion panel's (`motion-xypad`) — so only one
  `xypad-window` ever exists. Launcher buttons reflect open state (`.on`) via
  the controller's `onChange`.

- **REQ-live-fx-reachable-off-song-tab** — **Reachable off the Song tab**:
  because floating windows mount on `document.body` (not inside a tab panel), an
  open LIVE FX (or XY Pad) window stays visible and interactive after switching
  to another tab.

- **REQ-live-fx-window-minimises** — **Minimise**: the LIVE FX window inherits
  the built-in minimise button from [FloatingWindow](floating-window.md) REQ-every-window-can-minimise
  (no extra work here).

- **REQ-launcher-doubles-as-section-title** — **Launcher doubles as the
  Song-panel section title**: in the Song panel's Live FX row the `livefx-open`
  button *replaces* the old "Live FX" text label (saving space) and leads the
  row. It carries a small "opens a new window" icon (`UI_ICONS.popOut`, aria-hidden; the
  button's `aria-label` is "Open LIVE FX window"). The Song-panel row order is:
  **LIVE FX launcher → DJ Filter knob → Fill → Stutter → Drop → Tape Stop → XY
  Pad → `rowDivider()` → MOD launcher (`perf-mod`) → GR meter + master COMP**.

- **REQ-live-fx-row-carries-a-help-badge** — **The row carries a help badge** on
  its launcher — which is also its section title
  (REQ-launcher-doubles-as-section-title), so the badge sits on the row's
  leading control, exactly as the transport row's does
  ([transport-window](transport-window.md) REQ-the-transport-row-carries-a-help-badge). Topic `song.fx`
  ([info-badges](info-badges.md) REQ-the-live-fx-row-carries-a-badge), written as that topic's sibling and
  covering the same ground in the same order: what the row is, each control
  (DJ&nbsp;Filter, Fill, Stutter + its size, Drop, Tape&nbsp;Stop, XY&nbsp;Pad),
  what the floating window adds, and the states where an effect is reduced. It
  must **not** re-explain the master compressor sharing the row —
  `fx.master.comp` is its own badge — nor the XY Pad's assignment, which is
  `motion.xy`'s. Without it, Live FX was the only unbadged section on the Song
  tab.

## Technical design

### Contract / public interface

```yaml
buildLiveFxControls(engine: StudioApi, opts?: { testIdPrefix?: string }): HTMLElement[]
  # returns [Fill, StutterWrap(+size), Drop, TapeStop]; testids `${prefix}-fill`,
  # `${prefix}-stutter`, `${prefix}-stutter-size-<n>`, `${prefix}-drop`, `${prefix}-tapestop`

createLiveFxWindowController(engine: StudioApi, bus: ParamBus, xyWin: WindowController): WindowController
  # builds/owns the LIVE FX FloatingWindow lazily (floating-window.md REQ-one-controller-many-doors)
liveFxLaunchButton(win: WindowController): HTMLButtonElement
  # the `livefx-open` door; `.on` while the window is open

createXyPadWindowController(bus: ParamBus, xy: XyPadStore, effective?): WindowController
  # WindowController: floating-window.md REQ-one-controller-many-doors
xyPadLaunchButton(win: WindowController, testId: string): HTMLButtonElement
  # a `switchStyles.root + djBtn` button labelled "XY Pad"; toggles the shared window,
  # mirrors `.on` via win.onChange
```

### Layer touchpoints & ordering

```yaml
shell/windows.ts: builds the app's one xyPad, liveFx and mod controllers; the Song
  panel receives them. Live FX row =
  liveFxLaunchButton(windows.liveFx)  # `livefx-open`, doubles as the section title
  -> DJ FLT Knob(fx.djfilter) -> buildLiveFxControls(engine)  # Fill / Stutter / Drop / Tape Stop
  -> xyPadLaunchButton(xyWin, 'perf-xypad') -> rowDivider()
  -> modMatrixLaunchButton(modWin, 'perf-mod') -> GrMeter + master COMP fxGroup.
motion-panel: a THIRD launcher onto the same window, xyPadLaunchButton(xyWin, 'motion-xypad').
  The separate "Live FX" text label is removed (the launcher names the section).
live-fx window body: DJ FLT Knob(fx.djfilter) -> buildLiveFxControls(engine, {testIdPrefix:'livefx'})
  -> xyPadLaunchButton(xyWin, 'livefx-xypad').
perf: all momentary controls call engine.perf.setFill/setStutter/setStutterSize/
  setDrop/setTapeStop; DJ Filter drives ParamBus fx.djfilter (engine forwards to
  perf.setDjFilter) — unchanged from performance.md.
```

Note: both DJ Filter knobs bind the same param `fx.djfilter`, so both carry the
auto-minted testid `knob-fx.djfilter`; e2e must scope the LIVE FX one within
`livefx-window`.

## Visual aids

```
Song panel "Live FX" row (the LIVE FX button replaces the old section title):
  [LIVE FX ↗] [DJ FLT] [Fill] [Stutter |1|1/8|1/4|] [Drop] [Tape Stop] [XY Pad] │ [MOD] [COMP …]
   livefx-open                                                          perf-xypad   perf-mod

FloatingWindow "LIVE FX"  (opened by livefx-open; floats over any tab)
 ┌───────────────────────────────────────┐
 │ −  LIVE FX                           ✕ │   minimise (floating-window REQ-every-window-can-minimise)
 │ [DJ FLT] [Fill] [Stutter |…|] [Drop]  │   livefx-fill / livefx-stutter / …
 │ [Tape Stop] [XY Pad]                  │   livefx-xypad -> shared xypad-window
 └───────────────────────────────────────┘
```

## Scenarios (BDD)

```gherkin
Scenario: The LIVE FX window opens from the Song panel and hosts the DJ controls
  Given the Song tab is open
  When the user clicks the LIVE FX button (livefx-open)
  Then a floating window (livefx-window) appears containing DJ Filter, Fill,
       Stutter (+ size), Drop, Tape Stop, and an XY Pad launcher
# pinned by: e2e/live-fx.spec.ts

Scenario: A LIVE FX control drives the same Performance state as the Song panel
  Given the LIVE FX window is open
  When the user holds livefx-fill
  Then engine.perf fill is active (same as pressing perf-fill)
# pinned by: tests/ui/live-fx.test.ts, e2e/live-fx.spec.ts

Scenario: Both XY Pad launchers toggle a single shared window
  Given the LIVE FX window is open
  When the user clicks its XY Pad launcher (livefx-xypad)
  Then exactly one xypad-window exists
  And clicking the Song panel's XY Pad button (perf-xypad) closes that same window
# pinned by: e2e/live-fx.spec.ts

Scenario: The LIVE FX window stays usable after switching tabs
  Given the LIVE FX window is open on the Song tab
  When the user switches to another tab
  Then the LIVE FX window is still visible and its controls still drive the engine
# pinned by: e2e/live-fx.spec.ts

Scenario: The row carries a help badge on its launcher (REQ-live-fx-row-carries-a-help-badge)
  Given the info badges are on and the Song tab is open
  Then a `song.fx` badge anchors to the LIVE FX launcher
  And its topic names every control in the row and what the window adds
# pinned by: tests/ui/help-content.test.ts, e2e/onboarding.spec.ts

Scenario: A momentary holds until the last finger lifts (REQ-a-momentary-holds-until-the-last-finger-lifts, regression)
  Given two fingers down on Fill
  When the second one lifts
  Then the fill keeps playing, and it ends when the first one lifts too
# pinned by: tests/ui/live-fx.test.ts

Scenario: A momentary ends even if its button left the page mid-hold (REQ-a-momentary-holds-until-the-last-finger-lifts, regression)
  Given a finger holding Fill in the LIVE FX window
  When the window closes under it and the finger then lifts elsewhere
  Then the fill ends
# pinned by: tests/ui/live-fx.test.ts
```

## Tests & verification

- Unit: `tests/ui/live-fx.test.ts` (builder testids + perf wiring),
  `tests/ui/floating-window.test.ts` (minimise) — `npm test`.
- E2E: `e2e/live-fx.spec.ts`; `e2e/xy-pad.spec.ts` + `e2e/song-fx.spec.ts` stay
  green (shared-controller refactor is behaviour-preserving) — `npm run e2e`.
- Typecheck: `npm run typecheck`.

## Open questions / future

- A header entry point (always-visible button) could complement the Song-panel
  launcher; deferred — the window persists across tabs once opened. (issue #160)
