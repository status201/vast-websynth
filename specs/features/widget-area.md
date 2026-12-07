# Widget area

```yaml
id: widget-area
status: implemented
version: 1
owner: core
related:
  - scope               # the area takes the scope's place; the scope sleeps meanwhile
  - scope-health        # a paused scope is not a stalled one
  - shortcut-dock       # same edit mode, same Add dialog; on a phone the dock shows here
  - floating-window     # a widget is a window's content, built by the same builder
  - transport-window
  - live-fx-window
  - mod-matrix
  - xy-pad
  - storage-keys
  - runtime-performance
source:
  - src/ui/shell/scope-panel.ts            # the Widgets toggle, the swap
  - src/ui/components/widget-area.ts       # the grid, the widgets, edit mode — loaded on first use
  - src/ui/components/dock-picker.ts       # the Add dialog, shared with the dock
  - src/ui/components/tile-board.ts        # edit mode, shared with the dock
  - src/ui/components/scope.ts             # setPaused
  - src/state/widgets.ts                   # the catalogue, the validator, the stored layout
  - src/state/widgets-mode.ts              # the stored mode, the one piece the boot path reads
  - src/ui/styles/widget-area.module.css
```

## Background / Why

A shortcut opens a window; some tools are worth having open all the time without a
window floating over the faceplate (issue #195). The scope row is the one place on
screen whatever the tab, and while you perform you may want the XY Pad or the
transport there more than the waveform. So the scope can be swapped for a **widget
area**: the same tools the floating windows hold, laid out in the scope's space.

A widget is a window's **content**, built by the window's own builder
(`buildTransportControls`, `buildLiveFxControls`, `createXyPad`, `buildMatrix`), so
the two can never drift. A widget and its window may both be open: both drive the
same params and the same engine, so they cannot disagree.

Laying widgets out is the hard part. Free placement and free sizing would let the
area look messy and leave holes. Widgets instead have fixed sizes in grid units, and
the browser's dense grid packing places them: the result is deterministic, uses the
space, and has nothing to tidy.

## Requirements

- **REQ-widgets-replace-the-scope** — A toggle on the scope
  (`scope-widgets-toggle`, `UI_ICONS.widgets`, `aria-pressed`) swaps the canvas and
  its overlay buttons for the widget area, inside the same panel; pressing it again
  brings the scope back. It sits in the panel's bottom-right corner — the top edge
  already threads the resize grip between two buttons, and a third would squeeze
  the grip out on a phone — with Zones moved to its left. It stays in that corner
  in both modes, so the way back is where the way in was. The row's height, its
  resize handle and the dock are unchanged by the swap.

- **REQ-a-hidden-scope-does-not-paint** — While the widgets show, the scope is
  paused (`Scope.setPaused(true)`): no animation frame is requested, and the
  watchdog and every recovery path treat a paused scope as one that is meant to be
  stopped, exactly as they treat a hidden tab ([scope-health](scope-health.md)).
  Back in scope mode it re-measures and restarts on the next frame.

- **REQ-the-mode-is-remembered-per-device** — Which of the two the row shows is
  stored (`websynth.ui.widgets`, `on` or absent), like the scope's height. A device
  that left the widgets showing boots into them; the widget code is then loaded at
  boot, after the first paint.

- **REQ-the-widget-catalogue** — Five widgets, each with a size in grid units
  (columns × rows) and a testid prefix of its own, so a widget and its open window
  never mint the same testid:

  | Id | Title | Content | Size | Testid prefix |
  | --- | --- | --- | --- | --- |
  | `play` | Play | one large Play/Stop (`UiBridge.toggleTransport`), lit while playing | 1 × 1 | `widget-play` |
  | `transport` | Transport | `buildTransportControls` | 5 × 1 | `transportwd` |
  | `livefx` | Live FX | DJ FLT knob + `buildLiveFxControls` | 7 × 1 | `livefxwd` |
  | `xypad` | XY Pad | `createXyPad`, its gear in the card's title bar, HOLD beside the pad and the hint left to the window | 3 × 2 | `xypadwd` |
  | `mod` | Mod Matrix | `buildMatrix` | 5 × 2 | `modwd` |

  A width is what the content's one row of controls needs at the unit's minimum
  (Transport's five buttons, Live FX's knob, four buttons and the Stutter rate);
  Transport's scrub keeps the line when there is room and wraps beneath it when
  there is not, as it does in the window. The defaults, with nothing stored, are `play`,
  `transport`, `xypad`. Each widget is a card with its title in a slim bar; content
  taller or wider than its card scrolls inside the card, never the area. The XY
  Pad is square, as large as its card allows.

- **REQ-widgets-pack-on-a-unit-grid** — The area is a CSS grid of units at least
  `WIDGET_UNIT_W` (64 px) wide and `WIDGET_UNIT_H` (96 px) tall — a row is as tall
  as one line of controls under a card title, so the row's default 130 px holds one
  and its 260 px maximum two: as many columns and rows as fit, each
  stretched to share the remainder, so the units fill the area exactly. Widgets are
  placed in order with `grid-auto-flow: dense`, which back-fills a hole with a later,
  smaller widget. A widget wider or taller than the area spans what there is. What
  does not fit below the last full row scrolls vertically inside the area. Column
  and row counts are set from one `ResizeObserver` on the area, written only when
  they change ([runtime-performance](runtime-performance.md)
  REQ-dom-writes-are-guarded-on-what-is-rendered).

- **REQ-the-widget-header-holds-add-and-edit** — A narrow column down the area's
  right edge holds **+** (`widget-add`) and **edit** (`widget-edit`) at its top,
  and ends where the toggle back to the scope holds the corner, so the three read
  as one strip, nothing overlays a widget and the grid keeps the row's full height
  — at the row's default 130 px a header bar would cost a third of it. There is no
  legend: the lit toggle says which mode the panel is in. + opens the Add dialog the
  dock uses ([shortcut-dock](shortcut-dock.md) REQ-the-add-dialog-lists-the-catalogue)
  with the five widgets as its one list; a widget already shown is checked and
  disabled. **Reset widgets** puts back the defaults after asking.

- **REQ-widget-edit-mode-moves-and-removes** — Edit mode is the dock's
  ([shortcut-dock](shortcut-dock.md) REQ-edit-mode-moves-and-removes), on cards:
  dashed outline, a ✕ badge (`widget-remove-<id>`), the content made inert
  (`inert`) so nothing in it can be played by a stray touch, drag past the slop to
  move (`attachChipReorder`, `axis: 'x'`), Delete/⌫ and arrows on a focused card.
  A removal is undone from its toast.

- **REQ-a-widget-is-built-when-shown** — A widget's content is built the first
  time it is shown and then kept, across a hide of the area and across its own
  removal, exactly as a window is kept across a close
  ([floating-window](floating-window.md) REQ-floating-window-reopens): its live
  state (the XY Pad's dot, the matrix's open picker) survives, and the bus
  subscriptions its knobs and pickers make are made once, never once per show. A
  widget nobody has shown costs nothing; the XY Pad's and the matrix's builders are
  the lazy modules their windows already load, imported on first show.
  - **A live gesture ends when its widget stops being reachable**: the area
    hiding (back to the scope), edit mode starting, or the widget's removal each
    end the XY Pad's gesture (`endGesture`), as the window's close does
    ([xy-pad](xy-pad.md) REQ-wheel-nudges-the-dot). A wheel nudge otherwise ends
    only on `pointerleave`, which a hidden or detached pad never fires, and its
    params would stay swept.

### Gesture inventory

| Gesture | Target | Outcome | Precedent |
| --- | --- | --- | --- |
| tap | Widgets toggle | swap scope ↔ widgets | — |
| anything | a widget's content | that control's own gestures (its spec) | — |
| anything | a widget's content, edit mode | nothing (`inert`) | phone home screen |
| drag | card, edit mode | move it | phone home screen |
| tap | ✕ badge (edit mode) | remove, with Undo | phone home screen |
| tap | + / edit | the Add dialog / edit mode | the dock |
| wheel | area | scrolls overflowing widgets; a widget's own controls keep theirs | — |
| Delete / ⌫ · arrows | focused card, edit mode | remove / move one place | the dock |

## Technical design

### Contract / public interface

```yaml
# src/state/widgets.ts — pure
WidgetId: 'play' | 'transport' | 'livefx' | 'xypad' | 'mod'
WIDGET_SIZES: Record<WidgetId, { cols: number; rows: number }>
WIDGET_DEFAULTS: readonly WidgetId[]           # ['play', 'transport', 'xypad']
parseWidgets(raw: string | null): WidgetId[]   # unknown / duplicate dropped; bad JSON -> defaults
readWidgets() / writeWidgets(ids)
unitGrid(w: number, h: number): { cols: number; rows: number }
  # per side: floor((size + WIDGET_GAP) / (unit + WIDGET_GAP)), at least 1 — WIDGET_UNIT_W 64, WIDGET_UNIT_H 96, WIDGET_GAP 8

# src/state/widgets-mode.ts — the boot path's one read, a module of its own so the
# catalogue is not pulled into the entry chunk with it
readWidgetsMode(): boolean / writeWidgetsMode(on: boolean)

# src/ui/components/widget-area.ts (lazy)
createWidgetArea(deps: WidgetAreaDeps): { el: HTMLElement; hidden(): void }   # built once, kept for the page's life
  # hidden(): the area left the screen — end any live widget gesture
WidgetAreaDeps: { engine, bus, bridge, xy, effectiveXy }      # effectiveXy: AppWindows.xyAxes, the window's own

# Scope
Scope.setPaused(paused: boolean): void         # REQ-a-hidden-scope-does-not-paint

# builders gain a testid prefix where they had none
createXyPad(bus, xy, effective?, opts?: { testIdPrefix?: string })   # default 'xypad'
buildMatrix(bus, opts?: { testIdPrefix?: string })                  # default 'mod'
```

### Layer touchpoints & ordering

```yaml
scope-panel: the toggle flips a class on the scope row (`widgetsOn`, bottom.module.css), pauses or
  resumes the Scope, and on first use awaits import('./widget-area')
  (loadSurface, so a failed load is reported and retried like every lazy surface)
bottom: the class is on the row, so the dock's phone rule (shortcut-dock.md
  REQ-the-dock-hides-on-a-phone-outside-widgets) reads it from CSS alone
```

### Data shapes

```yaml
websynth.ui.widgets: 'on'                       # absent = the scope shows
websynth.ui.widgets.layout: JSON array of WidgetId   # absent = WIDGET_DEFAULTS
```

## Visual aids

```
┌wheels┐┌───────────── widget area ─────────────────┐┌ dock ┐
│      ││ ┌Play┐┌Transport────────────┐┌XY────┐ [+] ││      │  [+] [✎]: the column
│      ││ │ ▶  ││ ▶ ⏮ 3.01 Loop Follow││  ·   │ [✎] ││      │
│      ││ │    ││ ▬▬▬▬▬▬▬▬ scrub ▬▬▬▬ ││      │     ││      │
│      ││ └────┘└─────────────────────┘└──────┘ [▦] ││      │  [▦] = back to scope
└──────┘└───────────────────────────────────────────┘└──────┘
```

## Scenarios (BDD)

```gherkin
Scenario: The toggle swaps the scope for the widgets and back (REQ-widgets-replace-the-scope)
  When scope-widgets-toggle is pressed
  Then the scope canvas is hidden and the widget area shows Play, Transport and XY Pad
  When it is pressed again
  Then the scope canvas shows and the widget area is gone
# pinned by: tests/ui/widget-area.test.ts, e2e/widgets.spec.ts

Scenario: A hidden scope requests no frames (REQ-a-hidden-scope-does-not-paint)
  Given the widgets are showing
  Then the scope has no animation frame pending, and its watchdog does not restart it
# pinned by: tests/ui/scope-lifecycle.test.ts

Scenario: The mode survives a reload (REQ-the-mode-is-remembered-per-device)
  Given the widgets were showing
  When the page reloads
  Then the widgets show
# pinned by: e2e/widgets.spec.ts

Scenario: A widget and its window may both be open (REQ-the-widget-catalogue)
  Given the Transport widget is showing
  When the TRANSPORT window is opened
  Then both play the same transport, and no testid appears twice
# pinned by: e2e/widgets.spec.ts

Scenario: The layout is validated (REQ-the-widget-catalogue)
  Given websynth.ui.widgets.layout holds ["mod","nope","mod","play"]
  Then the area shows Mod Matrix, Play
# pinned by: tests/state/widgets.test.ts

Scenario: Units fill the area (REQ-widgets-pack-on-a-unit-grid)
  Given an area 400 × 210 px and the 8 px gap
  Then it has 5 columns and 2 rows, and an area smaller than one unit still has 1 × 1
# pinned by: tests/state/widgets.test.ts

Scenario: Edit mode makes the content inert and moves a card (REQ-widget-edit-mode-moves-and-removes)
  Given the widgets Play, Transport, Mod Matrix and edit mode on
  Then every card's content is inert
  When Play is moved two places later (dragged, or by the arrow keys)
  Then the layout reads Transport, Mod Matrix, Play
# pinned by: tests/ui/widget-area.test.ts

Scenario: A removed widget comes back as the same one (REQ-a-widget-is-built-when-shown)
  Given the Mod Matrix widget is showing
  When it is removed and the removal undone
  Then its card holds the very rows it held before
# pinned by: tests/ui/widget-area.test.ts

Scenario: A wheel nudge on the XY Pad widget does not outlive the widget (REQ-a-widget-is-built-when-shown, regression)
  Given the XY Pad widget mid wheel-nudge, the pointer still on it
  When the area hides, edit mode starts, or the widget is removed
  Then the pad springs back
# pinned by: tests/ui/widget-area.test.ts

Scenario: On a phone the dock shows only beside the widgets (shortcut-dock.md REQ-the-dock-hides-on-a-phone-outside-widgets)
  Given a 390 px wide viewport
  Then the dock is hidden
  When the widgets are shown
  Then the dock is displayed
# pinned by: e2e/widgets.spec.ts
```

## Tests & verification

- Unit: `tests/state/widgets.test.ts`, `tests/ui/widget-area.test.ts`,
  `tests/ui/scope-lifecycle.test.ts` (paused) — `npm test`.
- E2E: `e2e/widgets.spec.ts` — `npm run e2e`.
- `npm run bench:perf`: the widgets showing must cost no more at idle than the
  scope does, with a before/after pair.
