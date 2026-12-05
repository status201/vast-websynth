# XY Pad

```yaml
id: xy-pad
status: implemented
version: 6
owner: core
related:
  - architecture
  - floating-window
  - song-mode
  - performance
  - resize-handle       # the corner grip (REQ-the-pad-is-resizable)
source:
  - src/state/xy-pad.ts                 # XyPadStore (axis assignment, pure)
  - src/ui/components/xy-pad.ts          # the pad surface + assign dropdowns
  - src/ui/styles/xy-pad.module.css
  - src/ui/components/floating-window.ts # the host window
  - src/ui/components/xy-pad-window.ts    # single shared window controller + launch button
  - src/ui/panels/song-panel.ts          # the "XY Pad" launch button
  - src/state/song.ts
  - src/state/size-pref.ts            # the remembered pad size
```

## Background / Why

A Kaoss-pad-style **XY controller**: a draggable square whose two axes are each
assignable to **any** `ParamBus` parameter. Dragging inside drives both params
from the pointer coordinates; it is a *momentary* performance control (like the
Song-tab DJ FX) — on gesture end both params **spring back** to where they were,
so it colours a moment without permanently editing the patch. It opens in a
non-modal [FloatingWindow](floating-window.md) so you can still play the keyboard
and turn knobs while sweeping it. No engine/audio change is needed: assignable
params drive the live graph through the **existing** `bus.subscribe` wiring the
same way `fx.djfilter` already does.

The axis assignment (`XyPadStore`) is also consumed by the
[motion sequencer](motion-sequencer.md), which steps/interpolates the same two
params from a 16-step grid during playback (a Motion bank may override the
assignment per bank); the pad's dot tracks motion playback automatically since it
subscribes to the assigned params.

## Requirements

- **REQ-xy-pad-lives-in-one-shared-window** — A button in the Song tab's **Live
  FX** row (`perf-xypad`) toggles a non-modal floating window containing the
  pad. The app stays interactive while it is open. The window is owned by a
  single shared controller (`createXyPadWindowController`,
  `src/ui/components/xy-pad-window.ts`), so the **same** window can also be
  toggled from the LIVE FX window's XY Pad launcher (`livefx-xypad`, see
  [live-fx-window](live-fx-window.md)) — only one `xypad-window` ever exists,
  and every launcher button mirrors its open state. The window also carries the
  built-in minimise button (see [floating-window](floating-window.md) REQ-every-window-can-minimise).
- **REQ-xy-axes-are-assignable** — **Assignable axes**: two dropdowns (X and Y),
  each seeded from `bus.ids()`, choose the param each axis drives. The
  assignment lives in a small pure store, `XyPadStore`; defaults are X =
  `filter.cutoff`, Y = `filter.resonance`.
- **REQ-drag-drives-both-params-through-the-taper** — **Drag drives both params
  through the taper**: pointer position normalises to `nx = x/width`, `ny = 1 -
  y/height` (up = more), then `bus.set(id, fromNorm(def, n))` per axis. The dot
  renders from the live value via `toNorm`, so the correct taper (e.g.
  `filter.resonance`'s `power` curve) is honoured in both directions — never a
  linear approximation.
- **REQ-gesture-end-springs-back** — **Spring-back (momentary)**: on gesture end
  both params ramp back to their pre-gesture values over ~180 ms (rAF, eased
  `1-(1-k)²`, exact snap at the end). Restarting a gesture mid-ramp cancels the
  ramp and **keeps the original `pre`** (so a flurry of gestures still returns
  to the true starting point, not a half-sprung one).
- **REQ-wheel-nudges-the-dot** — **Trackpad two-finger scroll**: a `wheel`
  gesture over the pad nudges the dot without clicking (`nx += deltaX·K`, `ny -=
  deltaY·K`, `K ≈ 1/400`); a visible hint (`xypad-hint`) advertises it. A wheel
  gesture ends — and springs back — when the pointer **leaves** the pad
  (`pointerleave`).

  **Closing the window also ends it.** A removed element never fires
  `pointerleave`, so without this a wheel sweep followed by a close (✕ or the
  launcher) would leave both params parked at the swept value. The window
  controller calls `endGesture()` on close, **not** `destroy()`: the pad is kept
  alive across closes so the axis assignment survives.
- **REQ-only-the-axis-assignment-persists** — **Persistence**: the axis
  assignment is saved in songs via SongFile **v3** (an additive, optional `xy`
  field). Loading a file without it restores the defaults. Only the *assignment*
  persists in a song — live dragging is momentary and never written. The pad's
  **size** (REQ-the-pad-is-resizable) is remembered too, but as a device-scoped
  workspace preference in `localStorage`, never in a song.
- **REQ-pad-shows-short-axis-labels** — **On-surface axis labels + finer grid**
  (orientation only, no behaviour change): the pad surface shows the **short
  name** of each assigned param — its id's last dotted segment, lowercased
  (`filter.cutoff` → `cutoff`) — in a small, faint font. The **X** label sits
  centred just above the bottom edge (`xypad-axis-x`); the **Y** label runs down
  the left edge **rotated 90° CCW** (reading bottom-to-top, `xypad-axis-y`).
  Both update live when their axis is reassigned (they flow through the same
  `xy.onChange` path as the dot). In addition to the centre crosshair, the
  surface draws **faint dotted** grid lines at 25% and 75% on both axes, so each
  existing quadrant is itself divided into quarters (a 4×4 reference grid).
  Labels and grid are non-interactive (`pointer-events: none`) and never
  intercept a drag/wheel gesture.
- **REQ-assign-row-hides-behind-a-gear** — **Collapsible assign row behind a
  gear** (saves window real estate): a **gear** icon button (`UI_ICONS.gear`, `xypad-gear`)
  sits in the **top-left of the floating window** (the title bar, via the
  window's `leading` slot). It toggles the visibility of the X/Y assign dropdown
  row (`.assign`, hidden with the global `collapsed` class). The row **starts
  collapsed** — the on-surface axis labels (REQ-pad-shows-short-axis-labels)
  keep the assignment visible, so the dropdowns are only needed when
  reassigning. The gear **rotates** (90°, CSS transition driven by its
  `aria-expanded`) when toggled, and its `pointerdown` is stopped so clicking it
  never starts a window drag. The collapse state is in-memory only (not
  persisted, not in songs) but survives close/reopen because the pad instance is
  kept alive across closes. The dropdowns offer what the motion XY lane may drive
  ([motion-lane-mute](motion-lane-mute.md) REQ-a-lane-cannot-target-the-machine-or-itself).

- **REQ-the-pad-is-resizable** (v5) — **The pad can be dragged bigger** from a
  corner grip at the window's bottom right ([floating-window](floating-window.md)
  REQ-a-window-may-be-resizable, `xypad-window-resize`), for finer control,
  especially under a finger.
  - **A square from 240 px to 960 px**: four times the side of the default.
    The side is written as `--xy-size` on the window. The pad's `.root` width
    reads it and the surface stays `aspect-ratio: 1/1`, so nothing else changes:
    the dot, labels and grid are placed in %, and a drag reads the surface's rect
    at each event. The assign dropdowns widen with it.
  - **The viewport has the last word.** The window caps the side to what fits
    where it stands, so on a laptop the reachable size is usually below 960.
    Opening or closing the assign row changes the window's height, so the gear
    re-checks the room (`refreshSize()`).
  - **Double-tap or `Home` on the grip** goes back to 240 px and forgets the
    stored size.
  - **Remembered** under `websynth.ui.window.xypad.size`, read when the window is
    first built and written once per gesture: a workspace preference like the
    scope's height, not a param and not in a song
    (REQ-only-the-axis-assignment-persists).

## Technical design

### Contract / public interface

```yaml
XyPadStore:   # src/state/xy-pad.ts (pure — no DOM, no bus, no localStorage)
  get(): XyAssign                      # returns a copy
  set(partial: Partial<XyAssign>): void  # fires onChange ONLY when x or y actually changes
  onChange(cb: (a: XyAssign) => void): () => void   # returns an unsubscribe
XyAssign: { x: string; y: string }     # ParamBus ids
XY_DEFAULT_ASSIGN: { x: 'filter.cutoff', y: 'filter.resonance' }

createXyPad(bus: ParamBus, xy: XyPadStore, effective?: EffectiveXy): { el: HTMLElement; gear: HTMLElement; destroy(): void; endGesture(): void }
  # endGesture(): spring back any live gesture (the window controller calls it on close)
  # builds the window content; `gear` is the assign-row toggle button the caller
  # places in the window's title bar (`leading` slot). destroy() aborts any
  # gesture (snap to pre), unsubscribes the bus + store + axes source, and
  # destroys the dropdowns.
  # `effective` (state/xy-effective.ts, built in shell/pattern-row.ts from the motion play
  # bank — motion-panel.md REQ-the-xy-window-axes-follow-motion): when passed, the pad's AXES — labels,
  # dot, drag/wheel targets — follow the effective assignment; the gear
  # dropdowns still show/edit the base store. Omitted (tests) = store-only,
  # the original behaviour.
```

### Gesture state machine

```yaml
state: 'idle' | 'drag' | 'wheel'
pre:   { x, y } | null                 # raw param values captured at gesture start
rampRaf: number                        # active spring-back rAF handle (0 = none)

startGesture(next):
  if rampRaf != 0: cancelRamp()        # mid-ramp restart -> KEEP existing pre
  else:            pre = { x: bus.get(ax), y: bus.get(ay) }
  state = next

drag:  pointerdown -> startGesture('drag') + apply; pointermove (while 'drag') -> apply;
       pointerup / pointercancel -> springBack()
wheel: wheel -> if 'drag' ignore; else startGesture('wheel') + seed nx/ny from toNorm;
       nudge + apply. { passive:false } so preventDefault() stops the page scrolling.
leave: pointerleave -> springBack() ONLY when state === 'wheel' (a captured drag also
       fires leave, but a drag ends on pointerup, not on leaving the surface)

apply(nx, ny): bus.set(ax, fromNorm(def_x, clamp01(nx)));
               bus.set(ay, fromNorm(def_y, clamp01(ny)))
springBack(): rAF ramp raw pre over ~180 ms, eased 1-(1-k)^2, then exact snap;
              state -> 'idle' immediately (rampRaf tracks the in-flight ramp)
```

### Axis reassignment

```yaml
dropdown.onChange(v) -> xy.set({ x|y: v })          # the store is the single writer
xy.onChange(a) -> dd.setValue(a.x/.y); if changed:
    abortGesture()      # snap the OLD axis to pre, cancel ramp
    ax/ay = a.x/a.y
    re-subscribe the dot to the new params (bus.subscribe fires immediately -> repaint)
# a song load calls xyStore.set(...) too, so it flows through the SAME path
# (dropdowns + dot follow the loaded assignment while the window is open).
```

### Dot rendering

The dot subscribes to the two assigned params via `bus.subscribe` (fires
immediately, so it self-positions on open and re-subscribe). Position:
`left = toNorm(def, value)·100%`, `top = (1 - toNorm(def, value))·100%`. Because
spring-back and drag both go through `bus.set`, the dot tracks for free.

### Persistence (SongFile v3)

```yaml
SongFile.version: 1..SONG_VERSION            # `xy` arrived at v3; the union has grown since
SongFile.xy?: { x: string; y: string }        # v3, optional -> v1/v2 files still load
Song.capture(bus, patterns, arr, name, xy?): writes SONG_VERSION; includes `xy` only when passed
Song.apply(file, bus, patterns, arr, xyStore?, sampler?): ends with xyStore?.set(file.xy ?? XY_DEFAULT_ASSIGN)
compactSongForExport: copies `xy` through verbatim when present (else omitted)
song-validate: version ∈ KNOWN_SONG_VERSIONS (derived 1..SONG_VERSION); if `xy` present
               require { x: non-empty string, y: non-empty string }
               (param-id *existence* is NOT validated — a stale id just falls back to a default def at use)
JSON schema (public/schema/websynth-song.schema.json): version.enum tracks SONG_VERSION;
               xy object (required x/y strings)
# Version numbers are deliberately NOT restated here — song-mode.md owns the ladder.
NOT persisted: the live dragged values (momentary); the window open/closed state.
```

```yaml
websynth.ui.window.xypad.size: px   # state/size-pref.ts, 240..960; absent = 240 (REQ-the-pad-is-resizable)
```

The assignment is UI/persistence state the Engine does not own, so `XyPadStore` is
threaded `main.ts → mountApp → buildSongPanel` alongside `PresetSession`, **not**
through `StudioApi` ([ADR-009](../decisions/adr-009-ui-depends-on-studio-api-facade.md)) —
the window may be closed during a save/load, so the store stands alone.

## Visual aids

```
FloatingWindow "XY Pad"
 ┌───────────────────────────┐
 │ ⚙  XY PAD               ✕ │   gear (xypad-gear) in the title bar toggles ↓
 │ ┄┄┄ (collapsed by default) │   X/Y dropdowns hidden until the gear is clicked
 │ ┌───────────────────────┐ │   surface (~220px square); dot = toNorm(value)
 │ │r ┆   ┆ • ┆   ┆        │ │   drag / two-finger scroll -> bus.set(fromNorm)
 │ │e ┄┄┄┄┄┼┄┄┄┼┄┄┄┄┄┄┄┄┄┄ │ │   faint dotted 4x4 grid (25/50/75% both axes)
 │ │s      ┆   ┆           │ │   Y label (resonance) rotated 90 CCW, left edge
 │ │        cutoff         │ │   X label (cutoff) centred above bottom edge
 │ └───────────────────────┘ │
 │ two-finger scroll to nudge│   hint (xypad-hint)
 └───────────────────────────┘

 gear expanded (⚙ rotated 90°) reveals the assign row above the surface:
 │ X: [filter.cutoff  ▾]     │   two assign dropdowns (bus.ids())
 │ Y: [filter.resonance ▾]   │
```

Testids: `xypad-window` (the FloatingWindow root), `xypad-gear` (title-bar assign
toggle), `xypad-assign-x`, `xypad-assign-y`, `xypad-surface`, `xypad-dot`,
`xypad-axis-x`, `xypad-axis-y`, `xypad-hint`, launch `perf-xypad`.

## Scenarios (BDD)

```gherkin
Scenario: Dragging drives both assigned params through their tapers
  Given the pad is open with X=filter.cutoff, Y=filter.resonance
  When the user drags to 75% across and 75% up a 200x200 surface
  Then bus.get('filter.cutoff') === fromNorm(cutoffDef, 0.75)
  And bus.get('filter.resonance') === fromNorm(resDef, 0.75)   # power taper honoured
# pinned by: tests/ui/xy-pad.test.ts, e2e/xy-pad.spec.ts

Scenario: Releasing springs both params back to their pre-gesture values
  Given a drag moved cutoff + resonance away from their start
  When the pointer is released
  Then both params ramp back and settle exactly at the pre-gesture values
# pinned by: tests/ui/xy-pad.test.ts, e2e/xy-pad.spec.ts

Scenario: A gesture restarted mid-ramp still springs back to the true start
  Given a drag moved cutoff, was released, and its spring-back ramp is half-done
  When a new gesture starts (cancelling the ramp) and is then released
  Then the ramp completes to the ORIGINAL pre-gesture value, not the half-sprung one
# regression: springBack cleared `pre` before the ramp, so a mid-ramp restart lost it
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Two-finger scroll nudges without a click and prevents page scroll
  Given the pad is open
  When a cancelable wheel event fires over the surface
  Then both params move and the event is defaultPrevented
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Leaving the pad ends a wheel gesture but a drag ends on release
  Given a wheel gesture is active
  When the pointer leaves the surface
  Then the params spring back
  But a pointerleave during an active drag does NOT spring back
# pinned by: tests/ui/xy-pad.test.ts

Scenario: The launch button toggles a non-modal window and the app stays live
  Given the Song tab is open
  When the user clicks the XY Pad button
  Then a floating window appears and the transport Play button is still clickable
# pinned by: e2e/xy-pad.spec.ts

Scenario: Axis assignment round-trips through a song (v3)
  Given the user reassigns X to lfo.rate and saves the song
  When a new song is started and the saved slot is loaded
  Then the XY Pad's X axis is lfo.rate again
# pinned by: tests/state/song.test.ts, e2e/xy-pad.spec.ts

Scenario: A v2 file loads with the default XY axes (backward compat)
  Given a SongFile without an xy field
  When apply() runs with the XyPadStore
  Then the store holds { x: filter.cutoff, y: filter.resonance }
# pinned by: tests/state/song.test.ts

Scenario: The gear toggles the axis dropdowns and rotates
  Given the pad is open
  Then the X/Y assign dropdown row starts collapsed and the gear reads aria-expanded="false"
  When the user clicks the gear (xypad-gear)
  Then the assign dropdowns become visible and the gear reads aria-expanded="true" (rotated)
  When the user clicks the gear again
  Then the dropdowns hide again and the gear reads aria-expanded="false"
# pinned by: tests/ui/xy-pad.test.ts

Scenario: The surface labels each axis with the assigned param's short name
  Given the pad is open with the default assignment
  Then the xypad-axis-x label reads "cutoff" and xypad-axis-y reads "resonance"
  When the user reassigns X to lfo.rate
  Then the xypad-axis-x label reads "rate"
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Dragging the corner grows the pad, still square and still mapped (REQ-the-pad-is-resizable)
  Given the XY Pad window open at its default 240 px
  When the user drags xypad-window-resize down and to the right
  Then the surface is larger and still square
  And a press at the centre of the larger surface sets both axes to the middle of their range
  When the page is reloaded and the window reopened
  Then the pad opens at the dragged size
  When the user double-clicks the grip
  Then the pad is back to 240 px
# pinned by: e2e/xy-pad.spec.ts

Scenario: The pad never grows past 960 px or out of the viewport (REQ-the-pad-is-resizable)
  Given the XY Pad window open
  When the user drags the corner far beyond the viewport
  Then the side stops at the smaller of 960 px and the room the viewport leaves
# pinned by: e2e/xy-pad.spec.ts
```

## Tests & verification

- Unit: `tests/state/xy-pad.test.ts` (store), `tests/ui/xy-pad.test.ts` (surface),
  `tests/ui/floating-window.test.ts` (host), plus `tests/state/song.test.ts` /
  `tests/state/serialize.test.ts` / `tests/state/song-validate.test.ts` (v3
  persistence) — `npm test`.
- E2E: `e2e/xy-pad.spec.ts` — `npm run e2e`.
- Typecheck: `npm run typecheck`.
- Dev-bridge: `window.__synth.xy.get()` (DEV only).

## Open questions / future

- A future need for **latching** (leave the pad parked, no spring-back) could add a
  hold toggle; today it is always momentary. (issue #172)
- More than two axes / a Z on pressure is out of scope: pens and a few
  touchscreens report pressure, a mouse does not, so a third axis would work on
  some devices and silently do nothing on the rest.
