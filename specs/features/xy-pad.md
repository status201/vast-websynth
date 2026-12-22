# XY Pad

```yaml
id: xy-pad
status: implemented
version: 10
owner: core
related:
  - architecture
  - floating-window
  - song-mode
  - performance
  - resize-handle       # the corner grip (REQ-the-pad-is-resizable)
  - motion-sequencer    # the lanes that drive the same params
  - param-holds         # who is heard, and the value the pad returns to
  - touch-press         # the HOLD button's onPress
  - runtime-performance # REQ-boot-cost-matches-the-request: the pad loads on first open
  - lazy-load-failure
  - knob-keyboard-access # the keyboard rule a focused control follows
  - input-control       # REQ-octave-shift-is-minus-and-equal: why the bare arrows are free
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

A **HOLD** toggle (v7) turns the spring-back off, in the manner of a Kaoss Pad's
hold button: a released sweep stays **parked** where it was let go, so a
performer can set a filter sweep and play with both hands, then turn HOLD off to
send it home. A parked value is still a performance, not an edit: a save taken
while parked stores where the pad will return to.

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
- **REQ-the-pad-loads-on-first-open** (v8) — The pad surface
  (`src/ui/components/xy-pad.ts` and its stylesheet) is imported by the first
  launch, not at boot ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request), and warmed when idle. The controller is the
  synchronous facade every launcher holds. `toggle()` resolves once the window is
  open or closed, and a second tap during the import finds the window already
  built. A failed load is reported and Retry toggles again
  ([lazy-load-failure](lazy-load-failure.md) REQ-every-lazy-trigger-reports).
  Nothing else reads the pad before it opens: the axis assignment is the
  `XyPadStore`, which stays in the boot set for songs and the motion sequencer.
- **REQ-xy-axes-are-assignable** — **Assignable axes**: two dropdowns (X and Y),
  each seeded from `bus.ids()`, choose the param each axis drives. The
  assignment lives in a small pure store, `XyPadStore`; defaults are X =
  `filter.cutoff`, Y = `filter.resonance`.
- **REQ-drag-drives-both-params-through-the-taper** — **Drag drives both params
  through the taper**: pointer position normalises to `nx = x/width`, `ny = 1 -
  y/height` (up = more), then `bus.hold('pad', id, fromNorm(def, n))` per axis. The dot
  renders from the live value via `toNorm`, so the correct taper (e.g.
  `filter.resonance`'s `power` curve) is honoured in both directions — never a
  linear approximation.
- **REQ-gesture-end-springs-back** — **Spring-back (momentary)**: on gesture end
  both params ramp back over ~180 ms (rAF, eased `1-(1-k)²`, exact at the end) to
  what is beneath the pad's hold ([param-holds](param-holds.md)): their pre-gesture
  values, or a motion lane's. Restarting a gesture mid-ramp cancels the ramp and
  **keeps the hold** (so a flurry of gestures still returns to the true starting
  point, not a half-sprung one).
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
- **REQ-the-arrow-keys-move-the-dot** (v9) — **The surface is a tab stop the
  arrow keys sweep.** It carries `tabindex="0"`, `role="group"`,
  `aria-roledescription="XY pad"` and an `aria-label` naming both axes
  (`XY pad: cutoff and resonance`, renamed on reassignment). It shows a focus ring
  on `:focus-visible` only.
  - `ArrowLeft` / `ArrowRight` move the dot along X and `ArrowUp` / `ArrowDown`
    along Y, by **5 %** of the axis per press (key auto-repeat sweeps), or **1 %**
    with **Shift**, through the tapers like a drag
    (REQ-drag-drives-both-params-through-the-taper). Two arrows held move both
    axes, a diagonal.
  - **Holding the arrows is the touch.** The first arrow down starts a gesture
    (`'key'`) from the dot's current position, keeping the hold like any
    restart (REQ-gesture-end-springs-back). Releasing the **last** held arrow ends
    it: a spring-back, or a park under HOLD (REQ-hold-parks-the-pad). So with
    HOLD off a single tap moves the dot and sends it home, and stepping the dot
    somewhere and leaving it there is HOLD's job. Losing focus with arrows still
    down ends the gesture the same way, because no `keyup` will come.
  - The arrows are `preventDefault` + `stopPropagation`, so the page does not
    scroll and Shift+arrows never seek the transport
    ([knob-keyboard-access](knob-keyboard-access.md)
    REQ-the-keys-a-focused-knob-owns, the same rule). An arrow with Ctrl, Alt or
    Meta, and every other key, passes through: letters still play notes, Space
    still toggles the transport, Escape is still Panic.
  - During a pointer drag the arrows are consumed and ignored: the pointer owns
    the gesture.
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

- **REQ-hold-parks-the-pad** (v7) — **A HOLD toggle leaves a sweep where it was
  let go.** A `HOLD` button (`xypad-hold`, `aria-pressed`) sits at the right of
  the pad's footer, beside the hint. It is off at every boot and is neither
  persisted nor in a song; like the gear's state it survives close/reopen,
  because the pad does.
  - **On:** a gesture's end — release, `pointercancel`, or the pointer leaving
    after a wheel sweep — leaves both params where the gesture put them:
    **parked**, with no spring-back. A new gesture while parked keeps the
    hold, as a mid-ramp restart does (REQ-gesture-end-springs-back), so
    the pad can be re-parked anywhere and still returns to the true start.
  - **Off while parked:** both params spring back over the usual ramp. Off during
    a drag changes nothing until the release, which then springs back.
  - **On during a spring-back** affects the next release only; the ramp in
    flight completes.
  - **Closing the window releases a park** (it springs back, the same
    `endGesture()` path as REQ-wheel-nudges-the-dot), and HOLD stays on for the
    next open. **Minimising keeps it parked**: the window is still there, and its
    HOLD button stays reachable.
  - **A change of axes keeps the park.** When the axes move to other params (the next
    motion bank's own axes, Stop, or a pick in the gear) while HOLD is on, the old
    params stay parked, and a gesture still live ends there as a release would. The dot
    and labels go to the new axes, which can be parked as well. HOLD off, or closing the
    window, springs back every parked param, on an axis or not. A param that returns as
    an axis is still parked. With HOLD off, a change of axes lets go at once.
  - Wired with `onPress` ([touch-press](touch-press.md)), so it toggles while
    the other hand holds a chord.
- **REQ-a-held-param-saves-its-return-value** (v7) — **A capture stores where the
  pad will return to, not where it is.** During a gesture, its spring-back or a park the
  pad is a holder of the param ([param-holds](param-holds.md)), so a song save, preset
  save, export, share link or [session autosave](session-autosave.md) stores the authored
  value. `get()`, the knobs and the audio keep the live value.
  - **An edit or a load replaces the return value** and is heard at once; it ends the
    pad's hold on that param, so turning HOLD off afterwards never brings back a value
    the player has replaced. HOLD itself stays on for the next sweep.
- **REQ-the-pad-plays-over-motion** (v10) — **On a param a motion lane is driving, the
  pad is heard while it is held or parked**, and the lane after
  ([param-holds](param-holds.md) REQ-the-top-hold-is-heard). The spring-back glides to
  the lane's value as it moves; with no lane it glides to the authored value.
- **REQ-pad-use-is-not-an-edit** (v10) — Sweeping the pad never marks the sound as
  edited and never arms the autosave ([param-holds](param-holds.md)
  REQ-a-hold-is-not-an-edit): it always goes back.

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
  # endGesture(): spring back any live gesture or park (the window controller calls it on close)
  # the HOLD button (xypad-hold) is inside `el`; its state is the pad's own (REQ-hold-parks-the-pad)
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
state: 'idle' | 'drag' | 'wheel' | 'key'
left:  Set<paramId>                      # parked on earlier axes (REQ-hold-parks-the-pad)
held:  bus.isHeld('pad', ax | ay | left) # the bus keeps the hold and the value beneath it (param-holds.md)
hold:  boolean                         # the HOLD toggle (REQ-hold-parks-the-pad)
rampRaf: number                        # active spring-back rAF handle (0 = none)
# parked = state 'idle' && held && rampRaf == 0

startGesture(next):
  cancelRamp()
  state = next                         # mid-ramp or parked: the hold stands

release():                             # every gesture end
  if hold: state = 'idle'              # parked
  else:    springBack()
HOLD toggled off: if parked -> springBack()
an edit or a load of a held param ends the hold on it (the bus does this)

drag:  pointerdown -> startGesture('drag') + apply; pointermove (while 'drag') -> apply;
       pointerup / pointercancel -> release()
wheel: wheel -> if 'drag' ignore; else startGesture('wheel') + seed nx/ny from toNorm;
       nudge + apply. { passive:false } so preventDefault() stops the page scrolling.
leave: pointerleave -> release() ONLY when state === 'wheel' (a captured drag also
       fires leave, but a drag ends on pointerup, not on leaving the surface)
key:   keydown arrow (no Ctrl/Alt/Meta) -> consume; if 'drag' ignore;
       else add to `heldArrows`; if state !== 'key': startGesture('key') + seed nx/ny from toNorm;
       nudge ±0.05 (Shift ±0.01) on that arrow's axis + apply.
       keyup arrow -> remove from heldArrows; none left and state === 'key' -> release()
       blur -> heldArrows.clear(); state === 'key' -> release()

apply(nx, ny): bus.hold('pad', ax, fromNorm(def_x, clamp01(nx)));
               bus.hold('pad', ay, fromNorm(def_y, clamp01(ny)))
springBack(): ax, ay and `left`: rAF ramp to bus.under('pad', id), read per frame, over ~180 ms, eased
              1-(1-k)^2, then bus.letGo; an axis whose hold ended meanwhile is left alone;
              state -> 'idle' immediately (rampRaf tracks the in-flight ramp)
```

### Axis reassignment

```yaml
dropdown.onChange(v) -> xy.set({ x|y: v })          # the store is the single writer
xy.onChange(a) -> dd.setValue(a.x/.y); if changed:
    leaveAxes()         # HOLD on, no ramp: held old axes join `left`, state -> 'idle'
                        # else: abortGesture() lets go of everything, cancels the ramp
    ax/ay = a.x/a.y
    re-subscribe the dot to the new params (bus.subscribe fires immediately -> repaint)
# a song load calls xyStore.set(...) too, so it flows through the SAME path
# (dropdowns + dot follow the loaded assignment while the window is open).
```

### Dot rendering

The dot subscribes to the two assigned params via `bus.subscribe` (fires
immediately, so it self-positions on open and re-subscribe). Position:
`left = toNorm(def, value)·100%`, `top = (1 - toNorm(def, value))·100%`. Because
spring-back and drag both go through the bus, the dot tracks for free.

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
 │ two-finger scroll   [HOLD]│   hint (xypad-hint) + HOLD toggle (xypad-hold, v7)
 └───────────────────────────┘

 gear expanded (⚙ rotated 90°) reveals the assign row above the surface:
 │ X: [filter.cutoff  ▾]     │   two assign dropdowns (bus.ids())
 │ Y: [filter.resonance ▾]   │
```

The surface is also the keyboard target (REQ-the-arrow-keys-move-the-dot).
Testids: `xypad-window` (the FloatingWindow root), `xypad-gear` (title-bar assign
toggle), `xypad-assign-x`, `xypad-assign-y`, `xypad-surface`, `xypad-dot`,
`xypad-axis-x`, `xypad-axis-y`, `xypad-hint`, `xypad-hold`, launch `perf-xypad`.

### Gesture inventory — the surface's keys (v9)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| Tab / Shift+Tab | focus / leave the surface (leaving mid-sweep releases it) | every native control |
| ArrowLeft / ArrowRight | X −5 % / +5 % per press; held, it auto-repeats | the knob's arrows |
| ArrowUp / ArrowDown | Y +5 % / −5 % per press | the knob's arrows |
| Shift + arrow | ±1 % | the knob's Shift (fine) |
| two arrows held | both axes move: a diagonal | a pad's 2-D drag |
| release the last arrow | spring-back, or a park under HOLD | lifting the finger |
| Ctrl / Alt / Meta + arrow, any other key | passes through to the global shortcuts | knob-keyboard-access |

### Gesture inventory — the HOLD button (v7)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| tap / click | toggle HOLD; off while parked springs back | Korg Kaoss Pad HOLD |
| tap while another finger holds a key or the pad | the same toggle (`onPress`); off during a drag takes effect at the release | Kaoss Pad (hold pressed mid-touch) |
| `Enter` / `Space` (focused) | the same toggle | native button |
| long-press | — the same toggle: a switch has no second job | — |
| double-tap | — two toggles, nothing new | — |
| drag | — a button, not a slider | — |

The surface's own gestures keep their rows; only their *end* changes with HOLD
on (a park instead of a spring-back).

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

Scenario: The pad is not in the boot set (REQ-the-pad-loads-on-first-open)
  Given a fresh boot
  Then no module statically imports src/ui/components/xy-pad.ts
  And the first toggle imports it, builds the window and opens it
# pinned by: tests/ui/lazy-load-failure.test.ts, tests/ui/xy-pad-window.test.ts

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

Scenario: The arrow keys sweep the dot and releasing them springs it back (v9, REQ-the-arrow-keys-move-the-dot)
  Given the surface is focused and cutoff/resonance sit at 50 %
  When the user holds ArrowRight for three presses and ArrowUp for one, Shift held on the last
  Then X is at 65 % and Y at 51 % of their ranges, through the tapers
  When the last arrow is released
  Then both params spring back to their values before the first press
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Keys under HOLD step the dot and leave it there (v9, REQ-the-arrow-keys-move-the-dot)
  Given HOLD is on and the surface is focused
  When the user taps ArrowRight twice
  Then X stays 10 % right of where it started after both releases
# pinned by: tests/ui/xy-pad.test.ts

Scenario: The pad's arrows never reach the transport (v9, REQ-the-arrow-keys-move-the-dot, edge)
  Given the surface is focused
  When the user presses Shift+ArrowRight, then the letter A
  Then the arrow is defaultPrevented and does not bubble to the window
  And the letter A does
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Leaving the pad mid-sweep releases it (v9, REQ-the-arrow-keys-move-the-dot, edge)
  Given ArrowRight is held on the focused surface
  When focus moves away before the keyup
  Then both params spring back
# pinned by: tests/ui/xy-pad.test.ts

Scenario: With HOLD on, a released drag stays parked (v7, REQ-hold-parks-the-pad)
  Given HOLD is on and cutoff/resonance start at their defaults
  When the user drags to 75%/75% and releases
  Then both params stay at fromNorm(def, 0.75) after the spring-back time has passed
  When HOLD is turned off
  Then both params spring back to their defaults
# pinned by: tests/ui/xy-pad.test.ts, e2e/xy-pad.spec.ts

Scenario: Re-parking keeps the true start (v7, REQ-hold-parks-the-pad)
  Given HOLD is on and a drag parked cutoff at 75%
  When a second drag parks it at 25%
  And HOLD is turned off
  Then cutoff springs back to its value before the FIRST drag
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A wheel sweep parks too (v7, REQ-hold-parks-the-pad)
  Given HOLD is on
  When a wheel gesture moves both params and the pointer leaves the surface
  Then both params stay where the wheel put them
# pinned by: tests/ui/xy-pad.test.ts

Scenario: HOLD off during a drag takes effect at the release (v7, REQ-hold-parks-the-pad, edge)
  Given HOLD is on and a drag is in progress
  When HOLD is turned off and then the pointer is released
  Then both params spring back
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A park outlives a change of axes (regression, REQ-hold-parks-the-pad)
  Given HOLD is on and the pad is parked on cutoff and resonance
  When the axes move to delay mix and resonance
  Then cutoff and resonance keep the parked values, and the dot follows delay mix
  When the pad is swept and parked on the new axes and HOLD goes off
  Then cutoff, resonance and delay mix all spring back to where each started
# pinned by: tests/ui/xy-pad.test.ts, e2e/xy-pad.spec.ts

Scenario: A change of axes ends a live drag where it is (REQ-hold-parks-the-pad, edge)
  Given HOLD is on and the pad is being dragged on cutoff
  When the axes move to delay time and delay mix
  Then cutoff stays parked, and moving the pointer on moves nothing
# pinned by: tests/ui/xy-pad.test.ts

Scenario: With HOLD off a change of axes lets go at once (REQ-hold-parks-the-pad, edge)
  Given HOLD is off and the pad is being dragged on cutoff
  When the axes move to other params
  Then cutoff is back at its authored value
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A param left parked is taken back by an edit or a load (REQ-a-held-param-saves-its-return-value, edge)
  Given cutoff is still parked from earlier axes
  When the player turns the cutoff knob, or a song loads
  Then that value is heard, and HOLD off does not move it
# pinned by: tests/ui/xy-pad.test.ts

Scenario: Closing the window releases a park; minimising keeps it (v7, REQ-hold-parks-the-pad)
  Given HOLD is on and the pad is parked
  When the window is minimised
  Then the params stay parked
  When the window is closed
  Then both params spring back, and HOLD is still on when the window reopens
# pinned by: tests/ui/xy-pad-window.test.ts

Scenario: A save while parked stores the return value (v7, REQ-a-held-param-saves-its-return-value)
  Given cutoff was 60 and HOLD has parked it at 100
  When the bus is captured (a song save, a preset save, the session autosave)
  Then the captured cutoff is 60, while bus.get('filter.cutoff') is still 100
  And once HOLD is off and the ramp has ended, a capture holds the live value again
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A drag held still is not what the autosave stores (v7, REQ-a-held-param-saves-its-return-value, regression)
  Given a drag is in progress and has moved cutoff away from 60
  When the bus is captured before the release
  Then the captured cutoff is 60
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A knob turned on a parked param becomes the return value (v7, REQ-a-held-param-saves-its-return-value)
  Given HOLD has parked cutoff
  When the user sets cutoff from its knob to 80
  And HOLD is turned off
  Then cutoff stays at 80, and a capture before that also stores 80
# pinned by: tests/ui/xy-pad.test.ts

Scenario: A song loaded while parked is not undone by HOLD off (v7, REQ-a-held-param-saves-its-return-value, edge)
  Given HOLD has parked cutoff
  When a song that sets cutoff to 40 is loaded (a bulk apply)
  And HOLD is turned off
  Then cutoff stays at 40
# pinned by: tests/ui/xy-pad.test.ts

Scenario: The spring-back lands on a lane that is still moving (REQ-the-pad-plays-over-motion)
  Given a motion lane driving cutoff while the pad is dragged and released
  When the lane's value changes during the spring-back
  Then the ramp ends on the lane's latest value, and the lane carries on from there
# pinned by: tests/ui/xy-pad-motion.test.ts, e2e/xy-pad.spec.ts

Scenario: A pad gesture leaves the sound unedited (REQ-pad-use-is-not-an-edit)
  When the pad is dragged, released and springs back
  Then the global change signal never fired
# pinned by: tests/ui/xy-pad.test.ts
```

## Tests & verification

- Unit: `tests/state/xy-pad.test.ts` (store), `tests/ui/xy-pad.test.ts` (surface,
  HOLD and what a capture stores), `tests/ui/xy-pad-motion.test.ts` (over a playing lane), `tests/ui/xy-pad-window.test.ts` (close vs minimise),
  `tests/ui/floating-window.test.ts` (host), plus `tests/state/song.test.ts` /
  `tests/state/serialize.test.ts` / `tests/state/song-validate.test.ts` (v3
  persistence) — `npm test`.
- E2E: `e2e/xy-pad.spec.ts` — `npm run e2e`.
- Typecheck: `npm run typecheck`.
- Dev-bridge: `window.__synth.xy.get()` (DEV only).

## Open questions / future

- More than two axes / a Z on pressure is out of scope: pens and a few
  touchscreens report pressure, a mouse does not, so a third axis would work on
  some devices and silently do nothing on the rest.
