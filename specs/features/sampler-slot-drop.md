# Sampler slot drop (drag an audio file onto a slot)

```yaml
id: sampler-slot-drop
status: implemented
version: 1
owner: ui
related:
  - sampler            # the slot, its Load path and its tickets
  - paste-import       # the window-wide file drop this one sits inside
  - untrusted-input    # sized before it is read
  - toast
  - ../decisions/adr-014-dont-make-me-think
source:
  - src/ui/file-drop.ts             # attachFileDropTarget + the window drop's yield to it
  - src/ui/panels/sampler-panel.ts  # each slot row is a target
  - src/ui/panels/sampler-slot-files.ts  # loadSlotFile is the one Load path
  - src/state/import-cap.ts         # fileKindOf's audio-by-extension fallback
  - src/ui/styles/sampler.module.css # .dropping, the lit row
```

Drag a sound from the desktop onto a sampler slot's row, and it loads into that
slot — the same decode, bounds and last-action-wins path as the row's **Load**.

## Background / Why

The first thing a player tries with a sample is to drag it onto the sampler. Before
this, the window-wide drop ([paste-import](paste-import.md)
REQ-a-dropped-file-takes-the-paste-routes) caught an audio file and answered with
a toast explaining where audio goes — the app knew what the player meant and made
them go and do it another way ([ADR-014](../decisions/adr-014-dont-make-me-think.md)).
A drop on the *window* cannot know which of eight slots is meant; a drop on a
*row* can. So each slot row is its own drop target, and the window drop stays the
door for everything else.

## Requirements

- **REQ-a-slot-row-takes-a-dropped-sound** — Each of the eight sampler slot rows
  (the controls **and** the step cells, so the target is the whole lane) is a drop
  target for one audio file. A file whose kind is `audio` (`fileKindOf`) dropped
  there loads into **that** slot. Only the first file of a multi-file drop is
  read, as the window drop does.
- **REQ-a-dropped-sound-takes-the-load-path** — The drop and the row's file
  picker go through one function, `loadSlotFile(slot, file)`, so they cannot
  disagree. It sizes the file before reading it (`oversizedFileMessage`,
  [untrusted-input](untrusted-input.md) REQ-a-file-is-sized-before-it-is-read),
  takes the slot's load ticket ([sampler](sampler.md)
  REQ-slots-are-filled-by-load-or-record: the newest action wins, so a drop, a Load
  and a Del race exactly as two Loads do), decodes with
  `decodeAudioData`, and writes buffer and name together through
  `writeSamplerSlot`. A refusal (too large, or not decodable) is the picker's own
  **Load failed** dialog, wording included.
- **REQ-a-drop-on-a-filled-slot-can-be-undone** — A drop may land on a slot that
  already holds audio or a name: it replaces it, because the drop was aimed. The
  slot is snapshotted (`snapshotSamplerSlot`) at the moment the decoded sound is
  written, and a toast (`sampler-drop-toast`) names the file and the slot, with
  **Undo**. Undo restores the snapshot only while the slot still holds the
  dropped sound — a later Load, drop or recording is never overwritten. A drop on
  an empty slot shows no toast: the row's label changing is the feedback, as for
  Load.
- **REQ-a-row-lights-for-a-sound-it-will-take** — While a file is dragged over a
  row that will take it, the row carries `.dropping` (an accent outline and wash,
  no transition: it follows the drag) and the window's overlay is
  hidden, so the row it lands on is the thing on screen. During a drag the browser
  exposes only the item's MIME type, not its name, so the row lights for a type
  that is audio (`audio/midi` and its kin are not) **and for an empty type** —
  an OS that does not know the format — and the drop then decides by name and
  type (REQ-a-non-sound-falls-through-to-the-window).
- **REQ-a-non-sound-falls-through-to-the-window** — A file a row does not take
  (a song `.json`, a project `.zip`, a `.mid`, anything else) is left unclaimed by
  the row: the window drop routes it exactly as if it had been dropped anywhere
  else, and the window overlay shows while it is dragged over the row. While a
  dialog is open the row takes nothing (the window drop's own rule).
- **REQ-the-window-drop-points-at-the-slots** — The window's answer to an audio
  file — dropped anywhere but a slot — names this door: the toast says to drop it
  on a sampler slot (or load it from the Sampler tab), and the overlay mentions a
  sound on a sampler slot. The slot name's tooltip on an empty slot says a file
  can be dropped on the row.
- **REQ-an-audio-file-is-known-by-its-extension-too** — `fileKindOf` calls a
  file `audio` by its MIME type **or**, when the type is missing or generic, by a
  common audio extension (`.wav .mp3 .ogg .oga .opus .flac .m4a .aac .aif .aiff`).
  Windows and some browsers hand over an empty type for formats the OS has no
  registration for. A MIDI file is still recognised first. `importCapFor` is
  unchanged: `audio` and `other` share the same cap.

## Technical design

### Contract / public interface

```yaml
# src/ui/file-drop.ts
attachFileDropTarget(el: HTMLElement, opts: FileDropTargetOptions): () => void
FileDropTargetOptions:
  kind: FileKind                  # the one kind the target takes ('audio' for a slot)
  activeClass: string             # put on el while a file it will take is over it
  onFile: (file: File) => void    # called with the first file, once it is known to be `kind`
installFileDrop(routes, target?)  # unchanged; now yields to a target that claimed the event

# src/ui/panels/sampler-slot-files.ts (createSlotFiles' `load` and `drop`)
loadSlotFile(slot: number, file: File): Promise<{ buf, restore, replaced } | null>
  # size → ticket → decode → snapshot → writeSamplerSlot; null on refusal or a stale ticket
  # restore: the slot as the write found it; replaced: it held audio or a name
dropIntoSlot(slot: number, file: File): Promise<void>
  # loadSlotFile, then the Undo toast when `replaced`
```

A target **claims** an event (`dragenter`, `dragover`, `drop`) by recording it in
a module-private `WeakSet` in `file-drop.ts`; the window listeners, which run
after it as the event bubbles, read that set. No `stopPropagation` — the window
still counts drag depth and resets its overlay on the drop.

### Layer touchpoints & ordering

```yaml
sampler-panel: per row -> attachFileDropTarget(row, { kind: 'audio',
                 activeClass: samplerStyles.dropping, onFile: (f) => dropIntoSlot(slot, f) })
file-input:    change -> loadSlotFile(slot, f)            # the same function
window drop:   claimed(e) ? hide overlay / ignore drop : today's routes
```

### Persistence

None of its own. The slot write goes through `setBuffer`, so the dropped clip is
mirrored to IndexedDB like any loaded one ([sample-persistence](sample-persistence.md)
REQ-clip-writes-are-debounced-through-one-hook).

## Gesture inventory

| Gesture | Target | Result |
| --- | --- | --- |
| drag a sound file over | a slot row | the row lights; the window overlay hides |
| drop a sound file | a slot row | loads into that slot (decode, bounds, ticket as Load) |
| drop a sound file | a filled slot row | replaces it; toast with Undo |
| drop any other file | a slot row | the window drop's route, as anywhere else |
| drag out / Escape | a lit row | the light goes |

Touch has no file drag; the row's **Load** is that path. There is no keyboard
equivalent of a drop, and none is needed: **Load** is a native button.

## Scenarios (BDD)

```gherkin
Scenario: A sound dropped on a slot row loads into that slot (REQ-a-slot-row-takes-a-dropped-sound)
  Given the Sampler tab is open and slot 2 is empty
  When a WAV file is dropped on slot 2's row
  Then slot 2's label reads the file's name and its buffer is set
  And no other slot changes, and no window toast appears
# pinned by: tests/ui/sampler-slot-drop.test.ts, e2e/sampler.spec.ts

Scenario: A drop is refused exactly as a pick is (REQ-a-dropped-sound-takes-the-load-path)
  Given a WAV file larger than the import cap
  When it is dropped on a slot row
  Then the Load failed dialog names the limit, and the file is never read
  And an undecodable file gets the picker's "Unsupported or corrupt audio file."
# pinned by: tests/ui/sampler-slot-drop.test.ts

Scenario: A drop on a filled slot replaces it, and Undo brings the old sound back (REQ-a-drop-on-a-filled-slot-can-be-undone)
  Given slot 0 holds "kick.wav"
  When "snare.wav" is dropped on slot 0's row
  Then slot 0 plays snare.wav and a toast offers Undo
  When Undo is pressed
  Then slot 0 holds kick.wav again
  But if another file was loaded into slot 0 before Undo, Undo leaves it alone
# pinned by: tests/ui/sampler-slot-drop.test.ts

Scenario: The newest action wins across drop and Load (REQ-a-dropped-sound-takes-the-load-path, edge)
  Given a dropped file is still decoding into slot 1
  When the player presses Del on slot 1 before it finishes
  Then the decode is discarded and slot 1 stays empty
# pinned by: tests/ui/sampler-slot-drop.test.ts

Scenario: A song file dropped on a slot row imports as a song (REQ-a-non-sound-falls-through-to-the-window)
  Given the window drop is installed
  When a song .json is dragged over and dropped on a slot row
  Then the row never lights, the overlay shows, and the song routes as from anywhere
# pinned by: tests/ui/sampler-slot-drop.test.ts

Scenario: The row lights only for a file it will take (REQ-a-row-lights-for-a-sound-it-will-take)
  Given a file of type audio/wav is dragged over a slot row
  Then the row carries the drop class and the window overlay is hidden
  When it leaves the row
  Then the class goes
  And an audio/midi drag does not light it, while an untyped one does
# pinned by: tests/ui/sampler-slot-drop.test.ts

Scenario: An untyped .flac is still a sound (REQ-an-audio-file-is-known-by-its-extension-too)
  Given a file "pad.flac" with an empty MIME type
  Then fileKindOf calls it audio, and "song.mid" with an empty type is still midi
# pinned by: tests/state/import-cap.test.ts
```

## Tests & verification

- Unit: `tests/ui/sampler-slot-drop.test.ts` (the target, the yield, the load
  path through the panel), `tests/state/import-cap.test.ts`,
  `tests/ui/file-drop.test.ts` (the window toast's new wording) — `npm test`
- E2E: `e2e/sampler.spec.ts` (a real `DataTransfer` dropped on a row fills the
  slot) — `npm run e2e`
- By hand: drag a WAV from the desktop onto a row in Firefox and Chrome — the row
  lights, the overlay does not cover it, the slot fills.

## Open questions / future

- **Several files at once** could spread across the slots from the one they were
  dropped on, the way a chop spreads ([sample-chop](sample-chop.md)). Today only
  the first is read.
- Dropping onto the **sample studio**'s waveform, to edit a file before it goes
  in a slot.
