# Playlist

```yaml
id: playlist
status: implemented
version: 2
owner: core
related:
  - playlist-playback    # what Play, Next and the transitions do; this spec is the model and the surfaces
  - floating-window      # REQ-one-controller-many-doors: the window and its doors
  - shortcut-dock        # a playlist shortcut is a dock tile
  - widget-area          # a playlist widget is a card
  - song-mode            # an entry loads through the Song panel's load path
  - demo-library
  - storage-keys
  - untrusted-input      # the stored playlists are validated on read
  - ui-themes            # the eight playlist colours are tokens
  - touch-press
  - toast
  - dialog
source:
  - src/state/playlists.ts                    # the model, the validator, the store
  - src/ui/playlist/playlist-window.ts        # the window and its controller
  - src/ui/playlist/playlist-view.ts          # the content, built for the window and for a widget
  - src/ui/playlist/playlist-doors.ts         # the controller the doors share, at boot
  - src/ui/playlist/playlist-runtime.ts       # the one store and player every view shares
  - src/ui/playlist/playlist-widget.ts        # the compact view on a widget card
  - src/ui/styles/playlist.module.css
  - src/state/dock.ts                         # `list:<id>` in the catalogue
  - src/state/widgets.ts                      # `list:<id>` in WidgetId
  - src/ui/components/dock.ts                 # the `list:<id>` tile
  - src/ui/components/widget-area.ts          # the `list:<id>` widget
  - src/ui/components/dock-picker.ts          # the Playlists tab, the Add songs dialog
  - src/ui/panels/song-panel.ts               # the `playlist-open` door
  - src/ui/onboarding/help-content.ts         # the `playlist` help topic
```

## Background / Why

A player performing a set moves from one song to the next by hand: open the Song
tab, pick the next song, press Load, and the song changes at whatever moment the
click landed (issue #212). A **playlist** is an ordered list of saved songs and
demos with its own transport: Play, Stop, Previous, Next, Shuffle and Repeat, and a
transition from one song into the next. A player may keep several, each named and
coloured, so the set for Friday and the warm-up list stay apart and can be told
apart at a glance on the dock.

This spec is the model and the surfaces that show it: a floating window, a dock
shortcut and a widget. What a press *does* — when a song changes, the
transitions, the unsaved-work question — is [playlist-playback](playlist-playback.md).

## Requirements

- **REQ-a-playlist-is-named-coloured-songs** — A playlist has an id, a name (at most
  `MAX_NAME_CHARS`), one of eight colours, its entries in order, and its play
  settings: Shuffle (on/off), Repeat (`off` · `all` · `one`) and its transition
  ([playlist-playback](playlist-playback.md) REQ-three-transitions). An entry is
  a song reference and its **passes**, how many times the song plays through
  before the playlist moves on (1 to `MAX_PLAYLIST_PASSES`, default 1). A
  reference names its source, a stored slot or a demo, as well as the name, so
  an entry never has to ask which of two same-named songs it means
  ([song-mode](song-mode.md) REQ-one-name-two-songs-ask). A song is in a playlist
  at most once; passes say how often it plays.

- **REQ-playlists-are-stored-per-device** — The playlists are one stored value,
  `websynth.playlists`, beside the song slots they name. On read it is validated
  ([untrusted-input](untrusted-input.md) REQ-deserialized-state-is-validated-never-cast):
  not JSON or not an array reads as no playlists; a playlist with no valid id or a
  duplicate id is dropped; a name is trimmed and cut to `MAX_NAME_CHARS` (a blank
  one becomes "Playlist"); an unknown colour becomes the first; an invalid entry, a
  duplicate entry, or anything past `MAX_PLAYLISTS` / `MAX_PLAYLIST_ENTRIES` is
  dropped; passes are clamped. What is playing, the shuffled order and which
  playlist is engaged are not stored. Factory reset clears them with every other
  `websynth.*` key.

- **REQ-one-store-every-view** — Every view of the playlists — the window, each
  widget, each dock tile — reads one store and listens to it. A change made in one
  (a rename, a colour, a reorder, a removal) repaints the others in the same turn;
  none keeps a copy.

- **REQ-the-playlist-window** — A floating window (`playlist-window`,
  [floating-window](floating-window.md)) shows one playlist at a time:
  - **Top row**: a picker of the playlists (`playlist-pick`), **New**
    (`playlist-new`, asks a name), **Rename** (`playlist-rename`), **Delete**
    (`playlist-delete`, asks first, then a toast with Undo), and the eight colour
    swatches (`playlist-color-<n>`, a [segmented group](segmented-group.md)).
  - **Transport row**: Previous (`playlist-prev`), Play/Stop (`playlist-play`),
    Next (`playlist-next`), Shuffle (`playlist-shuffle`, a switch) and Repeat
    (`playlist-repeat-off` · `-all` · `-one`).
  - **Transition row**: Cut / Sweep / Fade (`playlist-transition-<kind>`) and the
    bars it takes, 1 · 2 · 4 · 8 (`playlist-bars-<n>`), both segmented groups; the
    bars are hidden for Cut.
  - **The list**: one row per entry (`playlist-row-<key>`), showing its number in the
    list (the MIDI program that selects it,
    [midi-program-change](midi-program-change.md)), the name, its
    source as a small tag (`demo`), and its passes: `× N` between − and +
    (`playlist-passes-<key>-dec` / `-inc`), which also steps on the wheel, up for
    one more ([wheel-steps](wheel-steps.md)).
    The entry playing is lit, carries `aria-current`, and shows the passes left,
    repainted on each bar line as it is heard and alone (`PlaylistPlayer.onBar`:
    a full paint reads each slot row's storage, so it never runs per bar);
    every row's `data-state` is `playing`, `next` or empty. A dead entry
    (REQ-a-dead-entry-is-dimmed-and-skipped) is dimmed.
  - **Footer**: **Add songs** (`playlist-add`), the list's edit toggle
    (`playlist-edit`), **Clear** (`playlist-clear`, asks first, then Undo).
  With no playlist stored, the window shows one line and a **New playlist** button
  in place of the rows.

- **REQ-the-list-is-a-tile-board** — The list is a [tile board](shortcut-dock.md)
  (`TileBoard`, `axis: 'y'`), so it arranges exactly as the dock does: edit toggles
  a mode in which a row wears a ✕ (`playlist-remove-<key>`), drags to a new place
  past the shared slop, and takes Delete/⌫ and the arrows; a removal shows a toast
  with Undo, which puts the entry back as it was — its passes with it — into the
  playlist it left, even once the window shows another. Showing another playlist
  ends edit mode. Outside edit mode a tap on a row plays that entry
  ([playlist-playback](playlist-playback.md) REQ-a-row-tap-plays-that-song).

- **REQ-add-songs-lists-songs-and-demos** — **Add songs** opens the board picker
  the dock uses ([shortcut-dock](shortcut-dock.md)
  REQ-the-add-dialog-lists-the-catalogue): one list, **Your songs** then
  **Demos**. A song already in the playlist is checked and disabled; any other row
  appends it with one pass, and the dialog stays open so a set is built in one
  visit. A playlist at `MAX_PLAYLIST_ENTRIES` says so and adds nothing. There is
  no Reset: an empty list is Clear's job.

- **REQ-a-dead-entry-is-dimmed-and-skipped** — An entry whose slot was deleted, or
  whose demo no longer ships, is dimmed with a `title` saying it is no longer
  there. It stays in the list (the player may restore the song); playback steps
  over it ([playlist-playback](playlist-playback.md)
  REQ-playback-steps-over-what-will-not-load).

- **REQ-the-doors-onto-a-playlist** — The window has one controller
  ([floating-window](floating-window.md) REQ-one-controller-many-doors) and three
  kinds of door:
  - **PLAYLIST** in the Song panel's Song row (`playlist-open`), which toggles the
    window on the playlist it last showed;
  - a **dock shortcut** `list:<id>` (REQ-a-playlist-shortcut-and-widget), which
    shows *its* playlist: closed, it opens on it; open on another playlist, it
    switches to it; open on it, it closes;
  - nothing else opens it; a widget is not a door.
  A door is lit while the window is open. Which playlist the window last showed is
  remembered for the session only.

- **REQ-a-playlist-shortcut-and-widget** — A playlist reaches the dock and the
  widget area as `list:<id>`; the Add dialogs gain a **Playlists** list, one row
  per playlist by name, so the playlist is chosen before it is added.
  - The **dock tile** (`dock-tile-list:<id>`) shows the playlist's name and the
    `playlist` icon on its colour, and is lit while that playlist is engaged. Lit
    keeps the colour's bed and adds a ring and glow in it; the switch's own on bed
    would hide which playlist plays, and no ink reads on a full-strength colour in
    every theme.
  - The **widget** (`widget-list:<id>`, 4 × 2 units) is the same content as the
    window, compact: the playing song and its passes, the transport row, and the
    list, with every testid under `playlistwd-<id>`. Its card is the playlist's
    colour. Picker, rename, colour, delete and the transition are the window's.
  - A deleted playlist leaves a dead tile and an empty widget, dimmed and saying
    so; the tile offers its removal as a dead song shortcut does
    ([shortcut-dock](shortcut-dock.md) REQ-a-dead-shortcut-offers-its-removal).

- **REQ-a-playlist-colour-is-a-theme-token** — The eight colours are tokens,
  `--playlist-1` … `--playlist-8`, derived in `theme.css` from role tokens every
  theme already sets, so every theme recolours them with no file of its own
  ([ui-themes](ui-themes.md)). A coloured bed is the colour mixed into the panel
  (`color-mix(in srgb, var(--playlist-N) 30%, var(--panel-flat))`) under `--text`,
  so a name reads on it in every theme at that theme's body contrast; 35% fell
  under it in two themes. Only the index is stored.

- **REQ-every-playlist-control-presses-under-a-chord** — Every button, row,
  swatch and stepper is wired with `onPress()` ([touch-press](touch-press.md)), so
  Next lands while the other hand holds a chord.

- **REQ-the-window-carries-a-help-badge** — The window's door in the Song row
  (`playlist-open`) carries an info badge (topic `playlist`), as the dock's own
  does: what a playlist is, passes, the transitions, that a song changes on its
  last bar line, that a loop holds it, and that playlists belong to this device.

### Gesture inventory

| Gesture | Target | Outcome | Precedent |
| --- | --- | --- | --- |
| tap | Play/Stop · Prev · Next | [playlist-playback](playlist-playback.md) | a media player |
| tap | a row | play that song | a media player's queue |
| tap | a row, edit mode | nothing | the dock |
| drag | a row, edit mode | move it | the dock, a phone's queue |
| tap | ✕ (edit mode) · Delete/⌫ on a focused row | remove, with Undo | the dock |
| ← ↑ / → ↓ | focused row, edit mode | move it one place | the dock |
| tap − / + · wheel down / up | passes | ± one pass, 1 to `MAX_PLAYLIST_PASSES` | [wheel-steps](wheel-steps.md) |
| tap | a colour swatch | recolour the playlist | — |
| tap | Shuffle · Repeat · a transition | set it; nothing plays | a media player |
| long-press · double-tap | anywhere | — (nothing hidden behind a press, ADR-014 law 1) | — |

## Technical design

### Contract / public interface

```yaml
# src/state/playlists.ts — pure, no DOM
SongRef: { kind: 'slot' | 'demo'; name: string }
PlaylistEntry: { ref: SongRef; passes: number }
Playlist: { id; name; color: 0..7; entries: PlaylistEntry[]; shuffle: boolean; repeat: 'off'|'all'|'one'; transition: Transition }
Transition: { kind: 'cut' | 'sweep' | 'fade'; bars: number }   # playlist-playback.md
PLAYLISTS_KEY: 'websynth.playlists'
PLAYLIST_COLORS: 8
parsePlaylists(raw: string | null): Playlist[]   # REQ-playlists-are-stored-per-device
entryKey(ref): string                            # 'slot:<name>' | 'demo:<name>' — a row's id
newPlaylist(name, existing): Playlist            # a fresh id, the next unused colour
playlistColorVar(color): string                  # 'var(--playlist-<color+1>)'
PlaylistStore:                                   # REQ-one-store-every-view
  all(): readonly Playlist[]
  get(id): Playlist | undefined
  update(id, fn: (p) => Playlist): void          # validated, written, listeners told
  add(p): boolean                                # false at MAX_PLAYLISTS
  remove(id): void
  restore(p, at): void                           # a Delete's Undo, at its old place
  onChange(cb): () => void
createPlaylistStore(read?, write?): PlaylistStore  # reads once, writes on every change

# src/state/dock.ts, src/state/widgets.ts
playlistShortcut(id): DockId                     # 'list:<id>'
playlistWidget(id): WidgetId                     # 'list:<id>'
widgetSize(id): { cols; rows }                   # PLAYLIST_WIDGET_SIZE (4 × 2) for a playlist

# src/ui/playlist/playlist-doors.ts — at boot, a few hundred bytes
PlaylistDoors:
  win: WindowController                          # REQ-the-doors-onto-a-playlist
  show(id: string): Promise<void>                # a dock tile's press
  shownId(): string | null
```

### Layer touchpoints & ordering

```yaml
app: createAppWindows builds PlaylistDoors with the other shared windows; the store, the
  view and the player (playlist-playback.md) load with the first door, widget or tile press
dock: `list:<id>` joins the catalogue; lit state from the player's onChange, colour from the store
widget-area: `list:<id>` joins WidgetId; its content is buildPlaylistView(..., { compact, testIdPrefix })
```

### Data shapes

```yaml
websynth.playlists: JSON array of Playlist   # absent = none
Playlist.id: 1..16 chars [a-z0-9]            # minted from time + random, never reused in a store
```

### Persistence

The playlists only (above). The engaged playlist, the song playing, the shuffled
order, the window's playlist and edit mode are not stored.

## Visual aids

```
┌ − ┊ Playlist ───────────────────────────── ✕ ┐
│ [Friday set ▾] New Rename Delete  ●●●●●●●●   │
│ ⏮  ▶  ⏭   Shuffle   Repeat [off|all|one]     │
│ Transition [Cut|Sweep|Fade]  4 bars          │
│ ▸ Night Drive                    × 2  (1 left)│  lit: playing
│   1979                     demo  × 1          │
│   Run Away 2               demo  × 1          │  dimmed if dead
│ [+ Add songs]  [✎]  [Clear]               ⓘ  │
└───────────────────────────────────────────────┘
```

## Scenarios (BDD)

```gherkin
Scenario: Stored playlists are validated (REQ-playlists-are-stored-per-device)
  Given websynth.playlists holds a playlist with a 60-char name, colour 12, a duplicate entry, passes 99 and an entry of kind "x"
  Then it reads with the name cut to 50, colour 0, one copy of the entry, passes 16 and no "x" entry
  And unparseable JSON reads as no playlists
# pinned by: tests/state/playlists.test.ts

Scenario: A second view repaints from the store (REQ-one-store-every-view)
  Given a playlist shown in the window and as a widget
  When it is renamed in the window
  Then the widget and its dock tile show the new name
# pinned by: tests/ui/playlist-view.test.ts

Scenario: Add songs appends and survives a reload (REQ-add-songs-lists-songs-and-demos)
  Given an empty playlist "Set"
  When the player presses Add songs and picks two demos
  Then both rows are checked, the list holds them in order with one pass each
  And each new row shows its number and its × 1 at once (regression)
  And after a reload the list still holds them
# pinned by: tests/ui/playlist-view.test.ts, e2e/playlist.spec.ts

Scenario: The list reorders and removes like the dock (REQ-the-list-is-a-tile-board)
  Given a playlist A, B, C in edit mode
  When A is moved two places later and B is removed
  Then the list reads C, A and a toast offers Undo, which puts B back
# pinned by: tests/ui/playlist-view.test.ts

Scenario: Undo puts a removed entry back whole, where it was removed (REQ-the-list-is-a-tile-board, regression)
  Given playlists X and Y, and X's entry B plays three passes
  When B is removed in edit mode and the window is switched to Y
  Then edit mode has ended
  When the toast's Undo is pressed
  Then B is back in X with three passes, and Y is unchanged
# pinned by: tests/ui/playlist-view.test.ts

Scenario: The wheel adds a pass going up (REQ-the-list-is-a-tile-board, regression #258)
  Given an entry with three passes, aimed at
  When the wheel goes up one notch over its count
  Then it has four; one notch down and it has three again
# pinned by: tests/ui/playlist-view.test.ts

Scenario: A row shows its place, and keeps it true (REQ-the-playlist-window)
  Given a playlist A, B, C
  Then its rows are numbered 1, 2, 3
  When A is moved to the end
  Then B is 1, C is 2 and A is 3
# pinned by: tests/ui/playlist-view.test.ts

Scenario: A dead entry is dimmed (REQ-a-dead-entry-is-dimmed-and-skipped)
  Given a playlist whose slot entry was deleted
  Then its row is dimmed and says it is no longer there
# pinned by: tests/ui/playlist-view.test.ts

Scenario: A dock shortcut opens the window on its playlist (REQ-the-doors-onto-a-playlist)
  Given two playlists and the window closed
  When the shortcut of the second is pressed
  Then the window opens showing the second playlist
  When the shortcut of the first is pressed
  Then the window stays open and shows the first
  When it is pressed again
  Then the window closes
# pinned by: tests/ui/playlist-doors.test.ts, e2e/playlist.spec.ts

Scenario: A playlist is chosen before its shortcut or widget is added (REQ-a-playlist-shortcut-and-widget)
  Given a playlist "Set" coloured 3
  When the dock's Add dialog's Playlists row "Set" is pressed
  Then the dock ends with a tile named Set on the colour-3 bed
# pinned by: tests/ui/dock-picker.test.ts, e2e/playlist.spec.ts

Scenario: The colours are derived tokens (REQ-a-playlist-colour-is-a-theme-token)
  Then theme.css declares --playlist-1 … --playlist-8 as var() of role tokens and no theme file sets them
  And --text on each colour's bed meets the theme's body contrast, in every theme
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: A playlist widget wears its playlist (REQ-a-playlist-shortcut-and-widget)
  Given a stored widget list:abc for a playlist "Friday" coloured 4
  Then its card is named Friday on the colour-4 bed, with its controls under playlistwd-abc
# pinned by: tests/ui/widget-area.test.ts

Scenario: A control presses under a held chord (REQ-every-playlist-control-presses-under-a-chord)
  Given one finger holding a key and the playlist window open
  When a second finger taps playlist-shuffle
  Then Shuffle turns on, once
# pinned by: e2e/multi-touch.spec.ts
```

## Tests & verification

- Unit: `tests/state/playlists.test.ts`, `tests/ui/playlist-view.test.ts`,
  `tests/ui/playlist-doors.test.ts`, and the `list:` cases in `tests/ui/dock.test.ts`,
  `tests/ui/dock-picker.test.ts`, `tests/ui/widget-area.test.ts` — `npm test`.
- E2E: `e2e/playlist.spec.ts`, `e2e/multi-touch.spec.ts` — `npm run e2e`.
- `npm run build && npm run check:bundle`: of the playlist, only `PlaylistDoors`
  is in the entry chunk (with the router chain and `SongSession.onApply`, about 2 kB
  in all); the store, view, player and handover load with the first door.
