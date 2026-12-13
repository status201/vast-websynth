# Shortcut dock

```yaml
id: shortcut-dock
status: implemented
version: 2
owner: core
related:
  - floating-window     # REQ-one-controller-many-doors: a window shortcut is one more door
  - scope               # the dock takes its width out of the scope row
  - widget-area         # same edit mode, same Add dialog
  - vu-meter            # the EQ page's meter takes the dock's width
  - transport-window
  - live-fx-window
  - mod-matrix
  - xy-pad
  - record-window       # the Record shortcut lights like the Song panel's Record button
  - song-mode           # a song shortcut loads through the Song panel's one load path
  - presets             # a sound shortcut picks through the header's one picker
  - unsaved-changes     # a song shortcut asks before replacing unsaved work
  - storage-keys
  - touch-press
  - iconography
  - toast
source:
  - src/state/dock.ts                      # the catalogue, the validator, the stored layout
  - src/state/dock-boot.ts                 # the key, the defaults, the boot-time column reserve
  - src/ui/components/dock.ts              # the tiles, edit mode, reorder, remove
  - src/ui/components/dock-picker.ts       # the "Add a shortcut" dialog, loaded on first +
  - src/ui/components/chip-reorder.ts      # the drag, with `axis: 'y'` for a column-major grid
  - src/ui/components/tile-board.ts        # the board: order, edit mode, ✕, Undo — shared with widgets and playlists
  - src/ui/styles/dock.module.css
  - src/ui/shell/bottom.ts                 # mounts the dock at the scope row's right end
  - src/ui/ui-bridge.ts                    # loadSong / pickPreset seams
```

## Background / Why

The tools a player reaches for mid-performance — the TRANSPORT, LIVE FX, MOD and
XY Pad windows, a lane mute, a favourite song or sound — sit on the Song tab or
behind the header's dropdowns, so getting to one means leaving the tab you are
playing on (issue #195). The dock is a strip of one-tap shortcuts at the right
end of the scope row, which is on screen whatever tab is open. Which shortcuts
it holds, and in what order, is the player's choice; it ships with three.

It is a set of **doors**, not a second copy of anything: a window shortcut toggles
the same window as the Song panel's launcher ([floating-window](floating-window.md)
REQ-one-controller-many-doors), a song loads through the Song panel's load path
and a sound through the header's picker. A shortcut owns no state of its own.

## Requirements

- **REQ-the-dock-sits-at-the-scope-rows-right-end** — The dock is the third
  column of the scope row (`wheels | scope | dock`), as tall as the row: it follows
  the scope's resize handle and the spare height a tall screen gives the row
  ([scope](scope.md) REQ-a-scope-resize-handle). Its width is what its tiles need,
  taken from the scope, up to half the row; past that the tiles scroll sideways
  inside the dock. The scope re-measures through its own observer, so its stereo
  layout follows the narrower canvas without a change of its own. The dock's code
  is not on the boot path: it loads once the first paint is out of the way
  ([runtime-performance](runtime-performance.md) REQ-boot-cost-matches-the-request),
  and until it lands its column already holds the stored layout's width, so the
  scope does not shift when the tiles appear.

- **REQ-tiles-fill-three-rows-column-by-column** — Tiles sit in a grid of three
  rows filled column by column, so the dock grows one column per three shortcuts.
  Every tile shows its icon ([iconography](iconography.md)), and its label below
  the icon when the tile is tall enough to read it (44 px); a shorter tile keeps
  the label as its `title` and `aria-label` only.

- **REQ-the-dock-header-holds-add-and-edit** — A thin header strip on top of the
  dock holds two icon buttons: **+** (`dock-add`, `UI_ICONS.plus`) and **edit**
  (`dock-edit`, `UI_ICONS.edit`). The + is always there, in and out of edit mode,
  so the dock explains that it is customisable with one button; an empty dock is
  just the header.

- **REQ-the-catalogue** — Every shortcut is one entry of a closed catalogue,
  named by a stable id:

  | Id | Label | Icon | Press | Lit while |
  | --- | --- | --- | --- | --- |
  | `win:transport` | Transport | `transport` | toggle the TRANSPORT window | the window is open |
  | `win:mod` | Mod | `matrix` | toggle the MOD matrix window | the window is open |
  | `win:livefx` | Live FX | `bolt` | toggle the LIVE FX window | the window is open |
  | `win:xypad` | XY Pad | `crosshair` | toggle the XY Pad window | the window is open |
  | `act:record` | Record | `record` | toggle the RECORD window (`UiBridge.toggleRecordWindow`) | a take is being captured |
  | `act:play` | Play | `play` | the header's Play/Stop (`UiBridge.toggleTransport`) | the transport runs |
  | `mute:seq` · `mute:drum` · `mute:sampler` · `mute:motion` | Seq · Drums · Sampler · Motion | `muted` | flip `<lane>.mute` | the lane is muted |
  | `song:<name>` | the name | `note` | load the song (`UiBridge.loadSong`) | — |
  | `sound:<name>` | the name | `waveBurst` | pick the sound (`UiBridge.pickPreset`) | — |
  | `list:<id>` | the playlist's name, on its colour | `playlist` | show that playlist ([playlist](playlist.md) REQ-the-doors-onto-a-playlist) | the playlist is engaged |

  A window tile toggles its window through the app's one controller, so it and
  every other door light together. Record lights on capture, not on an open
  window, for the reason the Song panel's Record button does ([record-window](record-window.md)
  REQ-the-launcher-shows-capture-state).

- **REQ-a-mute-shortcut-is-tap-only** — A mute tile toggles on press and stays
  where it was left. It does **not** take [mute-hold](mute-hold.md)'s hold-to-drop-out
  gesture: the lane cards keep that; the dock's mute is a plain switch.

- **REQ-the-defaults-are-three-windows** — With nothing stored the dock holds
  `win:transport`, `win:mod`, `win:livefx`, in that order.

- **REQ-the-layout-is-stored-per-device** — The ordered list of ids is the whole
  stored state (`websynth.ui.dock`). It is a device preference, like the scope
  height: never in a song or preset. Read back, it is validated
  ([untrusted-input](untrusted-input.md) REQ-deserialized-state-is-validated-never-cast): not an
  array, or not JSON, reads as the defaults; an unknown id, a duplicate, a name
  over `MAX_NAME_CHARS` or anything past `DOCK_MAX_TILES` is dropped. An empty
  array is a valid layout (the player removed everything) and stays empty.

- **REQ-the-add-dialog-lists-the-catalogue** — **+** opens a "Add a shortcut"
  dialog ([dialog](dialog.md); loaded on first use, never at boot). Four tabs:
  **Controls** (the windows, Record, Play, the four mutes), **Songs** (your songs,
  then the demos), **Sounds** (your sounds, then the factory bank) and
  **Playlists** (each playlist by name). A row
  already on the dock is shown checked and disabled; pressing any other row adds
  it to the end of the dock and checks it, and the dialog stays open so several
  can be added in one visit. A removed default is just an unchecked row, which is
  how it is restored. The footer's **Reset dock** asks first, then puts back the
  three defaults.

- **REQ-edit-mode-moves-and-removes** — **edit** toggles edit mode. While it is on:
  the button shows `UI_ICONS.check` and is lit, every tile wears a dashed outline
  and a ✕ badge (`dock-remove-<id>`), a press on a tile does nothing, and a drag
  past the shared 6 px slop moves the tile (`attachChipReorder` with `axis: 'y'`:
  in a column-major grid the next slot is below, so the drop's half is decided
  on Y). A tap on edit again ends it. Edit mode is not stored.
  This is a mode, which [ADR-014](../decisions/adr-014-dont-make-me-think.md)
  law 2 discourages. It is kept because the issue asks for it and the precedent is
  the phone home screen's (law 4), and law 5 is met: the lit button, the outlines
  and the badges make the mode visible on every tile.

- **REQ-a-removal-can-be-undone** — ✕ (or Delete/Backspace on a focused tile in
  edit mode) removes the tile and shows a toast naming it with **Undo**
  ([toast](toast.md)), which puts it back at the same place (law 3). An Undo
  that would take the dock past `DOCK_MAX_TILES` — the space was filled in the
  meantime — puts nothing back and says the dock is full, rather than show a tile
  the stored layout would silently drop. The `write` an Undo makes names the tile
  it put back (`write(ids, restored)`), so an owner that keeps more than an id per
  tile — a playlist entry's passes — can put that back too.

- **REQ-a-board-taken-down-leaves-nothing-behind** — An owner may take its
  `TileBoard` down (`destroy()`) and build another on the same container, as the
  playlist window does for each playlist it shows. Taking it down **ends its edit
  mode** first, so the owner's edit button and the container's dashed outline go
  with it. A removal's Undo pressed after that still writes its order through the
  old board's `write` — the owner decides where it lands — but **builds nothing**:
  the container is another board's now.

- **REQ-a-dead-shortcut-offers-its-removal** — A song or sound shortcut whose name
  no longer resolves — no stored slot and no demo by that name; no stored or
  factory sound — is drawn dimmed, with a `title` saying it is no longer saved. It
  is checked when the dock renders and again on every press, so a slot deleted in
  the meantime is caught at the press. A press on a dead tile does not load
  anything: it asks whether to remove the shortcut (**Remove** / **Keep**), and
  Remove takes the same path as ✕, toast and Undo included.

- **REQ-the-dock-hides-on-a-phone** — Below the phone breakpoint (`isPhone()`,
  767 px) the scope row has no width to spare, so the dock is not shown and the
  scope takes its column; there are no widgets there either
  ([widget-area](widget-area.md) REQ-no-widgets-on-a-phone). It is CSS only: the
  dock is still built, so a window widened past the breakpoint shows it as it was.

- **REQ-a-shortcut-presses-under-a-held-chord** — Every tile, ✕ and header button
  is wired with `onPress()` ([touch-press](touch-press.md)), so a tap lands while
  the other hand holds a chord.

- **REQ-the-dock-carries-a-help-badge** — The dock carries an info badge (topic
  `dock`): what a shortcut is, the +, edit mode, and that the layout belongs to this
  device.

### Gesture inventory

| Gesture | Target | Outcome | Precedent |
| --- | --- | --- | --- |
| tap / click | tile | the catalogue's press | a launcher on any phone dock |
| tap / click | tile, edit mode | nothing | phone home screen, jiggle mode |
| tap / click | dead tile | ask to remove it | — (a missing link elsewhere just fails; this offers the fix) |
| drag | tile | nothing — the page keeps its scroll | — |
| drag | tile, edit mode | move it | phone home screen |
| tap | ✕ badge (edit mode) | remove, with Undo | phone home screen |
| tap | + | the Add dialog | — |
| tap | edit | edit mode on / off | phone home screen |
| long-press | tile | — (would hide a mode inside a press, law 1) | — |
| double-tap | tile | — (a second toggle would undo the first) | — |
| wheel | dock | scrolls the tiles sideways when they overflow; never a value | — |
| Enter / Space | focused tile | the press (outside edit mode) | every button |
| Delete / ⌫ | focused tile, edit mode | remove, with Undo | — |
| ← ↑ / → ↓ | focused tile, edit mode | move one place earlier / later | — |

A focused tile consumes only the keys it handles, and only in edit mode — each is
`preventDefault` + `stopPropagation`, as a focused knob's are
([knob-keyboard-access](knob-keyboard-access.md)), so an arrow moving a tile never
also moves the step selection.

## Technical design

### Contract / public interface

```yaml
# src/state/dock-boot.ts — the boot path's reads, a module of its own so the
# validator is not pulled into the entry chunk with them (re-exported by dock.ts)
DOCK_KEY: 'websynth.ui.dock'
DOCK_DEFAULTS: readonly DockId[]     # ['win:transport', 'win:mod', 'win:livefx']
storedDockCount(): number            # unvalidated guess, for the column reserve

# src/state/dock.ts — pure, no DOM
DockId: string                       # 'win:transport' | … | 'song:<name>' | 'sound:<name>' | 'list:<id>'
DOCK_FIXED: readonly DockId[]        # the catalogue's closed part, in the Add dialog's order
DOCK_MAX_TILES: number               # 24 — src/state/limits.ts
parseDock(raw: string | null): DockId[]   # the validator (REQ-the-layout-is-stored-per-device)
readDock(): DockId[]
writeDock(ids: readonly DockId[]): void
dockKind(id): 'win' | 'act' | 'mute' | 'song' | 'sound' | 'list'
dockName(id): string                 # the part after the colon

# src/ui/components/dock.ts
createDock(deps: DockDeps): { el: HTMLElement; board: TileBoard<DockId> }   # board: src/ui/components/tile-board.ts

# src/ui/components/tile-board.ts
TileBoardOptions.write(ids, restored?: Id): void   # restored: the tile an Undo put back (REQ-a-removal-can-be-undone)
TileBoard.destroy(): void            # ends edit mode; a later Undo writes, builds nothing (REQ-a-board-taken-down-leaves-nothing-behind)
DockDeps:
  bus: ParamBus
  engine: StudioApi                  # clock.onStart/onStop, recorder.onPhase
  bridge: UiBridge                   # toggleTransport, toggleRecordWindow, loadSong, pickPreset
  windows: AppWindows                # floating-window.md REQ-one-controller-many-doors
  songExists(name): boolean          # Song.hasSlot || isDemoName
  soundExists(name): boolean         # Presets.list() holds it

# UiBridge seams (late-bound, like toggleRecordWindow)
UiBridge.loadSong(name: string): Promise<void>   # the Song panel's Load path; asks about unsaved work
UiBridge.pickPreset(name: string): void          # the header's picker

# src/ui/components/chip-reorder.ts
ChipReorderOptions.axis?: 'x' | 'y'  # default 'x'; which half of the chip under the pointer decides before/after
```

### Layer touchpoints & ordering

```yaml
app.ts: createAppWindows -> header (binds bridge.pickPreset) -> pattern row (Song
  panel binds bridge.loadSong, bridge.toggleRecordWindow) -> bottom (reserves the
  column from storedDockCount(); after the first paint, whenIdle -> import('./dock')
  through loadSurface -> createDock into it)
dock lit state: subscribed ONCE per source when the dock is built — each window's
  onChange, clock.onStart/onStop, recorder.onPhase, the four <lane>.mute params —
  and repainted onto whichever tiles are present; a re-render never adds a
  listener (runtime-performance.md)
render: on build, on add/remove/move/reset; never per frame
```

### Data shapes

```yaml
websynth.ui.dock: JSON array of DockId   # absent = DOCK_DEFAULTS; [] = an empty dock
```

### Persistence

The layout only (above). Edit mode, the Add dialog's tab and whether a dead tile
was offered for removal are not stored.

## Visual aids

```
scope row, desktop:
┌wheels┐┌──────────── scope ─────────────┐┌ dock ──────────┐
│P O M ││ Mono                  Spectrum │ │          [+][✎]│  header
│      ││                                │ │ [TRN] [XY ]    │
│      ││   ~~~~~~~~                     │ │ [MOD] [SEQ]    │  3 rows, filled
│      ││                                │ │ [LFX]          │  column by column
└──────┘└────────────────────────────────┘└────────────────┘
edit mode: [+][✓] — tiles dashed, each with a ✕ in its corner
```

## Scenarios (BDD)

```gherkin
Scenario: A fresh device shows the three default shortcuts (REQ-the-defaults-are-three-windows)
  Given nothing stored under websynth.ui.dock
  Then the dock holds Transport, Mod and Live FX, in that order
# pinned by: tests/ui/dock.test.ts, e2e/dock.spec.ts

Scenario: A window shortcut and the Song panel's launcher toggle one window (REQ-the-catalogue)
  When the Transport shortcut is pressed
  Then the transport-window is open, and both the tile and transport-open are lit
  When transport-open is pressed
  Then the window is closed and neither is lit
# pinned by: tests/ui/dock.test.ts, e2e/dock.spec.ts

Scenario: A mute shortcut is a plain switch (REQ-a-mute-shortcut-is-tap-only)
  Given a Drums mute shortcut
  When it is pressed and held, then released
  Then drum.mute is 1 and the tile is lit
  When it is pressed again
  Then drum.mute is 0
# pinned by: tests/ui/dock.test.ts

Scenario: The stored layout is validated (REQ-the-layout-is-stored-per-device)
  Given websynth.ui.dock holds ["win:mod","bogus","win:mod","song:A",<a 60-char song id>]
  Then the dock reads ["win:mod","song:A"]
  And unparseable JSON reads as the defaults, and [] reads as an empty dock
# pinned by: tests/state/dock.test.ts

Scenario: Adding from the dialog appends and survives a reload (REQ-the-add-dialog-lists-the-catalogue)
  When the player presses +, opens Controls and presses XY Pad
  Then the XY Pad row is checked and the dock ends with the XY Pad tile
  And after a reload the dock still ends with it
# pinned by: tests/ui/dock-picker.test.ts, e2e/dock.spec.ts

Scenario: A removed default is restored from the dialog (REQ-the-add-dialog-lists-the-catalogue)
  Given Mod was removed
  Then the Add dialog's Mod row is unchecked, and pressing it puts Mod back
# pinned by: tests/ui/dock-picker.test.ts

Scenario: Edit mode moves a tile by dragging (REQ-edit-mode-moves-and-removes)
  Given edit mode is on and the dock is Transport, Mod, Live FX
  When Transport is dragged onto the lower half of Live FX
  Then the dock reads Mod, Live FX, Transport, and no window opened
# pinned by: tests/ui/dock.test.ts, e2e/dock.spec.ts

Scenario: A press in edit mode does nothing (REQ-edit-mode-moves-and-removes)
  Given edit mode is on
  When the Transport tile is pressed
  Then no window opens
# pinned by: tests/ui/dock.test.ts

Scenario: A removal is undone from its toast (REQ-a-removal-can-be-undone)
  Given edit mode is on
  When Mod's ✕ is pressed
  Then Mod is gone and a toast offers Undo
  When Undo is pressed
  Then Mod is back in its old place
# pinned by: tests/ui/dock.test.ts

Scenario: A board taken down ends edit mode and builds nothing more (REQ-a-board-taken-down-leaves-nothing-behind, regression)
  Given a board in edit mode, one of its tiles just removed
  When the board is taken down and its removal's Undo is pressed
  Then its owner was told edit mode ended
  And the Undo's order was written, naming the tile it put back
  And no tile was built into the container
# pinned by: tests/ui/tile-board.test.ts

Scenario: A dead song shortcut offers its removal (REQ-a-dead-shortcut-offers-its-removal)
  Given a song shortcut whose slot was deleted
  Then its tile is dimmed
  When it is pressed
  Then nothing loads and a dialog asks to remove it
  When Remove is chosen
  Then the tile is gone and a toast offers Undo
# pinned by: tests/ui/dock.test.ts

Scenario: A song shortcut loads through the Song panel (REQ-the-catalogue)
  Given a saved song "Night Drive" with a shortcut
  When the shortcut is pressed
  Then UiBridge.loadSong receives "Night Drive"
# pinned by: tests/ui/dock.test.ts, e2e/dock.spec.ts

Scenario: The dock is hidden on a phone (REQ-the-dock-hides-on-a-phone)
  Given a 390 px wide viewport and the scope showing
  Then the dock is not displayed
# pinned by: e2e/dock.spec.ts

Scenario: A shortcut presses under a held chord (REQ-a-shortcut-presses-under-a-held-chord)
  Given one finger holding a key on the keyboard
  When a second finger taps the Transport shortcut
  Then the transport-window opens
# pinned by: e2e/multi-touch.spec.ts
```

## Tests & verification

- Unit: `tests/state/dock.test.ts` (the validator, the defaults),
  `tests/ui/dock.test.ts` (tiles, lit state, edit mode, remove/undo, dead tiles),
  `tests/ui/dock-picker.test.ts` (the Add dialog), `tests/ui/tile-board.test.ts`
  (the Undo's `restored`, a board taken down) — `npm test`.
- E2E: `e2e/dock.spec.ts`, `e2e/multi-touch.spec.ts` — `npm run e2e`.
- `npm run build && npm run check:bundle`: neither the dock nor its Add dialog
  is in the entry chunk; only the layout read that reserves the column is.
