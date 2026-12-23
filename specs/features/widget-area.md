# Widget area

```yaml
id: widget-area
status: implemented
version: 3
owner: core
related:
  - scope               # the area takes the scope's place; the scope sleeps meanwhile
  - scope-health        # a paused scope is not a stalled one
  - shortcut-dock       # same edit mode, same Add dialog
  - floating-window     # a widget is a window's content, built by the same builder
  - transport-window
  - live-fx-window
  - mod-matrix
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
screen whatever the tab, and while you perform you may want the transport or the
Live FX there more than the waveform. So the scope can be swapped for a **widget
area**: the same tools the floating windows hold, laid out in the scope's space.

A widget is a window's **content**, built by the window's own builder
(`buildTransportControls`, `buildLiveFxControls`, `buildMatrix`), so the two can
never drift. A widget and its window may both be open: both drive the same params
and the same engine, so they cannot disagree.

The XY Pad is a window only. A pad needs a square surface, its assignment row and
HOLD, and a row of the area has room for none of them well; it is one press away on
a shortcut ([shortcut-dock](shortcut-dock.md)). Two pads on one assignment would
also have to share one gesture between them.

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

- **REQ-no-widgets-on-a-phone** — Below the phone breakpoint (`isPhone()`,
  767 px) a widget gets too little of the row to be worth having, so the toggle is
  not shown and the row shows the scope, whatever is stored. The stored mode is
  kept, not cleared: the row shows the widgets when the stored mode is on **and**
  the viewport is wider than a phone. That is followed live — a resize, a rotation
  or a UI-scale change across the breakpoint swaps the row exactly as the toggle
  would, pausing or resuming the scope — and the widget code is not loaded while
  it cannot show.

- **REQ-a-hidden-scope-does-not-paint** — While the widgets show, the scope is
  paused (`Scope.setPaused(true)`): no animation frame is requested, and the
  watchdog and every recovery path treat a paused scope as one that is meant to be
  stopped, exactly as they treat a hidden tab ([scope-health](scope-health.md)).
  Back in scope mode it re-measures and restarts on the next frame.

- **REQ-the-mode-is-remembered-per-device** — Which of the two the row shows is
  stored (`websynth.ui.widgets`, `on` or absent), like the scope's height. A device
  that left the widgets showing boots into them; the widget code is then loaded at
  boot, after the first paint.

- **REQ-the-widget-catalogue** — Four widgets, plus one per playlist, each with a size in grid units
  (columns × rows) and a testid prefix of its own, so a widget and its open window
  never mint the same testid:

  | Id | Title | Content | Size | Testid prefix |
  | --- | --- | --- | --- | --- |
  | `play` | Play | one large Play/Stop (`UiBridge.toggleTransport`), lit while playing | 1 × 1 | `widget-play` |
  | `transport` | Transport | `buildTransportControls` | 5 × 1 | `transportwd` |
  | `livefx` | Live FX | DJ FLT knob + `buildLiveFxControls` | 7 × 1 | `livefxwd` |
  | `mod` | Mod Matrix | `buildMatrix` | 5 × 2 | `modwd` |
  | `list:<id>` | the playlist's name | the compact playlist view, on its colour ([playlist](playlist.md) REQ-a-playlist-shortcut-and-widget) | 4 × 2 | `playlistwd-<id>` |

  A width is what the content's one row of controls needs at the unit's minimum
  (Transport's five buttons, Live FX's knob, four buttons and the Stutter rate);
  Transport's scrub keeps the line when there is room and wraps beneath it when
  there is not, as it does in the window. The defaults, with nothing stored, are `play`,
  `transport`, `livefx`. A stored id the catalogue no longer has (`xypad`) is
  dropped like any unknown one. The list holds at most `MAX_WIDGETS`, enough for every
  fixed widget and every playlist: a stored list is cut there, and the Add dialog adds
  no more ([untrusted-input](untrusted-input.md) REQ-deserialized-state-is-validated-never-cast).
  Each widget is a card with its title in a slim bar;
  content taller or wider than its card scrolls inside the card, never the area.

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
  with the four widgets as its one list, then a **Playlists** group, one row per
  playlist by name; a widget already shown is checked and disabled. **Reset widgets** puts back the defaults after asking.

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
  state (the matrix's open picker) survives, and the bus subscriptions its knobs
  and pickers make are made once, never once per show. A widget nobody has shown
  costs nothing; the matrix's builder is the lazy module its window already loads,
  imported on first show.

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
FixedWidgetId: 'play' | 'transport' | 'livefx' | 'mod'
WidgetId: FixedWidgetId | `list:${string}`      # a playlist's, by its id
WIDGET_SIZES: Record<FixedWidgetId, { cols: number; rows: number }>
widgetSize(id: WidgetId): { cols: number; rows: number }   # a playlist's is PLAYLIST_WIDGET_SIZE
WIDGET_DEFAULTS: readonly WidgetId[]           # ['play', 'transport', 'livefx']
parseWidgets(raw: string | null): WidgetId[]   # unknown / duplicate dropped; bad JSON -> defaults; list:<id> kept by its id's shape
MAX_WIDGETS: number                            # 24 — src/state/limits.ts
readWidgets() / writeWidgets(ids)
unitGrid(w: number, h: number): { cols: number; rows: number }
  # per side: floor((size + WIDGET_GAP) / (unit + WIDGET_GAP)), at least 1 — WIDGET_UNIT_W 64, WIDGET_UNIT_H 96, WIDGET_GAP 8

# src/state/widgets-mode.ts — the boot path's one read, a module of its own so the
# catalogue is not pulled into the entry chunk with it
readWidgetsMode(): boolean / writeWidgetsMode(on: boolean)

# src/ui/components/widget-area.ts (lazy)
createWidgetArea(deps: WidgetAreaDeps): { el: HTMLElement }   # built once, kept for the page's life
WidgetAreaDeps: { engine, bus, bridge }

# Scope
Scope.setPaused(paused: boolean): void         # REQ-a-hidden-scope-does-not-paint

# the matrix's builder gains a testid prefix
buildMatrix(bus, opts?: { testIdPrefix?: string })                  # default 'mod'
```

### Layer touchpoints & ordering

```yaml
scope-panel: the shown mode is the stored one and not a phone (REQ-no-widgets-on-a-phone),
  recomputed on the toggle, on a window resize and on a UI-scale change; a change
  flips a class on the scope row (`widgetsOn`, bottom.module.css), pauses or resumes
  the Scope, and on first show awaits import('./widget-area') (loadSurface, so a
  failed load is reported and retried like every lazy surface)
```

### Data shapes

```yaml
websynth.ui.widgets: 'on'                       # absent = the scope shows
websynth.ui.widgets.layout: JSON array of WidgetId   # absent = WIDGET_DEFAULTS
```

## Visual aids

```
┌wheels┐┌───────────── widget area ─────────────────┐┌ dock ┐
│      ││ ┌Play┐┌Transport────────────┐┌Live FX─ [+] ││      │  [+] [✎]: the column
│      ││ │ ▶  ││ ▶ ⏮ 3.01 Loop Follow││ ◎ FILL  [✎] ││      │
│      ││ │    ││ ▬▬▬▬▬▬▬▬ scrub ▬▬▬▬ ││ DROP        ││      │
│      ││ └────┘└─────────────────────┘└──────── [▦] ││      │  [▦] = back to scope
└──────┘└───────────────────────────────────────────┘└──────┘
```

## Scenarios (BDD)

```gherkin
Scenario: The toggle swaps the scope for the widgets and back (REQ-widgets-replace-the-scope)
  When scope-widgets-toggle is pressed
  Then the scope canvas is hidden and the widget area shows Play, Transport and Live FX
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

Scenario: An overlong stored layout is cut (REQ-the-widget-catalogue, regression #277)
  Given websynth.ui.widgets.layout holds hundreds of different list:<id> entries
  Then the first MAX_WIDGETS are kept and the rest dropped
# pinned by: tests/state/widgets.test.ts

Scenario: A stored XY Pad is dropped (REQ-the-widget-catalogue)
  Given websynth.ui.widgets.layout holds ["xypad","play"]
  Then the area shows Play
# pinned by: tests/ui/widget-area.test.ts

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

Scenario: A phone shows the scope and no toggle, and keeps the stored mode (REQ-no-widgets-on-a-phone)
  Given the widgets were left showing on a wide window
  When the window is narrowed to 390 px
  Then the scope canvas shows, and the toggle, the widget area and the dock are hidden
  When it is widened again
  Then the widgets show
# pinned by: e2e/widgets.spec.ts
```

## Tests & verification

- Unit: `tests/state/widgets.test.ts`, `tests/ui/widget-area.test.ts`,
  `tests/ui/scope-lifecycle.test.ts` (paused) — `npm test`.
- E2E: `e2e/widgets.spec.ts` — `npm run e2e`.
- `npm run bench:perf`: the widgets showing must cost no more at idle than the
  scope does, with a before/after pair.
