# Session autosave & load-undo safety net

```yaml
id: session-autosave
status: implemented
version: 12
owner: websynth
related:
  - architecture
  - untrusted-input      # REQ-the-undo-net-covers-the-session: the song name is attacker-chosen
  - presets              # REQ-the-undo-net-covers-the-session follows the preset importer's never-blind-merge rule
  - runtime-performance  # REQ-boot-restores-an-autosave-silently: automation is not an edit (REQ-playback-alone-never-rearms-the-debounce's other half)
  - motion-sequencer     # the frame-rate writer REQ-playback-alone-never-rearms-the-debounce exists for
  - song-mode        # the SongFile the session serializes to; the guarded panel
  - sample-persistence  # the audio half of the same reload safety net
  - toast            # the undo affordance
  - dialog           # New keeps its confirm dialog
  - unsaved-changes  # the payload's base field; a load over unsaved work asks first
source:
  - src/state/session-autosave.ts
  - src/ui/panels/song-panel.ts
  - src/ui/panels/song-session.ts         # the stash, the Undo toast, the apply token, the slot provenance
  - src/ui/panels/song-io.ts              # saveImportedSlot, applyProjectBundle
  - src/boot/session-restore.ts
  - src/boot/autosaves.ts
```

`SessionAutosave.stats()` — `{bytes, savedAt}` of the stored payload, or `null`
when there is none — backs the [debug panel](debug-panel.md)'s Session row and
its Clear action. A session the app chokes on was otherwise only escapable via a
full [factory reset](factory-reset.md); the size of a corrupt payload is still
reported (with `savedAt: null`), since that is the half that still helps. It is a
*polled* read, so it is deliberately parse-free (REQ-stats-never-parses-the-payload).

## Background / Why

The working session lived only in memory: any demo click, Load, Import, or tab
close destroyed it irrecoverably — an accidental demo-button press wiped real
work with zero recourse, and the only guarded path was New's confirm dialog.
The chosen UX is a safety net instead of more confirmation prompts: the session
is continuously autosaved to localStorage (tab close/crash loses nothing), and
every destructive apply stashes the prior session and offers a one-click Undo
via a toast. Loss becomes impossible without adding a single extra click to the
happy path.

## Requirements

- **REQ-the-working-session-is-captured-whole** — The working session (a full
  `Song.capture`: params + all banks + chains + sampleNames + scaleNames + xy + motion) is
  autosaved to `localStorage['websynth.session.<tab>']`
  (REQ-each-tab-autosaves-to-its-own-key), debounced ~1.5 s after the last
  change. Capture runs **only** inside the debounced callback, never
  synchronously in a change listener (so mid-`Song.apply` states are never
  captured). Taken mid-play, it stores each automated param's baseline, not its
  sweep ([motion-sequencer](motion-sequencer.md) REQ-a-capture-mid-play-stores-the-baselines).
- **REQ-autosave-triggers-on-any-change** — Autosave triggers: any
  `ParamBus.onChange`, any `PatternStore` per-cell / bank-level / edit-bank /
  sample-meta change, any `XyPadStore` change, and **structural** `Arrangement`
  changes only — a fingerprint of `enabled + steps + transpose` per lane gates
  the per-bar `onChange` firings so playback never writes storage. The
  pattern triggers include `onMotionTrackChange` (a motion extra track's step or
  param), `onBankCountChange` (a bank added) and `onMutate` (every mutation entry
  point, which covers a copy into a bank you are not editing). Each of these
  used to change the session without arming the debounce, so it was lost if the
  tab closed before some other edit. The same was true of a slot transpose, which
  the fingerprint left out.
- **REQ-playback-alone-never-rearms-the-debounce** — **Playback alone never
  re-arms the debounce**, param writes included. The two lane gates above cover
  the `Arrangement`'s per-bar firings; the third source is *param automation* —
  the [motion sequencer](motion-sequencer.md) writes its lanes at frame rate,
  and a Tape Stop ramps `master.pitchBend` per frame. Those are holds
  ([param-holds](param-holds.md) REQ-a-hold-is-not-an-edit), so they never reach the trigger in
  REQ-the-working-session-is-captured-whole at all. Gating here instead would be
  the wrong place: the distinction is *who wrote it*, which only the writer
  knows. Without it a sliding motion lane re-armed the 1.5 s debounce every ~16
  ms and the session was **never written for as long as the transport ran** —
  the failure mode this feature exists to prevent, in exactly the songs most
  worth saving.
- **REQ-the-autosave-key-lives-outside-song-keys** — The key lives **outside**
  `websynth.song.*`: it never appears in `Song.list()`, and slot machinery
  (save/load/delete/factory reset of slots) never touches it. Payload: `{ v: 1,
  savedAt, base, file }` with `file` in the canonical compact form
  (`compactSongForExport`, ADR-011) and `base` the fingerprint of its last saved
  version ([unsaved-changes](unsaved-changes.md) REQ-the-baseline-survives-a-reload).
- **REQ-a-pending-save-flushes-on-unload** — A pending (debounced, unwritten)
  save is flushed synchronously on `pagehide` and on `visibilitychange →
  hidden`. No `beforeunload` handler.
- **REQ-a-suspended-autosave-writes-nothing** — `suspend()` stops every write,
  the unload flush included, for a caller about to replace or wipe the store
  ([workspace](workspace.md) REQ-the-autosaves-stop-before-a-store-is-replaced,
  [factory-reset](factory-reset.md) REQ-the-reset-stops-the-autosaves-first). It
  returns a resume function; an edit that was pending, or arrived meanwhile, is
  then saved after the usual debounce.
- **REQ-the-payload-can-be-had-without-a-write** — `payload()` returns the string a
  write would store, now, for a workspace export
  ([workspace](workspace.md) REQ-the-open-song-is-exported-as-it-is-now).
- **REQ-boot-restores-an-autosave-silently** — Boot: a valid autosave is
  restored **silently** into the working session before the UI mounts (controls
  construct reading restored values); the header label becomes the saved song
  name. Absent key → fresh boot. Corrupt/invalid payload → fresh boot and the
  key is cleared. First visit and onboarding are unaffected (no key exists).
- **REQ-the-validator-loads-only-with-a-stored-session** (v11) — **The song
  validator is not boot payload** ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request): it is a lazy chunk, requested at the top of
  boot **only when a session key exists** (`SessionAutosave.hasStored()`), so its
  fetch overlaps `engine.init()` and a first visit never downloads it. The restore
  takes the validator as an argument (`loadSession(validate)`) and stays
  synchronous once it has one. A validator that will not load is not a corrupt
  session: **nothing is restored and nothing is removed** — no key cleared, no
  clip swept, and this boot neither autosaves nor writes clips, so the next boot
  restores the session untouched. A sticky toast says so.
- **REQ-a-share-link-wins-over-the-autosave** — A `#song=`/`#songUrl` share link
  (and an OS-launched file) applies **over** the restored session — it routes
  through the import path, which itself stashes, so the toast's Undo returns the
  user to their autosaved work.
- **REQ-every-destructive-apply-stashes-first** — Every destructive apply — demo
  button (JSON and zip), Load, Import (file, share link, launchQueue), and New —
  first stashes the current session **in memory**: the captured `SongFile`
  **plus the live sampler `AudioBuffer` references**, then shows a toast
  (`song-undo-toast`) with an Undo action (~8 s). New keeps its confirm dialog
  (user decision); the toast follows a confirmed clear.
- **REQ-undo-restores-the-stashed-file** — Undo restores the stashed file
  (params, banks, chains, xy, sampler names), the sampler **buffers** (audio
  playable again immediately), the header label, and the slot dropdown's prior
  selection. The stash lives only in the toast's closure — dismissal/replacement
  releases the buffers (toast REQ-on-dismiss-fires-on-every-exit).
- **REQ-superseded-async-work-must-not-leak** — In-flight async work from a
  superseded apply must not leak into the current session: a monotonically
  increasing apply token invalidates project-zip clip decodes still pending when
  another apply (or Undo) lands. A demo still downloading is such work too: it
  is dropped, unapplied and unreported, when another demo is asked for or any
  apply lands before it arrives, so the last thing the user chose is what
  loads ([song-mode](song-mode.md) REQ-drop-in-demos-are-fetched-on-click). An import
  answered after another song was loaded still saves its slot, and leaves the loaded
  song's name and slot alone.
- **REQ-the-autosave-carries-names-not-clips** — This key carries `sampleNames`
  only; binary clips don't fit localStorage. Sampler *audio* is persisted
  separately in IndexedDB and restored alongside this session at boot — see
  [sample-persistence](sample-persistence.md), which owns that contract
  (including what happens when a clip is missing: the slot keeps the existing
  `.needs-reload` hint, i.e. this spec's original behaviour).
- **REQ-autosave-storage-failures-are-silent** — Storage failures (quota,
  private mode) are silent no-ops; the app never breaks because autosave
  couldn't write.
- **REQ-each-tab-autosaves-to-its-own-key** (v8) — **Each tab autosaves to its
  own key, and no tab can overwrite another's session.** This used to read
  "multi-tab is last-writer-wins on the single key — documented limitation, not
  defended against". It came due: with two tabs open, the one switched away from
  flushed its own, older session over the shared key, and the next boot restored
  *that*. Because [song-mode](song-mode.md) makes motion authoritative on apply,
  a stale session that predates a song's motion does not merely fail to restore
  it — it **blanks it**, silently, while params and patterns look untouched. A
  session's worth of automation went that way, which is what a safety net must
  never do.

  - **Identity.** A tab takes an id from `sessionStorage`, which survives that
    tab's own reload, and is the only open tab with it
    (REQ-a-copied-tab-takes-its-own-id). Its session lives at
    `websynth.session.<id>`. Writes therefore never collide: last-writer-wins is
    gone because there is no shared writer.
  - **Restore order.** Boot prefers **this tab's own** session (so a reload
    returns exactly where that tab was), and falls back to the **most recently
    saved** of any other — which is what keeps REQ-boot-restores-an-autosave-silently's "tab close loses nothing"
    true when the tab that did the work is gone.
  - **Bounded.** At most `MAX_SESSIONS` (3) are kept; a write prunes the oldest
    beyond that, never its own. A session is ~50-100 kB (no audio — clips live in
    IndexedDB, [sample-persistence](sample-persistence.md)), so the cap costs a
    fraction of the quota while covering the realistic number of open tabs.
  - **Quota.** If a write throws, the other tabs' sessions are pruned and it is
    retried **once** before standing down per REQ-autosave-storage-failures-are-silent. Storing more sessions must
    not make the safety net *more* likely to fail.
  - **Legacy.** The old single `websynth.session` key is still read as a restore
    candidate, so an existing session survives the upgrade. It is never written
    again.
  - **Storage disabled.** With no `sessionStorage` the id falls back to a
    constant, which is exactly the old single-key behaviour — degraded, not
    broken.
- **REQ-a-copied-tab-takes-its-own-id** — A duplicated tab, or a page this one opened,
  starts with a copy of `sessionStorage`, id included, and would write over the
  original's session. So a tab holds a Web Lock named after its id for as long as it
  is open. A boot that finds its id held mints a new one and restores the original's
  session as its starting point, clips included; from there the two are separate.
  - A reload can find the lock of the page it replaces not yet let go. It asks again
    for up to `TAB_CLAIM_TRIES` times, `TAB_CLAIM_RETRY_MS` apart, before it calls
    itself a copy, so a reload keeps its id. The claim runs beside the engine's boot,
    so only a copied tab can wait for it.
  - A closed, crashed or discarded tab holds nothing, so reopening it keeps its id.
  - Without Web Locks (an insecure origin) or `sessionStorage`, a copy shares the
    original's key: degraded, not broken.
- **REQ-a-sessions-clips-follow-it** (v10) — Every removal of a session key
  (the prune, the quota retry, an invalid payload, a clear) is announced
  (`onRemoved`), and every write of this tab's key says whether the key was new
  (`onWritten`). Through those two hooks a session's sampler clips live and die
  with it ([sample-persistence](sample-persistence.md)
  REQ-clips-go-with-their-session, REQ-a-session-is-written-before-its-clips).
- **REQ-stats-never-parses-the-payload** — **`stats()` never parses the
  payload.** It is called from the [debug panel](debug-panel.md)'s poll, and the
  payload is the entire session — megabytes once samples are in play — so
  `JSON.parse`-ing it to recover one number is out of proportion to the answer.
  `savedAt` is instead read by scanning a short **prefix** of the raw string:
  `write()` builds its object literal in a fixed order (`{ v, savedAt, base, file }`,
  REQ-the-autosave-key-lives-outside-song-keys) and `JSON.stringify` preserves
  it, so the value always lands in the first few dozen characters. The prefix
  bound is also what makes the scan *correct* — it cannot match a `savedAt`
  occurring later inside `file`. **Constraint: `savedAt` must stay ahead of
  `file` in `write()`'s literal.** If it ever moves, the scan degrades to
  `savedAt: null` (the same graceful path as a corrupt payload) rather than
  reporting a wrong time; `bytes` is unaffected either way.
- **REQ-the-undo-net-covers-the-session** (v5) — **The undo net covers the session,
  not the slot — so an import may not silently overwrite a saved slot.**
  REQ-undo-restores-the-stashed-file restores the in-memory session; it cannot
  restore a `localStorage` slot that `Song.saveSlot` has already replaced, so an
  unconfirmed overwrite is *unrecoverable*. An import whose song name collides
  with an existing slot therefore **asks first** (naming the slot), and on a
  decline the song still **applies to the session** — only the persistence is
  skipped, so nothing is lost either way. A non-colliding name saves as before.
  This matters because the name is attacker-chosen: a share link naming its song
  after a common slot ("My Song") would otherwise destroy that work at boot.
  Mirrors [presets](presets.md) REQ-preset-import-is-a-two-step-wizard ("never a
  blind merge") and [untrusted-input](untrusted-input.md)
  REQ-an-import-may-not-destroy-saved-work.
- **REQ-an-identical-slot-is-not-a-conflict** (v6) — **An identical slot is not
  a conflict.** The question REQ-the-undo-net-covers-the-session asks is "may I
  destroy this?", so it may only be asked when there is something to destroy: if
  the stored slot's bytes are *already* what saving this import would write, the
  write is a no-op and the prompt is pure noise. `planImportSave` therefore
  compares `Song.toJSON(file)` against the stored raw and reports a conflict
  only on a **difference**. Without this, "Replace it" never stuck — re-opening
  the same share link (or importing the same file after loading another song)
  re-asked forever, teaching the user that the dialog means nothing, which is
  exactly how a real overwrite gets waved through. The comparison is on the
  canonical compact string (ADR-011), so it is exact and order-sensitive: a
  same-song-different-encoding edge falls back to *asking*, which is the safe
  side. A **changed** song under a saved name still asks — that is
  REQ-the-undo-net-covers-the-session's whole point, and a slot the user chose
  to keep is theirs.
- **REQ-every-slot-write-is-guarded** (v7) — **Every write to a slot is guarded,
  not just the import one.** The Save button called `Song.saveSlot`
  unconditionally, so typing a name another song already used destroyed it with
  no dialog and no undo — the exact loss REQ-the-undo-net-covers-the-session
  exists to prevent, reached by a likelier route than a share link. Save
  therefore asks too, on the same content test
  (REQ-an-identical-slot-is-not-a-conflict), with one addition: it does **not**
  ask when the name is the slot **this session came from**. Re-saving your own
  song after an edit is the normal loop and must stay one click, whereas saving
  *onto* a name whose song you have not been working on is a Save-As over
  someone else's work. The panel tracks that provenance as `SongSession.slot` — the
  stored slot the session was last read from or written to, `null` after a demo,
  a New, or an import that did not persist — and it is stashed and restored with
  the undo net
  (REQ-every-destructive-apply-stashes-first/REQ-undo-restores-the-stashed-file),
  so Undo cannot leave the guard describing a session that no longer exists.
- **REQ-a-demo-click-never-writes-a-slot** (v7) — **A demo click never writes a
  slot.** Zip demos routed through the *import* path and so persisted
  themselves, while JSON and built-in demos did not: clicking `1973` could
  prompt to replace your saved `1973` while clicking `1979` silently ignored
  yours, and one of the two kinds quietly filled localStorage with copies of
  read-only content. Demos are content, not the user's work —
  `applyProjectBundle` persists only when the caller is an import. What remains
  of the collision is a *naming* one, and [song-mode](song-mode.md) REQ-one-name-two-songs-ask owns
  it: the demo button and the slot list can offer two different songs under one
  name, so the demo doors ask which was meant instead of guessing.

## Technical design

### Contract / public interface

```ts
// src/state/session-autosave.ts
export const SESSION_KEY = 'websynth.session';   // legacy: read-only (REQ-each-tab-autosaves-to-its-own-key)
// The live key is `websynth.session.<tabId>`, the id kept in sessionStorage.
export type SongValidator = (value: unknown) => SongValidation;   // validateSongFile, passed in (REQ-the-validator-loads-only-with-a-stored-session)
export class SessionAutosave {
  constructor(capture: () => SongFile, opts?: { debounceMs?: number; base?: () => string | null }); // default 1500; base: unsaved-changes.md
  attach(deps: { bus: ParamBus; patterns: PatternStore; arr: Arrangement; xy: XyPadStore }): void;
  touch(): void;             // arm/re-arm the debounce
  flush(): void;             // synchronous write if a save is pending
  suspend(): () => void;     // no write until the returned resume() (REQ-a-suspended-autosave-writes-nothing)
  payload(): string;         // what a write would store now (REQ-the-payload-can-be-had-without-a-write)
  static hasStored(): boolean;     // any session key stored — decides whether boot fetches the validator
  static load(validate: SongValidator): SongFile | null;  // validated; clears the key on corrupt payloads
  static loadSession(validate: SongValidator): { key: string; file: SongFile; base: string | null } | null;  // load() plus which key it came from, and its baseline
  static ownKey(): string;         // this tab's key
  static liveKeys(): string[];     // every stored session key, newest first
  static onRemoved(fn: (key: string) => void): () => void;  // any session key removed (REQ-each-tab-autosaves-to-its-own-key)
  onWritten(fn: (fresh: boolean) => void): () => void;      // this tab's key written; fresh = it was absent
  static clear(): void;
  static stats(): { bytes: number; savedAt: number | null } | null;  // REQ-stats-never-parses-the-payload's debug row
}
```

The capture callback is injected (closes over `Song.capture(bus, patterns,
arr, session.label || 'My Song', xy)` in `boot/autosaves.ts`) so the module depends only
on `song-validate`/`serialize`, not `song.ts`.

### Layer touchpoints & ordering

- Boot order (`main.ts`, with `boot/session-restore.ts` and `boot/autosaves.ts`): preset seed → **silent restore** (`SessionAutosave.load()`
  → `Song.apply` + `session.setActive`) → sampler-clip restore (awaited; see
  [sample-persistence](sample-persistence.md) REQ-boot-restores-clips-before-the-ui) → `mountApp` → construct +
  `attach()` the autosaver → share-link hook (unchanged position; applies over
  the restore via the import path).
- `song-session.ts` (`createSongSession`, the one owner of this state):
  `applyWithUndo(file, verb)` wraps the `apply` choke point — stash (file +
  `[...engine.sampler.buffers]` + picker value) → apply → toast. Used by the demo
  door (`demo-loader.ts`), Load and `applyProjectBundle` (`song-io.ts`);
  `startBlank()` is New's confirmed branch. `apply` bumps the apply token;
  `applyProjectBundle`'s sequential clip loop re-checks it before each `setBuffer`.
- Undo re-fires `setSampleName` per slot after restoring buffers — the meta
  event is what clears `.needs-reload` in the sampler panel (same idiom as the
  project-zip import).
- `Song.slotDiffers(file)` is the one primitive under REQ-an-identical-slot-is-not-a-conflict/REQ-every-slot-write-is-guarded:
  `store.readRaw(file.name)` compared to `Song.toJSON(file)` — absent slot **or**
  equal string ⇒ `false`. It stays in `song.ts` beside `saveSlot`, whose exact
  serialization it has to mirror. Above it sits one rule,
  `planSlotSave(file, from)` = `file.name !== from && slotDiffers(file)`, of which
  `planImportSave(file)` is the no-provenance case (`from = null`) — so the Save
  button and the import path cannot drift apart. The dialogs live in
  `song-io.ts` (`saveImportedSlot`) and `song-panel.ts` (the Save handler), which
  own the decisions the plan only describes — the `preset-file.ts` `planImport` idiom.
- `SongSession.slot` (REQ-every-slot-write-is-guarded) is a single `string | null`, set
  by Save and by a Load that resolved to a **stored** slot, cleared by demos /
  New / a non-persisting import, and carried in `SessionStash` so Undo restores
  it with the dropdown value it already stashes.

### Persistence

- `websynth.session.<tab>` — the autosaved session, one per tab (REQ-each-tab-autosaves-to-its-own-key). **Not**
  a song slot; invisible to `Song.list()`, which keys on `websynth.song.`.
- `websynth.session` — the pre-v8 single key. Read as a restore candidate and
  cleared by `clear()`, never written. **Removable at the next major** (see
  DEPLOYMENT.md → "Before a major version").
- `sessionStorage['websynth.session.tab']` — this tab's id. Deliberately *session*
  storage: it must die with the tab and survive that tab's reload.
- Sampler audio lives in IndexedDB, not here (REQ-the-autosave-carries-names-not-clips).
- Deliberately not persisted: the undo stash (memory only), any history.

## Scenarios (BDD)

```gherkin
Scenario: accidental demo click is undoable
  Given the user has an in-progress song with a loaded sampler clip
  When they click a demo button
  Then the demo applies and a toast offers Undo
  And clicking Undo restores their song including the audible sampler clip
# pinned by: e2e/session.spec.ts

Scenario: A second tab cannot overwrite the first tab's session (v8, REQ-each-tab-autosaves-to-its-own-key, regression)
  Given two tabs each with their own session
  When the second tab autosaves
  Then the first tab's stored session is untouched
  And each tab restores its own on reload
# pinned by: tests/state/session-autosave.test.ts

Scenario: A duplicated tab does not take over the original's session (REQ-a-copied-tab-takes-its-own-id, regression #251)
  Given an open tab with an autosaved session, and a duplicate of it
  When the duplicate boots
  Then it shows the original's song under a tab id of its own
  And after an edit in each, both reload with their own song
# pinned by: e2e/session.spec.ts, tests/state/session-autosave.test.ts

Scenario: A reload keeps its tab id while the old page lets go (REQ-a-copied-tab-takes-its-own-id, edge)
  Given the page being replaced still holds the id's lock when the new one asks
  When the lock is let go within the retries
  Then the tab keeps its id
# pinned by: tests/state/session-autosave.test.ts

Scenario: A closed tab's session is still restored (v8, REQ-each-tab-autosaves-to-its-own-key)
  Given a stored session belonging to a tab id this tab does not have
  And no session of this tab's own
  When the app boots
  Then the most recently saved session is restored
# pinned by: tests/state/session-autosave.test.ts

Scenario: Stored sessions stay bounded (v8, REQ-each-tab-autosaves-to-its-own-key)
  Given more than MAX_SESSIONS stored sessions
  When a tab writes
  Then the oldest beyond the cap are dropped and this tab's own is kept
# pinned by: tests/state/session-autosave.test.ts

Scenario: A session written before per-tab keys still restores (v8, REQ-each-tab-autosaves-to-its-own-key, edge)
  Given only the legacy websynth.session key
  When the app boots
  Then it is restored, and never written to again
# pinned by: tests/state/session-autosave.test.ts

Scenario: tab close loses nothing
  Given the user edited params and toggled drum steps
  When the debounce elapses and the page is reloaded
  Then the session restores silently at boot with the same state
# pinned by: e2e/session.spec.ts

Scenario: New still confirms, then offers Undo
  Given a non-empty session
  When the user clicks New and confirms the dialog
  Then the session clears and a toast offers Undo
  And Undo restores banks, chains, and sampler buffers
# pinned by: e2e/session.spec.ts

Scenario: playback never writes storage
  Given the transport is running with an enabled chain
  When bars elapse with no user edits
  Then no autosave write occurs (arrangement fingerprint unchanged)
# pinned by: tests/state/session-autosave.test.ts

Scenario: every kind of edit arms the autosave (v9, REQ-autosave-triggers-on-any-change, regression)
  Given an attached autosaver with nothing pending
  When the user edits a motion extra track's step or param, adds a bank,
    copies a bank into one they are not editing, or changes a slot transpose
  Then a write lands after the debounce
# pinned by: tests/state/session-autosave.test.ts

Scenario: automation never starves the debounce (REQ-playback-alone-never-rearms-the-debounce, regression)
  Given a motion lane sliding a param every frame while the transport runs
  When frames elapse well past the debounce window with no user edit
  Then no autosave write occurs
  And a subsequent real edit is still written 1.5 s later, while automation keeps writing
# pinned by: tests/state/session-autosave.test.ts, tests/audio/transport/motion-machine.test.ts

Scenario: stats reads the age without parsing the session (REQ-stats-never-parses-the-payload)
  Given a written autosave whose file is large
  When stats() is called
  Then savedAt matches the time it was written
  And no JSON.parse of the payload occurs
# pinned by: tests/state/session-autosave.test.ts (stats() — REQ-stats-never-parses-the-payload)

Scenario: stats survives a payload it cannot scan (REQ-stats-never-parses-the-payload, edge)
  Given a stored payload that is not the shape write() produces
  When stats() is called
  Then bytes is still its true length
  And savedAt is null
# pinned by: tests/state/session-autosave.test.ts

Scenario: A validator that will not load leaves the session alone (v11, REQ-the-validator-loads-only-with-a-stored-session, edge)
  Given websynth.session.<tab> holds a valid session
  And the song validator chunk fails to load
  When the app boots
  Then defaults load, a toast says the session was not restored
  And every session key and stored clip is still there
  And no edit made in this boot is autosaved over it
# pinned by: e2e/session.spec.ts (the chunk is routed to fail), tests/state/session-autosave.test.ts (hasStored)

Scenario: corrupt autosave falls back to a fresh boot
  Given websynth.session holds invalid JSON or a non-song payload
  When the app boots
  Then defaults load and the key is cleared
# pinned by: tests/state/session-autosave.test.ts

Scenario: an import confirms before overwriting a saved slot (v5, REQ-the-undo-net-covers-the-session)
  Given a saved slot named "My Song" holding different music
  When a shared song also named "My Song" is imported
  Then Song.planImportSave reports a conflict and writes nothing itself
  And the panel confirms, naming the slot, before Song.saveSlot runs
  And declining still applies the song to the session, leaving the slot intact
  And a song with an unused name — or a demo's name — saves without asking
# pinned by: tests/state/song-import-slot.test.ts (the plan; the dialog wiring is
#   song-io.ts's saveImportedSlot, following preset-file.ts planImport)

Scenario: re-importing the very same song does not re-ask (v6, REQ-an-identical-slot-is-not-a-conflict, regression)
  Given a song was imported and the user chose "Replace it"
  When the user loads another song and then imports that same song again
  Then Song.planImportSave reports no conflict
  And the slot is written without a dialog
# pinned by: tests/state/song-import-slot.test.ts

Scenario: an edited song under a saved name still asks (v6, REQ-an-identical-slot-is-not-a-conflict, boundary)
  Given a saved slot named "1973"
  When a song named "1973" with one changed step or param is imported
  Then Song.planImportSave still reports a conflict
# pinned by: tests/state/song-import-slot.test.ts

Scenario: Save asks before landing on another song's slot (v7, REQ-every-slot-write-is-guarded)
  Given a saved slot "Night Shift" holding a song the user is not working on
  When they Save the current session under the name "Night Shift"
  Then Song.planSlotSave reports a conflict, so a confirm runs before saveSlot
  And declining leaves both the slot and the session untouched
# pinned by: tests/state/song-import-slot.test.ts (the rule), e2e/song.spec.ts (the dialog)

Scenario: re-saving the song you are working on never asks (v7, REQ-every-slot-write-is-guarded)
  Given the session was loaded from — or last saved to — the slot "My Song"
  When the user edits a param and saves under "My Song" again
  Then planSlotSave reports no conflict and it saves silently
# pinned by: tests/state/song-import-slot.test.ts, e2e/song.spec.ts

Scenario: a demo click writes no slot (v7, REQ-a-demo-click-never-writes-a-slot, regression)
  Given the zip demo "1973" and the JSON demo "1979"
  When either is clicked
  Then the song applies with an Undo toast and no localStorage slot is created
  And a following Save under that name is guarded like any other (REQ-every-slot-write-is-guarded)
# pinned by: e2e/song.spec.ts

Scenario: undo mid-import cancels stale clip decodes
  Given a project-zip import is decoding clips
  When the user clicks Undo before decoding finishes
  Then remaining clips never overwrite the restored session's slots
# pinned by: apply-token guard in song-io.ts (applyProjectBundle)

Scenario: A suspended autosave writes nothing, not even on unload (REQ-a-suspended-autosave-writes-nothing, regression)
  Given a pending save
  When the autosave is suspended and the page is hidden or unloads
  Then no session key is written
  When it is resumed
  Then the pending edit is saved after the debounce
# pinned by: tests/state/session-autosave.test.ts

Scenario: A song loaded while an import asks keeps its own slot (REQ-superseded-async-work-must-not-leak, regression #262)
  Given an import is asking whether to replace a saved song
  When another song is loaded, and the question is then answered yes
  Then the import is saved and listed, and the loaded song's slot and picker entry stay
# pinned by: tests/ui/song-io.test.ts

Scenario: The last demo clicked is the one that loads (REQ-superseded-async-work-must-not-leak, regression)
  Given a fetched demo is still downloading
  When another demo is clicked, or a song is loaded, imported or started blank, before it arrives
  Then the first download is dropped when it lands: not applied, no picker change, no error dialog
  And the song on screen is the one chosen last
  # the bug: whichever download finished last won, so a slow zip demo replaced the demo clicked after it
# pinned by: tests/ui/demo-loader.test.ts
```

## Tests & verification

- Unit: `tests/state/session-autosave.test.ts` (storage mock + fake timers) —
  `npm test`
- E2E: `e2e/session.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`
- Dev-bridge assertions: `window.__synth.bus.get(...)`, `__synth.patterns`

## Open questions / future

- A "Restore previous session?" affordance if silent restore ever proves
  surprising (no evidence yet).
