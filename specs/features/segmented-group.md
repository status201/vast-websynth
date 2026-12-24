# Segmented group (the one way to build a segmented row)

```yaml
id: segmented-group
status: implemented
version: 1
owner: ui
related:
  - touch-press      # REQ-a-tap-lands-while-other-fingers-hold: every segment presses through onPress
  - testids          # the per-segment ids are the caller's, unchanged by the primitive
  - panel-tabs       # the other strip of choices, deliberately not built on this
  - css-cascade-layers
source:
  - src/ui/components/segmented-group.ts   # SegmentedGroup, the primitive
  - src/ui/components/segmented.ts         # Segmented: a SegmentedGroup bound to one param
  - src/ui/components/sync-section.ts      # MIDI clock OFF / MASTER / SLAVE
  - src/ui/components/perf-settings-modal.ts
  - src/ui/components/export-audio-modal.ts
  - src/ui/components/export-song-modal.ts
  - src/ui/components/record-window.ts
  - src/ui/components/preset-manager-modal.ts  # bank scope
  - src/ui/components/library-manager.ts   # name-clash policy
  - src/ui/components/live-fx.ts           # stutter size
  - src/ui/components/wave-editor.ts       # OSC 1 / OSC 2 tabs
  - src/ui/panels/motion-panel.ts          # the XY lane's X / Y graph view
  - src/ui/panels/song-panel.ts            # the default export format
```

A row of mutually exclusive choices in one well, one of them lit. The app has two
kinds: a **param** switch (`Segmented`, the bus is the truth) and a **local**
choice — a view, a format, a mode held in a closure or in storage. Both are one
primitive, `SegmentedGroup`.

## Background / Why

`Segmented` only ever covered the param case. Every local choice — the export
format, the sync mode, the motion lane's graph view, the stutter size — was
hand-rolled against `segmented.module.css`'s `.root`: about fifteen lines each of
`createElement('button')`, a testid, a loop that moves `.active`, in eleven
places across ten modules (issue #174). The copies had drifted: nine of the eleven
listened for `click`, so under a held chord a tap on them did nothing
([touch-press](touch-press.md) REQ-a-tap-lands-while-other-fingers-hold), and each
repainted its lit segment its own way.

## Requirements

- **REQ-one-primitive-builds-every-segmented-row** — **Every segmented row is a
  `SegmentedGroup`.** `Segmented` is one bound to a param; every other row is one
  driven by its caller. No module builds buttons into `segmented.module.css`'s
  `.root` itself: importing that stylesheet is reserved to the two files above
  and to `draw-wave-button.ts`, which only adds its DRAW decoration to a
  `Segmented`'s existing segment ([wave-editor](wave-editor.md)
  REQ-the-draw-button-opens-the-editor). `tests/ui/segmented-group.test.ts` reads
  the source and fails on another importer.

- **REQ-a-press-lights-its-segment-then-reports** — **A press lights the pressed
  segment, then calls `onSelect(value)`.** At most one segment is lit, marked by
  the global `.active` class. `set(value)` lights a segment *without* calling
  back, which is how a caller repaints from its own state — a song load, a
  status change, a param write from elsewhere. A value no segment carries lights
  none, so a row may start unlit and be painted by the caller's first render. A
  press on the segment that is already lit still reports, so a caller never has
  to special-case it.

- **REQ-the-caller-owns-the-value** — **The group is a view; the caller's state
  is the truth.** The group stores which segment is lit and nothing else. A
  caller whose state may refuse or reshape the choice re-lights from that state
  after `onSelect`: `Segmented` writes the bus, then lights what the bus holds,
  so a clamped value never leaves the wrong segment lit. The sync row paints
  its lit segment *and* the armed look (`armed` class and title) from the
  controller's status; the group exposes the segment for a value (`button`) so
  such per-segment decoration stays the caller's.

- **REQ-a-segment-presses-through-on-press** — **Every segment is wired with
  `onPress`**, dialogs included: a segment is built from the primitive, so it is
  covered by [touch-press](touch-press.md) REQ-a-tap-lands-while-other-fingers-hold
  rather than by that requirement's exception for a dialog's own hand-wired
  buttons. Mouse and keyboard still arrive as `click`; a disabled segment never
  presses (REQ-a-disabled-control-never-presses).

- **REQ-the-caller-names-every-segment** — **Testids are the caller's.** Each
  option carries its own `testId`, and the row its own; the group mints none, so
  every id the hand-rolled rows shipped (`export-audio-fmt-wav`,
  `sync-mode-master`, `perf-mode-auto`, `motion-view-x`, …) is unchanged and the
  e2e suite anchors on the same names. `Segmented` keeps minting
  `seg-<paramId>[-<idx>]` ([testids](testids.md)).

- **REQ-a-tab-row-says-it-is-tabs** — **A row that switches pages says so.** With
  `tablist: true` the row is `role="tablist"`, each segment `role="tab"`, and
  `aria-selected` follows the lit segment. The wave editor's OSC 1 / OSC 2 row is
  the one user; every other row is a choice, not a page switch, and carries no
  role.

## Technical design

### Contract / public interface

```ts
// src/ui/components/segmented-group.ts
export interface SegmentOption<T> {
  value: T;
  label: string;      // the text, or the tooltip + aria-label when `icon` is given
  testId?: string;
  title?: string;
  icon?: string;      // inline SVG markup; the row then takes the `.icons` metrics
}
export interface SegmentedGroupOptions<T> {
  options: readonly SegmentOption<T>[];
  onSelect: (value: T, e: MouseEvent) => void;
  value?: T;          // lit at construction; none if omitted or matched by no option
  className?: string; // extra class(es) on the row, after `.root`
  testId?: string;
  tablist?: boolean;  // REQ-a-tab-row-says-it-is-tabs
}
export class SegmentedGroup<T> {
  readonly el: HTMLElement;                       // the row; segments are its children, in option order
  readonly buttons: readonly HTMLButtonElement[]; // in option order
  get value(): T | undefined;                     // the lit segment's value
  set(value: T): void;                            // light it; never calls onSelect
  button(value: T): HTMLButtonElement | undefined;
}
```

Values are compared with `===`, so `T` is a string union or an index.

`Segmented(bus, paramId, labels, icons?)` keeps its signature and its
`setDisabled` / `showOnly` / `destroy`. Its options are `{ value: idx, label,
testId: seg-<paramId>-<idx>, icon }`; its `onSelect` is `bus.set` followed by
`set(round(bus.get(paramId)))`; its bus subscription calls `set`.

### Layer touchpoints & ordering

The segments are the row's children in option order, which `draw-wave-button.ts`
relies on (`wave.children[DRAW_WAVE]`). Styling stays `segmented.module.css` in
the `controls` layer; a caller's `className` decorates the row from its own,
higher layer (`record-window`'s `.fmt`, `live-fx`'s `.stutterSize`).

**Not `PanelTabs`.** Its strip *is* a panel header: the tabs wear the
panel-title look, carry a lamp span and fill their half of the header
([panel-tabs](panel-tabs.md) REQ-the-strip-replaces-the-title), none of which is a
segmented well. Sharing the primitive would mean unstyling it, so the two stay
apart.

### Persistence

None. The group holds only which segment is lit; what the choice means and where
it is kept is the caller's (a param, `localStorage`, a closure).

## Scenarios (BDD)

```gherkin
Scenario: A press lights its segment and reports it (REQ-a-press-lights-its-segment-then-reports)
  Given a group of WAV / MP3 with WAV lit
  When MP3 is pressed
  Then MP3 is the only lit segment and onSelect was called once with "mp3"
# pinned by: tests/ui/segmented-group.test.ts

Scenario: set() repaints without calling back (REQ-a-press-lights-its-segment-then-reports)
  Given a group with no value
  Then no segment is lit
  When the caller sets "mp3"
  Then MP3 is lit and onSelect was not called
# pinned by: tests/ui/segmented-group.test.ts

Scenario: A refused param write leaves the bus's value lit (REQ-the-caller-owns-the-value)
  Given a Segmented with more labels than its param's range
  When a segment past the range is pressed
  Then the segment for the clamped value the bus holds is the lit one
# pinned by: tests/ui/segmented.test.ts

Scenario: A segment presses under a held chord (REQ-a-segment-presses-through-on-press)
  Given a group in a dialog and a touch held elsewhere on the page
  When a second finger taps a segment and lifts inside it
  Then onSelect is called once
# pinned by: tests/ui/segmented-group.test.ts

Scenario: The shipped testids survive (REQ-the-caller-names-every-segment)
  Given the Song panel, the export dialogs, the record window and the preset manager
  Then their format, scope and policy segments carry the ids they had before the primitive
# pinned by: the existing e2e and unit suites, unchanged

Scenario: The wave editor's row is a tablist (REQ-a-tab-row-says-it-is-tabs)
  Given a group built with tablist
  When the second tab is set
  Then the row has role tablist, each segment role tab, and only the second is aria-selected
# pinned by: tests/ui/segmented-group.test.ts

Scenario: No module hand-rolls a segmented row (REQ-one-primitive-builds-every-segmented-row)
  Given every .ts file under src/ui
  Then only segmented-group.ts, segmented.ts and draw-wave-button.ts import segmented.module.css
# pinned by: tests/ui/segmented-group.test.ts
```

## Tests & verification

- Unit: `tests/ui/segmented-group.test.ts`, `tests/ui/segmented.test.ts` — `npm test`
- E2E: every spec that presses a format, sync, perf or policy segment by testid — `npm run e2e`
- Typecheck: `npm run typecheck`
