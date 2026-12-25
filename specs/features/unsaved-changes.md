# Unsaved changes (ask before a load replaces them)

```yaml
id: unsaved-changes
status: implemented
version: 1
owner: core
related:
  - session-autosave   # the stash + Undo toast every load already gets; the payload carries the fingerprint
  - song-mode          # the doors: Load, Import, demos
  - demo-library       # every demo door goes through loadDemo
  - midi-import        # the MIDI door asks before its review
  - dialog             # confirmDialog
  - arrangement        # the chain ✕, guarded by an Undo toast instead (REQ-a-removed-chain-bar-can-be-undone)
source:
  - src/state/unsaved-changes.ts   # songFingerprint, SessionBaseline
  - src/ui/panels/song-session.ts  # mayReplace, the baseline at every apply
  - src/ui/panels/song-io.ts       # import doors; Export marks saved
  - src/ui/panels/demo-loader.ts   # loadDemo asks first
  - src/ui/panels/song-panel.ts    # Load asks; Save marks saved
  - src/state/session-autosave.ts  # persists the baseline across a reload
  - src/boot/session-restore.ts    # the boot baseline
```

A load replaces the whole session. When that session holds work that is in no
saved song or exported file, the app asks first. When it holds nothing to lose,
it loads at once, as it always has.

## Background / Why

Every load (demo, Load, Import, share link, MIDI) stashes the session and offers
Undo for about 8 s (session-autosave.md REQ-every-destructive-apply-stashes-first).
That net is real but easy to miss: a toast that times out while you listen to the
new song takes the old one with it. New, Delete, Chain Clear and a same-name
overwrite already confirm; a load did not (issue #164). Asking on *every* load
would nag the most common thing the app does — clicking through demos — so it
asks only when something would be lost (the user's decision on the issue).

## Requirements

- **REQ-unsaved-means-differs-from-the-last-saved-version** — **The session is
  unsaved when it differs from the song as it was last loaded, saved or
  exported.** The comparison is a fingerprint: a 53-bit hash of the session's
  canonical compact JSON (`Song.toJSON`, ADR-011) captured under a fixed name, so
  equal songs give equal fingerprints. It is a comparison, not an edit counter:
  playback, a motion lane's sweep and an edit put back by hand all leave the
  session saved. Only what a song file holds counts; the preset selector's `*`
  ([presets](presets.md)) is a different question and is not consulted.

- **REQ-the-baseline-moves-on-load-save-and-export** — The **baseline** (the
  fingerprint of the last saved version) is taken:
  - after every apply of a whole song — a demo, Load, Import (file, paste, drop,
    AI prompt, share link, OS-opened file), a MIDI import — and after New;
  - after Save writes its slot, and after Save's fallback download when the slot
    is refused (the file holds the work either way);
  - after an Export of the song or the project.
  Copy Link does not move it: a link is a way to share, not where work is kept. Nor does
  a workspace export ([workspace](workspace.md) REQ-the-open-song-is-exported-as-it-is-now).
  Undo of a load restores the baseline the stashed session had, so undoing a
  load of unsaved work brings back unsaved work.

- **REQ-late-clip-names-do-not-unsave-a-load** — A project's clips decode after
  the apply, and a clip whose slot the song does not name is named from its zip
  entry then. That naming is part of the load, not an edit: if the session was
  saved just before it, it is saved after it.

- **REQ-the-baseline-survives-a-reload** — The autosave payload carries the
  baseline fingerprint (`base`), written with every autosave and re-armed when
  the baseline moves, so a reload restores both the session and whether it was
  saved. A fresh boot with no session starts saved. A restored payload without
  `base` (written before this field existed) restores as unsaved: when it is not
  known, asking once is the safe error. So does a `base` from a release that wrote the
  same song differently (a param added since, or one no longer written): the hashes
  differ until the next load, save or export.

- **REQ-a-load-over-unsaved-work-asks-first** — **Before a whole-song load
  replaces an unsaved session, the user is asked** with a danger
  `confirmDialog`: title `Replace your unsaved changes?`, the message naming the
  song that would load, confirm `Load anyway`, cancel `Keep editing`. Cancel
  loads nothing and changes nothing. A saved session loads without a dialog.
  The question is asked once per load, at the door, before any network or parse
  work the answer could make pointless where the door allows it:
  - **demos** — first thing in `loadDemo`, before the shadow question and the
    fetch; that one door serves the demo buttons, the picker, the library, the
    tour, the empty-Play offer and the easter egg;
  - **Load** — before the stored slot is read into the session;
  - **Import** (file, paste, drop, AI prompt, share link, OS-opened file) —
    after the bytes parse, so a file that would be refused anyway asks
    nothing;
  - **MIDI** — before its review opens, so the review is never filled in for
    nothing.
  **New** keeps its own unconditional confirm (session-autosave.md
  REQ-every-destructive-apply-stashes-first, a user decision); it is not asked twice.

- **REQ-a-declined-load-leaves-no-trace** — A declined load supersedes nothing
  it did not have to: the session, its slot, the loaded demo's ⓘ and the picker
  stay as they were, and no Undo toast is shown. A demo request still counts as
  the latest one asked for, so an older demo still downloading does not land
  after the user said no.

## Technical design

### Contract / public interface

```ts
// src/state/unsaved-changes.ts — pure state, no DOM
export function songFingerprint(file: SongFile): string;
export class SessionBaseline {
  constructor(capture: () => SongFile);
  readonly fingerprint: string | null;  // null: not known (an old payload)
  mark(): void;                          // the session as it is now is the saved version
  set(fingerprint: string | null): void; // Undo, and the boot restore
  isUnsaved(): boolean;                  // captures now; null baseline → true
  onChange(fn: () => void): () => void;  // the autosave re-arms on it
}

// src/ui/panels/song-session.ts
SongSession.mayReplace(incoming: string): Promise<boolean>;  // true: go ahead
SessionStash.base: string | null;                            // restored by Undo
```

### Data shapes

```yaml
SessionPayload:        # localStorage websynth.session.<tab>, session-autosave.md
  v: 1
  savedAt: number      # stays first after v (REQ-stats-never-parses-the-payload)
  base: string | null  # the baseline fingerprint; absent in older payloads
  file: SongFile       # canonical compact
```

### Layer touchpoints & ordering

`boot/session-restore.ts` builds the `SessionBaseline` with the same capture the autosave uses.
After a boot restore it calls `set(payload.base ?? null)`; with no session, it
calls `mark()` once the boot patch is applied. The baseline is handed to the
autosave (to persist) and through `mountApp` to the Song panel's `SongSession`.
`SongSession.apply` marks after `Song.apply` and the bar-one seek, so the
fingerprint is taken from the session the user will hear. The capture is taken
only at a door and at a baseline move — never per change — so this costs
nothing while editing or playing.

### Persistence

Only `base` inside the existing autosave payload. No new key
([storage-keys](storage-keys.md)). The baseline itself is never in a song file.

## Scenarios (BDD)

```gherkin
Scenario: A demo over a saved session loads without asking (REQ-a-load-over-unsaved-work-asks-first)
  Given a demo was just loaded and nothing was edited
  When another demo button is pressed
  Then it loads with no dialog
# pinned by: tests/ui/unsaved-changes.test.ts, e2e/unsaved-changes.spec.ts

Scenario: A demo over an edited session asks, and Keep editing keeps it (REQ-a-load-over-unsaved-work-asks-first, REQ-a-declined-load-leaves-no-trace)
  Given a demo was loaded and a knob was then turned
  When another demo button is pressed
  Then "Replace your unsaved changes?" opens
  When Keep editing is chosen
  Then the edited session is still loaded and the ⓘ still names the first demo
# pinned by: tests/ui/unsaved-changes.test.ts, tests/ui/demo-loader.test.ts, e2e/unsaved-changes.spec.ts

Scenario: Load anyway loads, and Undo brings back the unsaved session (REQ-the-baseline-moves-on-load-save-and-export)
  Given an edited session and the question open
  When Load anyway is chosen, then Undo
  Then the edited session is back, and a further load asks again
# pinned by: tests/ui/unsaved-changes.test.ts

Scenario: An edit put back by hand is not unsaved (REQ-unsaved-means-differs-from-the-last-saved-version)
  Given a saved session
  When a param is changed and then set back to its value
  Then the session is saved
# pinned by: tests/state/unsaved-changes.test.ts

Scenario: Save and Export make the session saved (REQ-the-baseline-moves-on-load-save-and-export)
  Given an edited session
  When it is exported as a song file
  Then a following load asks nothing
# pinned by: e2e/unsaved-changes.spec.ts

Scenario: Unsaved work is still unsaved after a reload (REQ-the-baseline-survives-a-reload)
  Given an edited session that has autosaved
  When the page reloads and a demo is pressed
  Then the question opens
# pinned by: e2e/unsaved-changes.spec.ts

Scenario: An old payload without a baseline restores as unsaved (REQ-the-baseline-survives-a-reload)
  Given an autosave payload with no base field
  When it is restored
  Then the baseline is null and the session reads unsaved
# pinned by: tests/state/session-autosave.test.ts

Scenario: An import that would be refused asks nothing (REQ-a-load-over-unsaved-work-asks-first)
  Given an edited session
  When a file that is not a song is imported
  Then only the import error shows
# pinned by: tests/ui/song-io.test.ts

Scenario: A project's late clip names keep a load saved (REQ-late-clip-names-do-not-unsave-a-load)
  Given a project zip whose song names no clip for a slot that carries one
  When it is imported and its clips decode
  Then the session is saved
# pinned by: tests/ui/song-io.test.ts
```

## Tests & verification

- Unit: `tests/state/unsaved-changes.test.ts`, `tests/ui/unsaved-changes.test.ts`,
  `tests/ui/demo-loader.test.ts`, `tests/ui/song-io.test.ts`,
  `tests/state/session-autosave.test.ts` — `npm test`
- E2E: `e2e/unsaved-changes.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`

## Open questions / future

- The question offers Load anyway or Keep editing. A third choice, **Save first**,
  would run Save and then load; it was left out to keep the first version to a
  plain yes/no, and the Undo toast still follows a Load anyway.
