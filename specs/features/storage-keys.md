# Storage keys (every key the app stores, in one inventory)

```yaml
id: storage-keys
status: implemented
version: 2
owner: state
related:
  - architecture          # "Persistence": the prefs.ts rule, SlotStore, the factory reset that wipes all three stores
  - storage-failures      # a refused write never stops the boot
  - session-autosave      # the per-tab session keys
  - sample-persistence    # the IndexedDB clip store
  - factory-reset         # wipes every key below
  - workspace             # copies every key below to a file, and back
source:
  - src/state/prefs.ts            # the device-scoped preferences' one try/catch
  - src/state/slot-store.ts       # the named-slot stores (presets, songs, drum kits)
  - src/state/idb-clip-kv.ts      # the IndexedDB clip store
```

## Background / Why

Every feature that remembers something adds a key, so the list grows with the app.
It lives here, apart from [architecture](../architecture.md) "Persistence", which
holds the rules every store follows. One inventory means a new key is checked
against every existing one, and Restore to Factory Settings
([factory-reset](factory-reset.md)) has a written list of what it removes.

## Requirements

- **REQ-every-stored-key-is-listed** — Every key the app stores in `localStorage`,
  in `sessionStorage` or in IndexedDB is listed in "Data shapes" below. Each entry
  gives the module that owns the key, and the spec that governs it where there is
  one. A change that adds, renames or retires a key edits this list in the same
  change. Anything deliberately not stored is listed under `not_persisted`.

- **REQ-a-key-is-work-or-a-setting** — A workspace import can leave this browser's
  settings alone ([workspace](workspace.md) REQ-settings-are-optional-on-import), so
  every `localStorage` key is one or the other. Work is what `isWorkKey`
  (`state/workspace.ts`) names: presets, songs, drum kits, playlists and sessions. Every other key
  is a setting with no further action. A change that adds a key holding something the
  player *made* adds it there.

## Technical design

### Data shapes

```yaml
localStorage:
  websynth.preset.*   : factory + user presets   # state/preset.ts
  websynth.preset.index : preset name index — factory ∪ user (ensureFactoryPresets seeds it)
  websynth.song.*     : saved song slots          # state/song.ts
  websynth.song.index : slot name index
  websynth.drumkit.*  : the player's saved drum kits  # state/drum-kit-store.ts (features/drum-kits.md)
  websynth.drumkit.index : saved kit name index
  websynth.playlists  : the playlists, JSON; absent = none  # state/playlists.ts (features/playlist.md)
  websynth.session.<tab> : debounced autosave of the live session, one per tab (silent boot restore)  # state/session-autosave.ts
  websynth.session    : the pre-v8 single key — still READ once so an existing session survives, never written
  websynth.perf       : performance-mode pref (auto|weak|medium|strong)  # state/perf-mode.ts — device-scoped, NOT a patch param
  websynth.ui.theme   : UI theme (dark|light|pastel|vibrant|classic|jungle|race|contrast|auto)  # state/theme.ts — device-scoped, NOT a patch param; read before first paint by public/theme-boot.js
  websynth.ui.scale   : UI zoom %, a stop 50..150; absent = 100  # state/ui-scale.ts — device-scoped, NOT a patch param; applied before first paint by public/theme-boot.js (features/ui-scale.md)
  websynth.midisync   : sync mode (off|master|slave)   # state/sync-mode.ts — device-scoped, NOT a patch param
  websynth.sync.notes : Send notes switch, '1' = on; absent = off  # state/sync-mode.ts — features/sync-note-forwarding.md
  websynth.midi.channel : MIDI input channel, 0 = omni, else 1..16 except 10  # state/midi-channel.ts — device-scoped, NOT a patch param
  websynth.midi.program : what a program change picks, 'sounds' | 'list:<id>'; absent = Off  # state/midi-program.ts (features/midi-program-change.md)
  websynth.midi.sounds  : program → preset name, JSON; absent = none  # state/midi-sounds.ts (features/midi-program-change.md)
  websynth.onboarding.done : guided-tour completed flag        # ui/onboarding
  websynth.hint.emptyplay  : "pressed Play on an empty song" hint dismissed  # ui/components/empty-play-pref.ts
  websynth.debug.about     : About-modal Debug section open    # ui/components/about-debug.ts
  websynth.shortcuts.about : About-modal full key list shown   # ui/components/about-shortcuts.ts
  websynth.keyboard.layout : qwerty|azerty|qwertz|dvorak|auto  # state/keyboard-layout.ts — device-scoped, NOT a patch param
  websynth.ui.collapsed.pattern : pattern-row collapse state   # ui/shell/pattern-row.ts
  websynth.ui.collapsed.fx      : FX-section collapse state    # ui/panels/fx-rack.ts
  websynth.ui.collapsed.eq      : EQUALIZER-section collapse state (default folded)
                                  # ui/components/tabs.ts (features/equalizer.md REQ-the-eq-section-is-a-folded-tab-container)
  websynth.ui.collapsed.seqtrack.<t> : per-seq-track fold state # ui/panels/seq-panel.ts — one key per track
  websynth.ui.collapsed.motiontrack.<i> : per-motion-lane fold state # ui/panels/motion-track-row.ts (features/lane-fold.md)
  websynth.ui.scope.height : scope panel height in px, 130..260 # state/scope-height.ts — device-scoped workspace pref, NOT a patch param
  websynth.ui.window.transport.width : TRANSPORT window width in px; absent = automatic  # state/size-pref.ts (features/transport-window.md)
  websynth.ui.window.xypad.size      : XY Pad side in px, 240..960; absent = 240         # state/size-pref.ts (features/xy-pad.md)
  websynth.ui.dock    : the shortcut dock's ordered ids, JSON; absent = the three defaults, [] = empty  # state/dock-boot.ts (features/shortcut-dock.md)
  websynth.ui.widgets : 'on' while the scope row shows the widgets; absent = the scope  # state/widgets-mode.ts (features/widget-area.md)
  websynth.ui.widgets.layout : the widget area's ordered ids, JSON; absent = the defaults  # state/widgets.ts (features/widget-area.md)
sessionStorage:
  websynth.session.tab : this tab's id, minting `websynth.session.<tab>` — dies with the tab,
                         # survives its reload (features/session-autosave.md REQ-each-tab-autosaves-to-its-own-key);
                         # a duplicated tab replaces the one it was copied with (REQ-a-copied-tab-takes-its-own-id)
  websynth.offline.redownload : "1" — a factory reset's one write-back, consumed at the next boot
                         # (features/play-offline.md REQ-the-copy-is-fetched-again-after-a-reset)
indexedDB:               # db `websynth`, store `sessionClips` — state/idb-clip-kv.ts
  sessionClips[<session>,<slot>] : one clip as 16-bit WAV bytes, per session
                        # (features/sample-persistence.md). Names are NOT stored —
                        # the autosaved session's `sampleNames` is the source of truth.
not_persisted:
  decoded audio buffers  # only the WAV bytes above; a SongFile carries filenames alone
                         # (features/project-export.md carries the audio)
```

## Scenarios (BDD)

```gherkin
Scenario: Every key in the code is in the inventory (REQ-every-stored-key-is-listed)
  Given every string literal in src/ and public/ that starts "websynth."
  Then its fixed part, up to the first interpolation, appears in this spec's list
# pinned by: tests/state/storage-keys.test.ts
```

## Tests & verification

- Unit: `tests/state/storage-keys.test.ts`. It reads the code's key literals and this
  spec; it cannot tell whether a listed key is still written, so a review catches a
  retired key.
