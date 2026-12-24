# Workspace export and import (everything in this browser, in one zip)

```yaml
id: workspace
status: implemented
version: 1
owner: state
related:
  - storage-keys          # the inventory of what a workspace copies
  - session-autosave      # the open song's payload, and the autosave an import must stop
  - sample-persistence    # the clip store
  - project-export        # the zip codec, and the Export dialog that offers the third row
  - untrusted-input       # the file is one more ingest surface
  - factory-reset         # the other whole-device action; it stops the autosaves too
  - storage-failures
  - status-line           # where the section and the review report
  - ../decisions/adr-039-a-workspace-is-a-raw-snapshot-that-replaces
source:
  - src/state/workspace.ts                       # the format: build, open, counts
  - src/state/workspace-store.ts                 # reads both stores, and swaps them
  - src/state/autosave-control.ts                # the open song, and the autosaves' stop
  - src/state/idb-clip-kv.ts                     # keys(), swap()
  - src/utils/zip.ts                             # zipBlob, openZip
  - src/state/slot-store.ts                      # SlotKeys, storedEntries: which key is what
  - src/ui/components/about-workspace.ts         # the Help & About section
  - src/ui/components/workspace-export.ts        # the one export operation
  - src/ui/components/workspace-import-modal.ts  # the review
  - src/ui/panels/song-io-impl.ts                # the file doors
```

## Background / Why

Everything a player makes lives in one browser: songs, sounds, drum kits, playlists, the open
session and settings in `localStorage`, sampler clips in IndexedDB. A song or a bank
could be carried out one file at a time, but not the whole. A workspace file carries
all of it to another browser or device, and doubles as a backup.

## Requirements

- **REQ-a-workspace-is-a-raw-copy-of-the-stores** — A workspace holds every
  `websynth.*` key of `localStorage` as the string that is stored, and every clip
  record of the songs among them, byte for byte. Nothing is translated per feature, so
  a key added later travels without a change here, and an older workspace is upgraded
  by the same readers that upgrade an older browser profile. Left out: every session
  key (the open song goes in instead, see
  REQ-the-open-song-is-exported-as-it-is-now) and `sessionStorage`.
- **REQ-the-open-song-is-exported-as-it-is-now** — The open song is captured from
  memory at the moment of the export, never read back from the autosave: an edit made
  inside the autosave's debounce is in the file, and an export still works when
  storage is full. It is stored under the neutral key `websynth.session`, with the
  clips the sampler holds. The export writes to neither store and does **not** count
  as saving the open song: bringing it back means replacing everything, so a load over
  it still asks ([unsaved-changes](unsaved-changes.md)). In a boot that could not read
  its stored session the export is refused with "reload the page first", because the
  song in memory is not the player's.
- **REQ-an-export-has-no-options** — Export always takes everything. A backup with a
  part left out is discovered on the day it is needed.
- **REQ-an-export-says-what-it-holds** — The result names what went in: songs, the
  player's own sounds, their drum kits when there are any, samples and the size. When the clip store could not be read the
  export still completes and says that samples of saved songs are missing.
- **REQ-an-import-replaces-after-a-review** — Import replaces what this browser holds;
  it does not merge ([ADR-039](../decisions/adr-039-a-workspace-is-a-raw-snapshot-that-replaces.md)).
  Choosing a file opens a review and changes nothing: when and by which version it was
  saved, and songs, own sounds, drum kits, playlists and samples *in the file* beside *in this
  browser*. An own sound is one `Presets.isOwnSound` accepts, so the seeded factory
  sounds count on neither side. When this browser holds songs, own sounds, drum kits
  or playlists, or an open song with unsaved changes, the review warns, the button is a
  red **Replace**, and **Export this one first** is offered. Otherwise it is a plain **Open workspace**.
  The backup is a button and never automatic, because a reload cuts off a large
  download. After the swap the app reloads, for the reason in
  [factory-reset](factory-reset.md) REQ-reset-reload-is-mandatory.
- **REQ-settings-are-optional-on-import** — One choice, **From the file** (default) or
  **Keep mine**. Work is the presets, songs, drum kits, playlists and session; every other key is
  a setting (`isWorkKey`). *Keep mine* leaves this browser's settings and ignores the
  file's, for a phone that should not take a desktop's layout and performance mode.
- **REQ-an-import-lands-whole-or-not-at-all** — Every clip is read and checked before
  anything is written. Then one IndexedDB transaction drops the old clips and stores
  the new, and `localStorage` is swapped inside its last request. If either store
  refuses, the transaction aborts and `localStorage` gets its old strings back, also
  when the transaction fails only as it commits. The review says why and that nothing
  changed. Without IndexedDB, a workspace with clips is refused and one without
  imports.
- **REQ-the-autosaves-stop-before-a-store-is-replaced** — `suspendAutosaves()` stops
  both autosaves before a store is replaced or wiped, and resolves once a clip pass in
  flight has ended. A pending session save is otherwise flushed on `pagehide`, which is
  the reload itself, and writes the old song over the new one. A failed import resumes
  them, pending save included.
- **REQ-other-tabs-keep-their-sessions** — An import replaces this tab's session. Those
  other tabs stored stay, with their clips: they may hold unsaved work. The imported
  session is stamped as the newest, so a new tab opens it. A tab still open goes on
  with its own song, as after a factory reset.
- **REQ-every-file-door-takes-a-workspace** — Help & About's **Import workspace…**, the
  Song panel's Import, a file dropped on the window and the installed app's file open
  all lead to the same review. A zip is a workspace when its `manifest.json` says so;
  any other zip goes the project way. Help & About refuses a file that is not a
  workspace and names the Song tab's Import.
- **REQ-a-link-cannot-open-a-workspace** — A `#songUrl=` link to a workspace is refused
  with the advice to download the file and import it. A link may not put a
  replace-everything dialog in front of someone.
- **REQ-a-workspace-is-bounded-and-checked** — Refused before anything is written, each
  with its reason: a file over `MAX_WORKSPACE_BYTES`, more than `MAX_WORKSPACE_ENTRIES`
  entries, an entry over `MAX_WORKSPACE_ENTRY_BYTES`, a bad CRC-32, a manifest of a
  higher `version` ("made by a newer VAST"), a key outside `websynth.`, a session key
  other than the neutral one, a value that is not a string, a sample whose owner is
  neither a song in the file nor the session, whose slot is out of range or whose file
  is missing. A stored *song* this version cannot read does not refuse the file: it is
  copied and the review counts it, because an update may read it. An unreadable open
  song is left out and the review says so.
- **REQ-an-export-never-writes-what-an-import-refuses** — The export holds itself to
  the same bounds and fails with the reason.

## Technical design

### Contract / public interface

```yaml
# src/state/workspace.ts — no DOM, no stores
isWorkKey(key): boolean                      # asks the stores (Song, Presets, DrumKits), never a prefix of its own
buildWorkspace(src: WorkspaceSource, onProgress?): Promise<WorkspaceBuild>   # { blob, samples, complete }
openWorkspace(file: Blob): Promise<WorkspaceFile | null>   # null: a zip, or a file, that is no workspace
  # throws WorkspaceError (a player-facing reason) or ZipError
isWorkspace(file: Blob): Promise<boolean>    # by its manifest alone, one that would be refused included; never throws
WorkspaceFile: { savedAt, appVersion, store, samples, unreadableSongs, openSongUnreadable, readClips() }
countWork(store): { songs, sounds, kits, playlists }
workspaceFilename(at: Date): string

# src/state/workspace-store.ts
workspaceSource(): WorkspaceSource          # this browser's stores and the open song
workspaceHere(): Promise<WorkspaceHere>     # the review's "in this browser" column
replaceWorkspace(file, { settings: boolean }): Promise<void>   # rejects with both stores untouched

# src/state/autosave-control.ts — a leaf, bound by boot/autosaves.ts (the debug-sources.ts idiom)
bindAutosaves({ suspend, openSong }): void
suspendAutosaves(): Promise<() => void>     # stops them now; resolves to "resume"
openSong(): OpenSong | null                 # { payload(), buffers, unsaved() } — null when unbound
```

### Data shapes

```yaml
vast-workspace_YYYYMMDD-HHMMSS.websynth.zip:   # local time
  manifest.json:
    format: websynth-workspace
    version: 1
    savedAt: ISO 8601
    appVersion: the release that wrote it
    samples: [{ owner, slot, file }]   # owner = the IndexedDB record's, or websynth.session
  localStorage.json: { <key>: <stored string> }
  samples/<n>-<song>/<slot>.<wav|mp3>  # the record's bytes; names are for a person who unzips it
```

The owner is in the manifest and not in the path: a song's name may hold any
character, and escaped into a path it can pass the 255 characters Windows allows. A
zip unpacked and packed again still opens, one folder deeper or with backslashes.
There are no checksums, because each zip entry has a CRC-32.

### Layer touchpoints & ordering

- The Help & About card order is owned by [factory-reset](factory-reset.md) "Layer
  touchpoints". Its section reports in its own line, since a toast sits below a modal.
  From the Song panel's Export dialog the result is a toast (`workspace-toast`).
- `workspace-import-modal.ts` and `workspace-export.ts` load on first use and are
  warmed on idle.

## Scenarios (BDD)

```gherkin
Scenario: A workspace moves to a fresh browser
  Given a browser with a saved song and its sample, an own sound, a drum kit, a playlist, a theme and an edited open song
  When its workspace is exported and imported in a fresh browser
  Then all of them are there after the reload, and the review showed no warning
# pinned by: e2e/workspace.spec.ts

Scenario: The raw strings and bytes survive the round trip
  Given stored strings and clips under names with any character, a lone surrogate included
  When a workspace is built and opened, also after a re-zip one folder deeper
  Then every string and every byte is equal
# pinned by: tests/state/workspace.test.ts

Scenario: The open song is exported as it is now
  Given an edit the autosave has not written yet
  When the workspace is exported
  Then the file holds the edit, neither store was written, and the song still reads unsaved
# pinned by: tests/state/workspace-store.test.ts

Scenario: A refused import leaves everything as it was (failure)
  Given a workspace whose strings do not fit, or a clip store that fails at any step or as it commits
  When the import is confirmed
  Then both stores hold exactly what they held, and the autosaves run again
# pinned by: tests/state/workspace-store.test.ts

Scenario: A pending autosave does not overwrite an import (regression)
  Given an edit still inside the autosave's debounce
  When a workspace is imported and the page reloads
  Then the imported song is open
# pinned by: e2e/workspace.spec.ts, tests/state/session-autosave.test.ts

Scenario: Keep mine keeps this browser's settings
  Given this browser is on another theme than the file
  When the workspace is imported with "Keep mine"
  Then the songs are the file's and the theme is this browser's
# pinned by: e2e/workspace.spec.ts, tests/state/workspace-store.test.ts

Scenario: Another tab's session survives an import
  Given a second tab's session and clips are stored
  When a workspace is imported in the first tab
  Then they are still stored, and the imported session is the newest
# pinned by: tests/state/workspace-store.test.ts

Scenario: A file that is no workspace, or a broken one, is refused with a reason (failure)
  Given a corrupt, truncated, newer or hostile workspace file
  When it is chosen
  Then the reason is shown and nothing was written
# pinned by: tests/state/workspace.test.ts, e2e/workspace.spec.ts

Scenario: The review warns only when there is something to lose
  Given a browser with saved work, or one with none
  Then the button is a red Replace beside Export this one first, or a plain Open workspace
# pinned by: tests/ui/workspace-import-modal.test.ts

Scenario: Every file door leads to the review, a link does not
  Given a workspace file
  When it is imported from the Song panel or dropped on the window
  Then the review opens, while the same bytes from a link are refused with advice
# pinned by: tests/ui/workspace-doors.test.ts, tests/ui/file-drop.test.ts
```

## Tests & verification

- Unit: `tests/state/workspace.test.ts`, `tests/state/workspace-store.test.ts`,
  `tests/ui/workspace-import-modal.test.ts`, `tests/ui/workspace-doors.test.ts` — `npm test`
- E2E: `e2e/workspace.spec.ts` — `npm run e2e`. The real IndexedDB transaction, its
  abort included, exists only here.
- By hand: a round trip Chromium → Firefox and back, and one against `vite preview`.

## Open questions / future

- Adding a workspace to existing work instead of replacing it. Single songs and banks
  can be added today with Import.
- The swap holds every clip in memory at once: an IndexedDB transaction cannot wait for
  a file read. Running out fails before anything is replaced.
