# Presets

```yaml
id: presets
status: implemented
version: 26
owner: core
related:
  - architecture
  - song-mode
  - dropdown               # REQ-a-songs-sound-is-a-selectable-entry's pinned entry + its divider
  - demo-library           # the shelf REQ-a-songs-sound-is-a-selectable-entry exists to make auditionable
  - param-reset-baseline
  - paste-import
  - ai-prompt
  - preset-authoring
  - dialog
  - runtime-performance
  - ../decisions/adr-014-dont-make-me-think
source:
  - src/state/preset.ts
  - src/state/preset-basic.ts
  - src/state/factory-presets.ts
  - src/state/preset-file.ts             # pure file build/parse
  - src/state/import-plan.ts             # planImport, shared with drum-kits.md
  - src/state/snapshot.ts                # sameSnapshot + the defensive slot read, shared with drum-kits.md
  - src/state/preset-validate.ts         # the file format + its validator (preset-authoring.md)
  - src/state/serialize.ts               # compactParams (export precision)
  - src/state/preset-session.ts          # isPatchParam/patchSnapshot + the song-sound slot
  - src/audio/engine.ts                  # main.ts seeds on boot
  - src/ui/shell/header.ts               # preset-select dropdown + the manager button
  - src/ui/shell/preset-pick.ts
  - src/ui/panels/song-session.ts        # SongSession.apply pins the song's sound
  - src/ui/components/preset-manager-modal.ts # save / export / import
  - src/ui/components/library-manager.ts   # the review, problem and delete steps, shared with drum-kits.md
```

Save/recall of a **sound** (the scalar param snapshot only) — distinct from a
[song](song-mode.md), which also captures patterns and chains.

## Background / Why

A preset is just the sound's slice of a `ParamBus.snapshot()` (a `Record<string, number>`), so saving
and loading are trivial bus operations and any new sound param is captured automatically.
The factory names ship at boot, so the dropdown is never empty. A preset is
only a sound (REQ-a-preset-is-only-a-sound).

Two files let a sound leave the browser, with the vintage naming: a **preset** is
one sound, a **bank** a collection (Roland JX/Juno: PATCH + BANK; Yamaha DX7:
VOICE + 32-VOICE BANK). "Patch" is deliberately *not* used for the collection.

The header's single Save button opens one **manager** modal rather than
sprouting four sibling buttons in an already-crowded header
([responsive-header](responsive-header.md)) — one obvious door to everything you
can do with a sound ([ADR-014](../decisions/adr-014-dont-make-me-think.md) law 1).

## Requirements

- **REQ-a-preset-is-a-snapshot** — A preset is a `Snapshot` (`Record<string,
  number>`) = `patchSnapshot(savedParams(bus.snapshot()))` — every sound param
  (REQ-a-preset-is-only-a-sound) except the `UNSAVED_PARAMS` (`master.expression`, `master.pitchBend`;
  [midi-input](midi-input.md) REQ-cc11-is-expression, REQ-the-pitch-wheel-is-never-saved), so a
  pedal left heel-down or a wheel held off-centre never saves into a sound.
- **REQ-factory-presets-span-the-instrument-families** — The factory presets
  (`FACTORY_NAMES`) are seeded by `ensureFactoryPresets()` after boot (if absent,
  or an older seed — REQ-an-older-factory-seed-is-refreshed). Seventeen cover
  the core instrument families: basses (`bass`, `upright`, `pbass`, `reese`,
  `acid` on ACID), keys (`piano`, `rhodes`, `b3`, `bells`), ensemble/poly (`pad`,
  `solina`, `brass`), leads/plucks (`lead`, `pluck`, `summer`), FX basses
  (`wobble`) and the boot patch `basic`. The rest are **showcases**, each built
  on something the plain synth cannot do, so its A/B is one switch or knob:
  three for SCREAM (`ember`, `vellum`, `prism`) and one for each later filter
  model, in model order (`hollow`, `rasp`, `squelch`, `vox`, `breath`, `tank`;
  [filter-models](filter-models.md)), and five for FM (`tines`, `chime`,
  `growl`), ring mod (`clang`) and hard sync (`tear`)
  ([cross-modulation](cross-modulation.md), [oscillator-sync](oscillator-sync.md)),
  the arp (`cascade`), and [custom waves](custom-waves.md) (`frost`, `aria`, `pipes`).
  Each sound's character is written beside it in `factory-presets.ts`.
- **REQ-a-factory-preset-sets-the-full-sound** — Every factory preset sets the
  **full sound** (all osc/sub/unison/ drift/mixer/glide/filter/env/LFO params —
  *both* LFOs, including their `.sync` — plus every synth-FX `.on` flag), so
  switching between factory presets is deterministic: no param from the previous
  patch leaks through.
  - The loader also resets what a preset omits
    (REQ-loading-a-preset-starts-from-the-default-sound), but a bank file must
    stand on its own, and every new param can slip it, so a test pins it.
  - Every bank pins `osc1.fm`, `osc1.ring`, `osc2.sync`, both `pulseWidth`s, the
    six `mod.N.src` and `arp.on` unconditionally, from one shared `PLAIN_VOICE`
    baseline each bank spreads first (with the values most banks share), so each
    bank lists only what defines it and the bank stays small
    (REQ-the-factory-bank-loads-after-boot).
    `fx.reverb.on` is kept in every bank: an effect on by default would switch on,
    unasked, in a bank that forgot it.
  - **Engaged-only sub-params.** `osc2.syncPitch`, a matrix row's `dst` / `amt`,
    the arp's settings,
    and every FX sub-param including its tempo lock (a bank that sets
    `fx.delay.on: 1` also sets `fx.delay.sync`, [tempo-lock](tempo-lock.md)
    REQ-sync-defaults-to-free) are pinned only where the switch is engaged; a
    bypassed effect's settings are inert. The pinning test has the same scope.
- **REQ-an-older-factory-seed-is-refreshed** — `ensureFactoryPresets()`
  re-seeds a stored factory slot when **every sound entry it holds equals the
  current factory definition, or the value that entry shipped with before** a
  retune listed in `RETUNED` (`factory-presets.ts`), and it is not already the
  current definition. Such a slot is an older seed, not an edit. An entry that is no longer a sound param
  (`isPatchParam` false, like the `master.volume` older seeds carry) is ignored,
  since `apply` would drop it anyway. A Save writes every sound param but an empty drawing (hundreds of them),
  so a user's own copy is never a subset of a ~50-key factory bank. A stale seed
  sounds wrong (a newer factory value is not the default the loader fills in),
  shows as modified and exports stale. So once the bank is in, `load()` serves
  the current definition over an older seed even before (or without) the rewrite.
  - A slot that differs on any other value is kept: an edit and a factory value
    retuned between releases look alike, and the user's sound wins. So a release
    that retunes a value adds the old one to `RETUNED`, or returning players keep it.
  - A seed the storage refuses is skipped, never thrown out of the boot
    ([storage-failures](storage-failures.md) REQ-seeding-never-fails-the-boot).
- **REQ-list-merges-factory-and-user-names** — `list()` merges factory names
  with stored user names, sorted.
- **REQ-the-factory-bank-loads-after-boot** — Only `FACTORY_NAMES` and the
  boot patch (`BASIC_PRESET`) are on the boot path; the sounds sit behind one
  shared, retrying `import()`, `Presets.ready()`, seeded after boot. Until it
  lands, `load()` gives `basic` the boot patch and other unstored factory names
  `null`, and `factory()` throws.
  - **A header pick** of a factory name waits for the bank while it loads,
    stored or not (a stored slot may be an older seed). If it fails, a stored
    slot plays quietly; an unstored name reports it
    ([lazy-load-failure](lazy-load-failure.md)) and changes nothing. A waiting
    pick is dropped if a later pick, or another route (song load, Save:
    `PresetSession.generation`), made a sound active; an edit does not drop it.
  - **The preset manager** opens without the bank if it fails: `modified()`
    counts only non-factory names, 'All' lists and exports only what it can
    read and says how many it left out, and an unread name is an import
    conflict (REQ-preset-import-is-a-two-step-wizard).
- **REQ-loading-a-preset-is-a-bulk-apply** — Loading a preset restores params
  via the bus (a bulk apply, not seen as an edit). The bulk apply also refreshes
  the per-param **reset baseline**, so a knob double-tap returns to the loaded
  preset value (see [param-reset-baseline](param-reset-baseline.md)).
  Save-preset marks the baseline too.
- **REQ-loading-a-preset-starts-from-the-default-sound** — `Presets.apply`
  first sets every **sound** param the preset omits to its registered default,
  then restores the preset, in one bulk apply. A sound param is one
  `isPatchParam` counts (it marks the selector dirty). Two families are not, so a
  preset leaves them alone:
  - `scale.*` and `chord.*`, the key: it belongs to the song being played, not
    to a sound auditioned over it.
  - `fx.master.*`, the master compressor: it is mastering for everything, and no
    factory preset sets it.

  The synth's EQ (`fx.eq.*`, the curve as well as `on`) is **part of the sound**
  and resets with it: a preset that does not set an EQ loads flat, so no curve
  dialled for the previous patch colours the next one. This is deliberate; the
  EQ is in the synth's FX chain, not on the master.

  Why: a preset saved before a param existed does not mention it, and must not
  inherit the previous patch's value (FM from `tines` under an old preset). With
  ADR-006 every default is a no-op, so starting from defaults reproduces the sound
  as saved, for factory banks, user presets, imports and every param still to
  come. The reset baselines follow, so a double-tap on an omitted param returns to
  its default.
- **REQ-a-preset-is-only-a-sound** — **A preset holds a sound and nothing
  else.** One predicate, `isPatchParam` (`preset-session.ts`), decides what a
  sound is: the synth voice, its FX, its arp ([arpeggiator](arpeggiator.md)
  REQ-the-arp-is-part-of-the-sound) and its own LEVEL, `mixer.level`
  ([channel-strip](channel-strip.md) REQ-the-synth-level-belongs-to-the-sound). It
  is not the song's machines, the key, the master volume or the master compressor
  (REQ-loading-a-preset-starts-from-the-default-sound).
  `Presets.capture` keeps only those (`patchSnapshot`), `Presets.apply` resets
  and applies only those, dropping any other id from the snapshot it is given
  (after REQ-an-older-preset-keeps-its-level has read `master.volume`),
  and expansion fills in only those. The dirty marker, the song pin, the
  parameter catalogue and the preset guide use the same predicate, so they cannot
  disagree. So Save, Export and loading agree, and a preset picked mid-song never
  moves the tempo, the key or the player's volume, switches the sequencers or
  motion lanes, or changes the drum and sampler buses' FX. Re-selecting a song's own sound leaves
  its key alone too, as it leaves its tempo. An older or hand-written file may still
  carry song-level keys: they stay in the file, are ignored on load, and the import
  wizard says so ([preset-authoring](preset-authoring.md)
  REQ-semantic-validation-needs-the-bus).
- **REQ-an-older-preset-keeps-its-level** — A preset saved before
  `master.volume` stopped being a sound param carries its own volume, which used
  to set the player's when it was picked. `upgradePresetVolume` turns it into the
  sound's level, relative to the volume's default (0.8), so the user's presets
  keep their balance: an offset of 40·log10(`master.volume` / 0.8) dB goes to
  `fx.dist.level` when the preset's Dirt is on (after Dirt, so its character is
  kept) and to `mixer.level` otherwise, clamped to that param's range. A preset
  that already names either level is left alone. `Presets.apply` runs it, so
  every door (the selector, a `#preset=` link, an imported file or bank) gets it.
- **REQ-the-active-preset-name-is-session-state** — The active preset name is
  tracked by the session (shared with songs).
- **REQ-preset-save-rounds-to-four-figures** — `save()` rounds the snapshot to 4
  significant figures (`compactParams`, shared with song export per
  [ADR-011](../decisions/adr-011-export-precision-and-default-sparse-serialization.md))
  before writing — clean JSON, no audible change. `capture()` stays
  full-precision (live state is untouched; rounding is a serialization-boundary
  concern). It also leaves out an empty drawing ([custom-waves](custom-waves.md)
  REQ-an-empty-drawing-is-not-saved).

### Files

- **REQ-two-preset-file-shapes** — **Two file shapes**, both plain JSON carrying
  a `format` tag and a `version`, both rounded at the boundary like `save()`
  (REQ-preset-save-rounds-to-four-figures): a **preset** file
  `<name>.preset.websynth.json` holds one sound, and a **bank** file
  `<name>.bank.websynth.json` holds many, keyed by preset name.
- **REQ-modified-is-computed-not-tracked** — **"Modified or new" is computed,
  not tracked.** `Presets.modified()` returns every stored preset whose rounded
  snapshot differs from its factory definition, plus every preset whose name is
  not a factory name. No dirty flag is persisted, so it can never go stale or
  need migrating. Export-bank offers
  this set by default and "all" as the alternative.
- **REQ-one-door-for-saving** — **One door.** The header Save button (testid
  `preset-save`) opens the **preset manager** modal offering
  seven actions: *Save current sound*, *Export preset*, *Share link*,
  *Export bank*, *Import*,
  *AI Prompt* ([ai-prompt](ai-prompt.md) REQ-one-window-serves-songs-and-sounds)
  and *Delete or revert*.
  Export-preset exports the **live** sound under the
  session's name — the same thing Save would store — so the two actions can
  never disagree. A name is at most 50 characters at every door — the Save
  prompt, an import, the store itself ([untrusted-input](untrusted-input.md)
  REQ-names-are-capped).
- **REQ-preset-import-is-a-two-step-wizard** — **Import is a two-step wizard,
  never a blind merge.** Choosing a file moves the modal to a **review** step
  listing every incoming preset with a status: `new`, `identical` (byte-equal to
  what is stored — nothing to do), or `conflict` (same name, different sound). A
  conflict **policy** applies to the whole import — `rename` (default: keep
  both, appending the first ` 2`, ` 3`, … that neither the store nor the import
  uses, so no two rows are written to one name), `overwrite`, or `skip` — and
  the confirm button states the exact count it will write. Nothing is written
  until confirm. A taken name whose sound cannot be read (an unloaded factory
  sound, a corrupt slot) is a `conflict`, never `new`.
- **REQ-a-malformed-preset-is-refused-with-a-reason** — **A malformed or
  wrong-typed file is refused with a reason**, not silently ignored: a non-JSON
  file, a JSON file with the wrong `format` tag, or a bank whose `presets` map
  is absent/empty each report what was wrong — *every* reason it found, not the
  first (REQ-the-preset-wizard-reports-every-problem). Symmetrically, dropping a
  **preset or bank** file on the *song* Import button
  ([song-mode](song-mode.md)) is detected and answered with a pointer to Preset
  ▸ Import rather than a generic "invalid song" — the two file families share
  the `.websynth.json` tail, so users will mix them up
  ([ADR-014](../decisions/adr-014-dont-make-me-think.md) law 1). The **paste**
  door ([paste-import](paste-import.md)) has no wrong door to point at: both
  families arrive through one textarea, so a pasted preset/bank is *routed* into
  this wizard (opening straight on its review step via
  `PresetManagerOptions.initialImport`) instead of being refused.
- **REQ-importing-never-changes-the-live-sound** — **Importing never changes the
  live sound.** Presets land in `localStorage` and the dropdown; the currently
  loaded patch is untouched, so an import cannot destroy unsaved work. Loading
  one afterwards is a normal REQ-loading-a-preset-is-a-bulk-apply selection.

### The loaded song's sound

- **REQ-a-songs-sound-is-a-selectable-entry** — **A loaded song's sound is a
  selectable entry, not just a label** (REQ-the-active-preset-name-is-session-state),
  so auditioning presets against a demo never loses the demo's sound. The song's
  patch is **pinned as the first option**, labelled with the
  song's name and separated from the preset list by a divider
  ([dropdown](dropdown.md) REQ-a-list-can-be-split-by-dividers). Selecting it re-applies that patch exactly as
  REQ-loading-a-preset-is-a-bulk-apply applies a preset, baselines included.
  - **Patch params only.** What is pinned is `patchSnapshot(bus.snapshot())` —
    the ids `isPatchParam` accepts, already the definition the dirty marker
    uses. So `transport.bpm`, the drum kit, the sampler and the sequencer are
    *not* restored: comparing sounds mid-demo must not silently undo a tempo
    tweak or a drum edit. Returning to the song's **arrangement** is what a song
    load is for; this is its sound.
  - **Captured after the apply, not from `file.params`.** `Song.apply` runs
    `bus.resetDefaults()` then `bus.restore(file.params)`, so the post-apply
    snapshot is the *effective* patch. Reading `file.params` instead would pin a
    sparse map and re-open exactly the leak REQ-a-factory-preset-sets-the-full-sound closes for factory presets.
  - **Transient and single-slot.** It lives in `PresetSession`, is replaced by the
    next song load, and is never written to `localStorage` — the preset library is
    the user's, and auditioning nineteen demos must not leave nineteen presets in
    it. It survives a reload only because [session-autosave](session-autosave.md)
    restores the song itself, which re-pins it.
  - **A name collision resolves to the song.** If a stored preset shares the
    song's name, the preset is filtered out of the list while the song is loaded:
    one row per label, and the pinned sound wins.

- **REQ-rebuilding-options-never-relabels** (regression) — **Rebuilding the
  options never relabels the selector.** [dropdown](dropdown.md)
  REQ-selecting-an-option-closes-the-menu has `setOptions` fall back to the
  first option when the current value is absent from the new list — and the
  displayed value is *often* absent here, because a song name
  (REQ-a-songs-sound-is-a-selectable-entry) or a dirty marker (`"Ember *"`) is
  not a preset name, and `onPresetsChanged` fires on **import**, which changes no
  sound (REQ-importing-never-changes-the-live-sound). Every rebuild therefore
  re-asserts `setValue(session.display)` afterwards, so the session stays the
  single source of what the selector reads.

- **REQ-motion-is-not-part-of-a-sound** — **The motion sequencer is not
  part of a sound.** `motion.` is in `NON_PATCH_PREFIXES` with `transport.`,
  `seq.`, `drum.` and `sampler.` ([meter](meter.md)
  REQ-motion-joins-the-non-patch-prefixes), so auditioning a sound never switches a
  song's automation off. An old preset carrying `motion.*` keys keeps them in its
  file; they are ignored on load (REQ-a-preset-is-only-a-sound).

- **REQ-the-preset-wizard-reports-every-problem** — **The wizard reports
  every problem, not the first**, so a bank with five malformed presets costs one
  round trip, not five. The validator collects up to `MAX_ERRORS` (50) and this
  strip is the **only** place they are ever shown:
  the paste door raises no dialog of its own ([paste-import](paste-import.md)
  REQ-paste-confirm-routes-by-kind), so it lands here too.

  The strip therefore:
  - **lists every message**, one row each, inside the *same* bounded scroll box
    the review step already uses (`.reviewList` metrics) — so nothing is hidden
    and the home rows below it stay reachable;
  - opens with a count line naming what happened (`10 errors — nothing was
    imported`), keeping the `Could not read that file.` fallback for an empty
    array;
  - carries a **Copy errors** control (`preset-import-copy`) built from the error
    array via [`buildFailureReport`](failure-report.md), not scraped from the
    rows. It reuses `copyText` / `flashCopied` directly rather than
    [dialog](dialog.md) REQ-an-alert-may-offer-copyable-text's `copyable`, because this is a `div` inside a
    `Modal`, not an alert — the mechanism is shared, the `dialog-copy` id is not.

  **Warnings are shown too, on the review step** (`validatePresetPayload`'s
  `ok: true` branch carries them, e.g. a key that will be ignored). They appear next to the rows
  the user is deciding about, and they never block Import: a warning says what
  will not survive the load, not that the file is unusable
  ([preset-authoring](preset-authoring.md) REQ-semantic-severity-is-the-callers-choice).

- **REQ-a-stored-preset-can-be-deleted** — **A stored preset can be
  deleted.** The manager's **Delete or revert…** row
  (`preset-mgr-delete`) opens a third step listing exactly the presets
  `Presets.modified()` names (REQ-modified-is-computed-not-tracked) — the ones
  there is something to undo — each with one action named for its outcome:
  - a **user** preset → **Delete**: `Presets.remove(name)` drops the slot and its
    index entry, and it leaves the selector;
  - an **edited factory** preset → **Revert**: the same `remove`, after which
    `load()` falls back to the factory definition — the stored edit is gone, the
    name stays, and the factory sound is back under it.

  Each asks first (`confirmDialog`, danger), naming what will happen. **Neither
  changes the live sound** (REQ-importing-never-changes-the-live-sound's
  reasoning: a manager action is not an audition). If the removed preset was the
  active one, the selector marks the session edited (`*`), because what you hear
  is no longer what that entry holds — Save puts it back. The step's empty state
  says there is nothing to delete, rather than hiding the row: a door that
  appears and disappears is harder to find again. Factory presets that were
  never edited are not listed; there is nothing of yours to remove.

## Technical design

### Contract / public interface

```yaml
Presets:  # src/state/preset.ts
  ready(): Promise<FactoryBank>       # one shared, retrying import()
  bankLoaded(): boolean
  factory(): FactoryBank              # throws until ready() resolved
  list(): string[]                    # factory ∪ stored, sorted
  ensureFactoryPresets(): Promise<void>   # seed / refresh once the bank loads; never rejects
  save(name, snap) / load(name)       # localStorage websynth.preset.*
  capture(bus) / apply(bus, snap)
  modified(): string[]                # REQ-modified-is-computed-not-tracked — differs-from-factory ∪ user-made
  entries(names): Record<name, Snapshot>   # snapshots for a name list

preset-file.ts:  # PURE: no localStorage, no DOM, no ParamBus
  buildPresetFile(name, snap): PresetFile
  buildBankFile(name, entries): PresetBankFile
  parsePresetPayload(text): PresetParse       # JSON.parse + validatePresetPayload (no bus)
  # the format tags + file/parse types are defined in preset-validate.ts and
  # re-exported here, so this stays the one door — see preset-authoring.md REQ-preset-file-format
  presetFilename(name) / bankFilename(name)   # sanitized, like Song.download
  # re-exported from the modules shared with drum-kits.md:
  planImport(incoming, existing, policy, unreadable?): ImportPlan   # import-plan.ts, REQ-preset-import-is-a-two-step-wizard, pure
  sameSnapshot(a, b): boolean                 # snapshot.ts, rounded-value equality (REQ-modified-is-computed-not-tracked)

library-manager.ts:  # the steps both managers share
  openLibraryManager(opts): LibraryManager    # opts: the home rows, store, parser, delete wording, testid prefix
  saveNamed(opts): Promise<string | null>     # ask for a name, write, report; null = nothing was stored

preset-session.ts:  # PURE: no localStorage, no DOM
  isPatchParam(id): boolean                   # what a sound is (REQ-a-preset-is-only-a-sound)
  patchSnapshot(snap): Snapshot               # the isPatchParam half of a snapshot
  PresetSession:
    label / dirty / display                   # display = label + ' *' once dirty
    setActive(name)                           # a preset became active; songSound untouched
    setActiveSong(name, patch)                # REQ-a-songs-sound-is-a-selectable-entry — pin + setActive(name)
    songSound: { name, patch } | null         # the one transient slot
    generation: number                        # bumped by every setActive
    markDirty() / subscribe(fn)

createPresetPicker(deps)  # src/ui/shell/preset-pick.ts — the header pick

openPresetManagerModal(opts)  # src/ui/components/preset-manager-modal.ts
  # opts: { bus, session, onPresetsChanged(): void, openAiPrompt(): void, initialImport?: PresetParse }
  # initialImport: the paste door's entry (paste-import.md REQ-paste-confirm-routes-by-kind)
```

`setActive` deliberately does **not** clear `songSound`: picking a preset is the
act REQ-a-songs-sound-is-a-selectable-entry exists to make survivable, so it must not unpin the thing you are
comparing against. Only another `setActiveSong` replaces it.

`preset-file.ts` holds **no** browser state on purpose: the whole import
decision (`planImport`) is a pure function of *incoming × existing × policy*, so
the wizard's counts are unit-testable without a DOM or a `Storage` mock, and the
modal is left with nothing but rendering.

### Data shapes

```yaml
PresetFile:
  format: "websynth-preset"
  version: 1
  name: string
  params: { <paramId>: number }        # rounded to 4 sig-figs

PresetBankFile:
  format: "websynth-preset-bank"
  version: 1
  name: string
  presets: { <presetName>: { <paramId>: number } }

PresetParse:                            # discriminated on ok/kind
  ok: true,  kind: "preset" | "bank",  name: string,  presets: {name: Snapshot},
             warnings?: string[]        # ride the ok:true branch (preset-authoring REQ-semantic-validation-needs-the-bus)
  ok: false, errors: string[]

ImportPolicy: rename | overwrite | skip
ImportPlan:
  rows:   [ { source: string, target: string, status } ]   # EVERY incoming preset,
                                                           # in file order — REQ-preset-import-is-a-two-step-wizard's review list
  writes: [ ... ]                                          # the subset confirm applies
  counts: { new: n, identical: n, conflict: n, writes: n }
# status: new | identical | conflict
```

A parsed **preset** file collapses to a one-entry `presets` map, so the review
step and the writer handle one shape (REQ-preset-import-is-a-two-step-wizard) rather than branching per kind.

### Layer touchpoints & ordering

```yaml
header.ts:     presetOptions()  = songSound ? [song.name, ...list() minus that name]
                                            : Presets.list()          # REQ-a-songs-sound-is-a-selectable-entry
               refreshPresetOptions() = setOptions(presetOptions(), {dividerAfter})
                                        THEN setValue(session.display) # REQ-rebuilding-options-never-relabels
               session.subscribe(refreshPresetOptions)   # label, dirty and pin in one
               preset-save button -> openPresetManagerModal({ bus, session,
                 onPresetsChanged: refreshPresetOptions })
dropdown pick: createPresetPicker — the song's sound, or Presets.load -> Presets.apply,
                 then session.setActive(name)   # REQ-the-factory-bank-loads-after-boot
song-session:  apply -> Song.apply(...) -> session.setActiveSong(
                 file.name, patchSnapshot(bus.snapshot()))             # REQ-a-songs-sound-is-a-selectable-entry
session-restore: autosave restore -> Song.apply -> session.setActiveSong(...)  # same
modal save:    promptDialog (dialog.md) -> Presets.save -> bus.setBaselines(snap)
                 -> session.setActive(name)
modal export:  buildPresetFile / buildBankFile -> Blob -> <a download>
modal import:  <input type=file> -> parsePresetPayload(text, bus) -> planImport -> review
                 -> confirm: Presets.save per write, then onPresetsChanged()
               !ok -> preset-import-errors: count line + a row per message in the
                      .reviewList scroll box + preset-import-copy   # REQ-the-preset-wizard-reports-every-problem
               ok  -> preset-import-warnings on the review step, above the actions;
                      never disables preset-import-confirm
song-io:       importBytes gains the preset/bank sniff (REQ-a-malformed-preset-is-refused-with-a-reason)
```

Ordering that matters: `bus.setBaselines(snap)` runs on **save**, not on import —
an import never touches the live patch (REQ-importing-never-changes-the-live-sound), so the double-tap reset target
must not move. And `setValue` runs **after** `setOptions`, never before: the
rebuild is what strands the label (REQ-rebuilding-options-never-relabels).

`SongSession.apply` is the one choke point every song apply already routes through
(`applyDemo`, `loadStoredSlot`, `applyProjectBundle`, the share-link and file
importers), so REQ-a-songs-sound-is-a-selectable-entry's pin cannot be reintroduced-around by a new load surface.

### Persistence

```yaml
localStorage:
  websynth.preset.<name> : a Snapshot (JSON), values rounded to 4 sig-figs on save()
  websynth.preset.index  : preset name index — factory AND user. ensureFactoryPresets()
                           seeds every factory name, and list() unions it with
                           FACTORY_NAMES rather than trusting either alone
files:
  <name>.preset.websynth.json : PresetFile
  <name>.bank.websynth.json   : PresetBankFile
NOT in a preset: patterns / banks / chains (those belong to a SongFile)
NOT persisted:   the "modified" set (REQ-modified-is-computed-not-tracked — derived on demand, never stored)
NOT persisted:   PresetSession.songSound (REQ-a-songs-sound-is-a-selectable-entry — transient; the autosaved song
                 re-pins it on restore, so it needs no storage of its own)
```

## Scenarios (BDD)

```gherkin
Scenario: A user preset is deleted, an edited factory one reverted (REQ-a-stored-preset-can-be-deleted)
  Given a user preset "My Lead" and an edited factory preset "bass"
  When the manager's Delete or revert step is opened
  Then it lists "My Lead" with Delete and "bass" with Revert, and no unedited factory preset
  When Delete on "My Lead" is confirmed
  Then "My Lead" is gone from storage and the selector
  When Revert on "bass" is confirmed
  Then loading "bass" yields the factory sound again
  And the live sound did not change either time
# pinned by: tests/state/preset.test.ts, tests/ui/preset-manager-modal.test.ts

Scenario: Removing the active preset marks the session edited (REQ-a-stored-preset-can-be-deleted, edge)
  Given "My Lead" is the active preset
  When it is deleted
  Then the selector shows "My Lead *" and what you hear is unchanged
# pinned by: tests/ui/preset-manager-modal.test.ts

Scenario: Saving then loading a preset round-trips the sound
  Given the user tweaks several knobs and saves "MyLead"
  When they load another preset then reload "MyLead"
  Then bus values match the saved snapshot
# pinned by: tests/state/preset.test.ts, e2e/presets.spec.ts

Scenario: No factory preset can leak an LFO param (regression, REQ-a-factory-preset-sets-the-full-sound)
  Given every factory bank
  Then each one sets all five params of both LFOs, sync included
  So switching from a patch with an armed LFO cannot carry it into the next
# pinned by: tests/state/preset.test.ts

Scenario: No factory preset can leak an FX tempo lock (regression, REQ-a-factory-preset-sets-the-full-sound)
  Given every factory bank that engages the wah, phaser or delay
  Then that bank also sets the effect's .sync
  So switching from a tempo-locked patch cannot carry the division into the next
# pinned by: tests/state/preset.test.ts

Scenario: Save names the preset via the custom prompt dialog
  Given the preset manager is open
  When the user picks Save, types a name in dialog-input, and confirms
  Then the preset persists under that name (no native prompt is used)
# pinned by: e2e/presets.spec.ts

Scenario: Factory presets seed once (edge)
  Given a fresh localStorage
  When the app boots
  Then every factory preset exists; a second boot does not overwrite edited copies
# pinned by: tests/state/preset.test.ts

Scenario: An older factory seed is refreshed, an edit is not (REQ-an-older-factory-seed-is-refreshed)
  Given a stored "basic" that is the current factory bank minus its newer keys
  And a stored "lead" with one value changed
  When the app boots
  Then "basic" holds the current factory bank and is not counted as modified
  And "lead" keeps the user's value
# pinned by: tests/state/preset.test.ts

Scenario: An older seed not yet rewritten loads as the current sound (regression, REQ-an-older-factory-seed-is-refreshed)
  Given a stored "ember" that is the current factory sound minus its newer keys
  When the bank has loaded but the slot was not rewritten
  Then load() gives the current "ember", not counted as modified
# pinned by: tests/state/preset.test.ts

Scenario: A seed from before the volume moved is refreshed (regression, REQ-an-older-factory-seed-is-refreshed)
  Given a stored "pad" that is the previous release's seed: master.volume 0.75, no mixer.level
  When the app boots
  Then "pad" holds the current factory sound, with its mixer.level, and is not counted as modified
# pinned by: tests/state/preset.test.ts

Scenario: A seed from before a retune is refreshed (regression, REQ-an-older-factory-seed-is-refreshed)
  Given a stored "piano" that is v2.27's seed: every current key, reverb size 0.35
  And a stored "aria" that is v2.27's seed with another cutoff
  When the app boots
  Then "piano" holds the current factory sound and is not counted as modified
  And "aria" keeps the user's cutoff and the size it had
# pinned by: tests/state/preset.test.ts

Scenario: An older preset keeps its level (REQ-an-older-preset-keeps-its-level)
  Given a user preset saved with master.volume 0.4 and Dirt off
  And one saved with master.volume 0.4 and Dirt on
  When each is applied
  Then the first sets mixer.level to 40·log10(0.4/0.8) dB and the second fx.dist.level to the same
  And neither moves master.volume
  And a preset that names mixer.level is applied as stored
# pinned by: tests/state/preset.test.ts

Scenario: A factory pick waits for the bank and yields to another route (regression, REQ-the-factory-bank-loads-after-boot)
  Given "ember" is stored and picked while the bank is still loading
  Then nothing applies until the bank lands, then the corrected sound does
  And a demo loaded meanwhile wins; an edit meanwhile does not drop the pick
# pinned by: tests/ui/preset-pick.test.ts

Scenario: Without the bank, an import cannot shadow a factory name (regression, REQ-the-factory-bank-loads-after-boot)
  Given empty storage and a factory bank that failed to load
  When a file holding "bass" is imported
  Then "bass" is a conflict, renamed to "bass 2"
  And 'All' exports only the readable presets and says how many it left out
# pinned by: tests/state/preset-file.test.ts, tests/ui/preset-manager-modal.test.ts

Scenario: A preset saved before a param existed sounds as saved (REQ-loading-a-preset-starts-from-the-default-sound)
  Given "tines" is loaded (FM on, a route on fm) and the key is D minor
  When a user preset that predates osc1.fm and the mod matrix is loaded
  Then osc1.fm is 0 and every mod row's source is off
  And the key is still D minor and the master compressor is untouched
# pinned by: tests/state/preset.test.ts

Scenario: Loading a preset leaves the song alone (regression, REQ-a-preset-is-only-a-sound)
  Given a user preset saved at 120 BPM with the drum machine off
  And the song now plays at 140 BPM with the drum machine on
  When the preset is loaded
  Then the tempo is still 140 BPM and the drum machine still on
  And the master volume the player set is unchanged
  And a preset saved now holds no transport, seq, drum, sampler or motion key, and no master.volume
  # Found in the pre-release sweep: capture() took the whole bus and apply()
  # restored every key, so the song snapped back to its state at save time.
# pinned by: tests/state/preset.test.ts

Scenario: The synth EQ is part of the sound (REQ-loading-a-preset-starts-from-the-default-sound)
  Given the synth EQ is on with a band boosted
  When a factory preset that sets no EQ curve is loaded
  Then the EQ is off and every band is back at its default
# pinned by: tests/state/preset.test.ts

Scenario: A preset never inherits cross-modulation or a route (REQ-a-factory-preset-sets-the-full-sound)
  Given "tines" is loaded (FM on, the filter envelope routed to fm)
  When "basic" is loaded
  Then osc1.fm is 0 and every mod row's source is off
# pinned by: tests/state/preset.test.ts

Scenario: A bank exports only what the user actually made (REQ-modified-is-computed-not-tracked)
  Given an untouched factory install plus one saved preset "MyLead"
  And the factory preset "bass" has been edited and re-saved
  When the user exports a bank with the default scope
  Then the file holds exactly "MyLead" and "bass"
# pinned by: tests/state/preset-file.test.ts, tests/state/preset.test.ts

Scenario: Importing a bank renames conflicts instead of overwriting (REQ-preset-import-is-a-two-step-wizard)
  Given "lead" is stored with a different sound than the incoming "lead"
  When the user imports a bank with the default rename policy
  Then the incoming one lands as "lead 2" and the stored "lead" is unchanged
# pinned by: tests/state/preset-file.test.ts, e2e/presets.spec.ts

Scenario: An identical preset is a no-op, not a duplicate (edge)
  Given the incoming preset is byte-equal to the stored one of the same name
  When the import is planned
  Then it is reported "identical" and writes nothing under any policy
# pinned by: tests/state/preset-file.test.ts

Scenario: Overwrite and skip policies (edge)
  Given one new and one conflicting preset in the file
  When the policy is overwrite
  Then both are written, the conflicting one replacing the stored sound
  When the policy is skip
  Then only the new one is written
# pinned by: tests/state/preset-file.test.ts

Scenario: A wrong-typed file is refused with a reason (REQ-a-malformed-preset-is-refused-with-a-reason)
  Given a SongFile chosen in the preset importer
  When it is parsed
  Then the review step is not reached and the error names the expected format
# pinned by: tests/state/preset-file.test.ts

Scenario: A pasted bank opens the wizard on its review step (REQ-a-malformed-preset-is-refused-with-a-reason)
  Given a websynth-preset-bank payload pasted into the Song panel's Paste box
  When the confirm button is pressed
  Then the preset manager opens directly on the review list, not the file home
# pinned by: e2e/paste-import.spec.ts

Scenario: A rename never lands on another incoming name (REQ-preset-import-is-a-two-step-wizard, regression #252)
  Given a stored `lead` and an import holding a different `lead` and a `lead 2`
  When the import is planned with `rename`, whichever comes first in the file
  Then `lead 2` keeps its name and `lead` is written to `lead 3`
# pinned by: tests/state/preset-file.test.ts

Scenario: A preset file dropped on the song importer points at the right door (REQ-a-malformed-preset-is-refused-with-a-reason)
  Given a .preset.websynth.json chosen via the Song panel's Import button
  Then the dialog says it is a preset file and to use Preset ▸ Import
# pinned by: tests/state/preset-file.test.ts, e2e/presets.spec.ts

Scenario: Every problem in the file is listed, not just the first (REQ-the-preset-wizard-reports-every-problem)
  Given a file whose validation produced ten messages
  When the wizard refuses it
  Then all ten are rendered as rows and the count line says ten
  And the tenth is on the clipboard after Copy errors is clicked
# pinned by: tests/ui/preset-manager-modal.test.ts, e2e/presets.spec.ts

Scenario: A warning is shown where the user decides, and does not block (REQ-the-preset-wizard-reports-every-problem)
  Given a valid bank carrying a song-level parameter
  When the wizard reaches its review step
  Then the warning is visible beside the rows
  And the Import button is still enabled
# pinned by: tests/ui/preset-manager-modal.test.ts

Scenario: Importing leaves the live sound alone (REQ-importing-never-changes-the-live-sound)
  Given the user has unsaved knob edits
  When a bank is imported
  Then no bus value changes and the session's dirty marker is unaffected
# pinned by: e2e/presets.spec.ts

Scenario: A demo's sound stays reachable while presets are auditioned (REQ-a-songs-sound-is-a-selectable-entry)
  Given a demo has been loaded
  Then its name is the first option in the preset selector
  When the user selects a factory preset and then selects the demo's name again
  Then the synth patch is the demo's again and the dirty marker is gone
# pinned by: e2e/presets.spec.ts, tests/state/preset-session.test.ts

Scenario: Returning to the song's sound leaves the song alone (REQ-a-songs-sound-is-a-selectable-entry)
  Given a demo has been loaded and the user has since changed transport.bpm
  When they select a preset and then the demo's pinned sound
  Then filter.cutoff is the demo's value again
  And transport.bpm still holds the user's change
# pinned by: tests/state/preset-session.test.ts

Scenario: The pinned sound is the effective patch, not the file's sparse map (REQ-a-songs-sound-is-a-selectable-entry)
  Given a song whose params omit an id the previous song had set
  When the song is applied
  Then the pinned patch carries that id at its registered default
  So re-selecting it cannot leak the previous song's value
# The mechanism is one helper: every caller (song-session.ts, boot/session-restore.ts) pins
# through `pinAppliedSong`, which reads the settled bus after `Song.apply` has run
# `resetDefaults()` — never `file.params`. apply's resetDefaults is what makes the
# omitted id revert.
# pinned by: tests/state/preset-session.test.ts, tests/state/song-pin.test.ts
#   (the real Song.apply → pinAppliedSong → re-select path)

Scenario: Loading another song replaces the pinned sound (REQ-a-songs-sound-is-a-selectable-entry, edge)
  Given one demo is loaded and pinned
  When a second demo is loaded
  Then only the second demo's name is pinned — the list never grows a history
# pinned by: tests/state/preset-session.test.ts

Scenario: An import does not relabel the selector (REQ-rebuilding-options-never-relabels, regression)
  Given a demo is loaded, so the selector reads its name
  When a preset bank is imported and the options are rebuilt
  Then the selector still reads the demo's name, not the first preset
# pinned by: e2e/presets.spec.ts, tests/ui/dropdown.test.ts
```

## Tests & verification

- Unit: `tests/state/preset-file.test.ts`, `tests/state/preset.test.ts`,
  `tests/state/preset-session.test.ts`, `tests/ui/dropdown.test.ts`,
  `tests/state/song-pin.test.ts`, `tests/ui/preset-manager-modal.test.ts`,
  `tests/ui/preset-pick.test.ts` — `npm test`
- E2E: `e2e/presets.spec.ts` — `npm run e2e`

## Open questions / future

- **Promoting the pinned song sound** to a stored preset needs no button: while
  it is selected the live patch *is* it, and Save stores the live patch. A "keep
  this" action would be a second door ([ADR-014](../decisions/adr-014-dont-make-me-think.md) law 1).
- Bank files carry no `version` migration path beyond the tag; if the `Snapshot`
  shape ever stops being flat `Record<string, number>` this needs
  [ADR-007](../decisions/adr-007-songfile-additive-versioning.md)-style additive
  rules of its own.
