# Drum kits, saved kits & randomize

```yaml
id: drum-kits
status: implemented
version: 3
owner: core
related:
  - architecture
  - drum-machine
  - presets                 # the store, the file wizard and the names work the same way
  - song-mode
  - workspace               # saved kits travel in it
  - storage-keys
  - paste-import            # a dropped or pasted kit file
  - param-holds             # why a kit reads the home
  - drum-kit-authoring      # writing one with an AI
  - untrusted-input
source:
  - src/state/drum-kits.ts                   # factory tables, isKitParam, apply / capture / match
  - src/state/drum-kit-store.ts              # DrumKits: the saved kits
  - src/state/drum-kit-file.ts               # the kit file: build + parse
  - public/schema/websynth-drum-kits.schema.json   # the file's published schema
  - src/state/import-plan.ts                 # planImport, shared with presets
  - src/state/snapshot-validate.ts           # the param-map checks, shared with presets
  - src/ui/panels/drum-kit-picker.ts         # KIT picker, Random, Kits…
  - src/ui/components/kit-manager-modal.ts   # save / export / import / delete
  - src/ui/components/library-manager.ts       # the wizard steps, shared with the preset manager
  - src/ui/panels/drum-panel.ts
```

Factory **kit presets**, the player's own **saved kits**, a **randomize**
("surprise me") action, and per-track **reset** — all layered on top of the scalar
params owned by the [drum machine](drum-machine.md) and the drum bus.

## Background / Why

The drum machine parameterises each track (tune/decay/tone/drive/pan/vol), but
dialling in a whole kit by hand is slow and most users want to *pick* a starting
point. A kit is just a named table of param values applied through the bus, so it
needs no new audio code. Randomize is the same mechanism with values drawn from
musical sub-ranges; reset writes each param back.

A drum sound a player built could only be kept inside a whole song. A **saved kit**
keeps it by itself, to use under another song, and travels in a
[workspace](workspace.md) or in a kit file.

## Requirements

### Factory kits

- **REQ-factory-kits-are-sparse-tables** — A small set of factory kits (e.g.
  Default, 808, 909, LoFi, Acoustic, Techno, Percussion), each a sparse
  per-track table merged over the registered defaults.

- **REQ-apply-kit-overwrites-every-track** — `applyKit(bus, name)` writes every
  per-track param for all tracks: the kit's value where given, otherwise the
  param's registered default (so switching kits is deterministic and fully
  overwrites the previous kit's voices). It writes nothing else: CHOKE, LEVEL and
  the drum FX belong to the song being worked on and stay as they are, also after a
  saved kit set them.

- **REQ-random-kit-is-pure-and-musical** — `randomKitValues(rand?)` is **pure**
  (takes an injectable RNG) and returns param→value entries within musical
  sub-ranges (not the full param range). `randomizeKit(bus, rand?)` applies them
  via `bus.set`.

- **REQ-kit-controls-sit-below-the-grid** — UI: a KIT dropdown, a Random button
  and the **Kits…** button lead the **sound-design row below the grid** (alongside
  the per-drum tuning strip), not the panel header — the header is already full and
  widening it pushes the drum-compressor help badge off-screen. Selecting a kit
  applies it, Random rolls a new one; both repaint the tuning strip via the knobs'
  own bus subscriptions.

- **REQ-default-kit-is-a-no-op** — No-op safety: the Default kit and reset
  reproduce the registered defaults exactly, so existing presets/songs are
  unaffected.

- **REQ-a-kit-may-choose-voice-models** (v2) — A kit may also choose each
  track's **voice model** (`KitDef.model`, writing `drum.t{i}.model` —
  drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable). The **Percussion** kit uses this to turn the machine
  into a percussion section (congas/bongo/clave/shaker/cowbell over tuned toms'
  slots). Randomize deliberately does **not** touch models — it stays a timbre
  shuffle of the current voices; `applyKit` still resets the model row to
  defaults for kits that omit it (REQ-apply-kit-overwrites-every-track
  semantics).

### Saved kits

- **REQ-a-saved-kit-is-the-whole-drum-sound** (v3) — One predicate, `isKitParam`,
  decides what a saved kit holds: every track's tune, decay, tone, drive, pan,
  volume and voice model, the hat CHOKE, the lane's LEVEL (it sets how hard the kit
  drives the drum compressor) and every `fx.drum.*` param. Not the mutes, solo,
  the lane's on/off, MASTER or the patterns: those are the mix and the song.

- **REQ-a-kit-is-captured-at-its-home** (v3) — Capturing and matching read
  `bus.home()`, the authored value, so a motion lane or an XY sweep is neither saved
  into a kit nor changes the name the picker shows
  ([param-holds](param-holds.md) REQ-a-capture-stores-the-home).

- **REQ-picking-a-saved-kit-can-be-undone** (v3) — Picking a saved kit sets every
  kit param with `bus.set`: the saved value, or the registered default for a param
  the kit does not name (it was saved before that param existed, ADR-006). It is an
  edit, as a factory kit is. Because it also replaces the song's drum FX, a toast
  offers **Undo**, which puts back every kit param as it was. A bulk load (a song or
  a preset) dismisses the toast, so Undo never lands on another song.

- **REQ-the-picker-names-what-is-set** (v3) — What the KIT picker shows is derived
  from the bus, never stored: the kit it shows already if that still matches, then
  the first saved kit that matches, then the first factory kit, and otherwise
  **Custom**. Custom is a report, listed but not selectable, as in the EQ
  ([equalizer](equalizer.md) REQ-eq-presets-are-a-table-of-bus-writes). A factory kit
  matches on its voices alone, a saved kit on everything it holds, both at the
  precision a save rounds to. It is re-derived on an edit of a kit param and after a
  bulk load, never per frame.

- **REQ-saved-kits-lead-the-list** (v3) — Saved kits come first in the picker, in
  name order, with a divider before the factory kits.

- **REQ-a-saved-kit-never-takes-a-factory-name** (v3) — A name is cleaned and
  capped like a preset's (untrusted-input.md REQ-names-are-capped). A factory kit's
  name, or `Custom`, gets the first free number behind it ("808 2"), on Save and on
  import alike, and the toast says the name that was used. In a file that number also
  steps past the file's own names, so "808" beside "808 2" loses neither. So every row
  of the picker is one kit, and Default is always the way back.

- **REQ-one-door-for-kits** (v3) — **Kits…** opens the kit manager: *Save current
  kit*, *Export this kit*, *Export my kits*, *Import…*, *AI Prompt…*
  ([drum-kit-authoring](drum-kit-authoring.md)) and *Delete…*. Export this kit
  writes the sound that is set now, the same thing Save would store. Deleting asks
  first and never changes what you hear. The manager loads on the click.

- **REQ-saving-over-another-kit-asks** (v3) — Save proposes the saved kit you last
  picked or saved, and storing over that one asks nothing. Storing over any *other*
  saved kit asks first, as a song save does. A load of a song or sound, a factory kit
  and Random each end "last picked": the sound no longer comes from that kit. A write the browser refuses is reported and changes nothing
  ([storage-failures](storage-failures.md) REQ-a-failed-save-says-so).

- **REQ-a-kit-file-holds-one-or-many** (v3) — One file format, `websynth-drum-kits`,
  for one kit or a set. The import is the preset wizard's review step
  ([presets](presets.md) REQ-preset-import-is-a-two-step-wizard): new, identical or
  clashing per kit, one policy, an exact count, and nothing written before the
  confirm. It never changes what you hear. Structure is checked and refused with
  every reason; a param this version does not know, one that is no kit param and one
  out of range only warn, and a param that is no kit param is dropped.

- **REQ-the-kit-schema-is-published** (v3) — The kit file has a draft 2020-12 JSON
  Schema under `public/schema/`, named in `public/llms.txt`, as every format people
  write by hand or with an AI has. It describes the shape and names the families of kit
  params, not each id ([preset-authoring](preset-authoring.md)
  REQ-preset-schemas-are-published), and is no stricter than the import. A workspace has
  none on purpose: it is a raw copy of storage, not a format to write.

- **REQ-every-door-knows-a-kit-file** (v3) — A kit file dropped on the window or
  pasted opens the kit review ([paste-import](paste-import.md)
  REQ-paste-confirm-routes-by-kind). In the Song tab's Import and the preset
  manager's it is refused with the name of the right door, and so is any other of our
  files in the kit manager's Import. The Drums tab is built after boot
  ([runtime-performance](runtime-performance.md) REQ-a-hidden-panel-is-built-after-boot);
  a kit file that arrives sooner builds it first.

## Technical design

### Contract / public interface

```yaml
# src/state/drum-kits.ts — pure data + bus reads and writes, no AudioContext
KitDef: Partial<Record<KitParam, number[]>>   # per-track arrays
DRUM_KITS: Record<string, KitDef>        # listed 808, 909, then the rest: number-like keys come first
KIT_CUSTOM: 'Custom'
ownKitName(raw, alsoTaken?): string      # REQ-a-saved-kit-never-takes-a-factory-name; '' for a blank
isKitParam(id): boolean                  # what a saved kit holds
factoryKitValues(bus, name): Snapshot | null   # the voices, every one of them
savedKitValues(bus, kit): Snapshot       # every kit param: clamped, defaults filled in
captureKit(bus): Snapshot
applyKit(bus, name): void                # a factory kit
applyKitValues(bus, values): void        # either sort
matchKit(bus, kits: { name, values }[]): string   # first match, or KIT_CUSTOM
randomKitValues(rand?): Record<ParamId, number>   # pure
randomizeKit(bus, rand?): void

# src/state/drum-kit-store.ts — SlotStore('websynth.drumkit.')
DrumKits: { slotKeys, list(), load(name), save(name, kit): string, remove(name), entries(names) }

# src/state/drum-kit-file.ts — no DOM, no storage
KITS_FORMAT, buildKitsFile(name, kits), kitsFilename(name), parseKitsPayload(text, bus?): KitsParse
validateKitsPayload(value, bus?, { semantics? }): KitsParse   # drum-kit-authoring.md

# src/ui/panels/drum-kit-picker.ts
buildKitPicker(bus, bridge): HTMLElement[]   # label, picker, Random, Kits…; binds bridge.openKitImport

# src/ui/components/kit-manager-modal.ts
openKitManagerModal(opts: { bus, started: string | null, onSaved(name), onKitsChanged(), openAiPrompt(), initialImport? })
```

### Data shapes

```yaml
# A KitDef gives, per drum param, an 8-entry array (one per track). Omitted
# params fall back to the bus default in applyKit.
KitDef:
  tune?:  number[]   # semitones per track
  decay?: number[]   # seconds per track
  tone?:  number[]   # 0..1 per track
  drive?: number[]   # 0..1 per track
  pan?:   number[]   # -1..1 per track
  vol?:   number[]   # 0..1 per track
  model?: number[]   # voice model index per track (v2; drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable)

KitsFile:             # <name>.kits.websynth.json
  format: "websynth-drum-kits"
  version: 1
  name: string
  kits: { <kitName>: { <paramId>: number } }   # rounded like a preset
```

### Layer touchpoints & ordering

```yaml
ui (sound-design row, below the grid — not the header):
  KIT picker -> applyKit | applyKitValues + the Undo toast; Random -> randomizeKit
  testids: features/testids.md
reset (same row's tuning strip): per-track, bus.reset (param-reset-baseline.md)
```

### Persistence

Saved kits live in `localStorage` under `websynth.drumkit.*` with a name index, a
preset's storage shape ([storage-keys](storage-keys.md)). They are the player's
work, so a workspace import replaces them (`isWorkKey`). Picking a kit only
**writes existing scalar params**, so its effect is captured by songs
(`SongFile.params`) automatically. The **selected kit name is deliberately NOT
persisted**: the picker derives it. There is no `SongFile` field.

## Scenarios (BDD)

```gherkin
Scenario: Selecting a kit changes the tracks
  Given the KIT dropdown
  When a non-default kit is selected
  Then every drum.t{i}.* param is set to the kit's value or its default
  And CHOKE, LEVEL and the drum FX are untouched
# pinned by: tests/state/drum-kits.test.ts, e2e/drum-kit.spec.ts

Scenario: Randomize stays in musical range
  Given a seeded RNG
  When randomKitValues runs
  Then each returned value is within its param's musical sub-range and clamps in the bus
# pinned by: tests/state/drum-kits.test.ts

Scenario: The Default kit is a no-op
  Given freshly registered defaults
  When applyKit(bus, 'Default') runs
  Then the snapshot equals the registered defaults for all drum.t{i}.* params
# pinned by: tests/state/drum-kits.test.ts

Scenario: A saved kit brings the whole drum sound back
  Given a kit saved with its own tuning, CHOKE, reverb and compressor
  When another song's drums are set and the kit is picked
  Then every kit param has its saved value, and the mutes, MASTER and patterns are untouched
# pinned by: tests/state/drum-kits.test.ts, e2e/drum-kit.spec.ts

Scenario: Undo after picking a saved kit
  Given a song with its own drum FX
  When a saved kit is picked and Undo is pressed
  Then every kit param is what it was
  And after a song load there is no Undo to press
# pinned by: tests/ui/drum-kit-picker.test.ts, e2e/drum-kit.spec.ts

Scenario: The picker names what is set
  Given a saved kit that equals a factory kit
  When it is picked, then a drum knob is turned, then turned back
  Then the picker shows the saved kit, Custom, and the saved kit again
# pinned by: tests/ui/drum-kit-picker.test.ts

Scenario: Automation neither renames nor enters a kit
  Given a motion lane holding a drum param
  When the kit is matched and captured
  Then both read the value the lane will give back
# pinned by: tests/state/drum-kits.test.ts

Scenario: A factory name is numbered
  Given the name "808" or "Custom"
  When a kit is saved or imported under it
  Then it is stored as "808 2" or "Custom 2"
# pinned by: tests/state/drum-kit-store.test.ts, tests/state/drum-kit-file.test.ts

Scenario: Saving over another kit asks, over your own does not
  Given two saved kits, one of them picked
  When the current sound is saved under each name
  Then only the other one asks before it is replaced
# pinned by: tests/ui/kit-manager-modal.test.ts

Scenario: A refused save changes nothing (failure)
  Given a full storage
  When a kit is saved
  Then the reason is shown and the kit is not in the list
# pinned by: tests/ui/kit-manager-modal.test.ts, tests/state/drum-kit-store.test.ts

Scenario: A kit file makes the round trip
  Given my saved kits exported to one file
  When they are deleted and the file is imported
  Then the review counts them as new, and they are back as they were
# pinned by: e2e/drum-kit.spec.ts, tests/state/drum-kit-file.test.ts

Scenario: The published schema describes the file the app writes
  Given the kit schema
  When it is compared with an export and its own example is imported
  Then the format, version and fields agree, and the example imports without a warning
# pinned by: tests/state/authoring-docs.test.ts

Scenario: A hostile or broken kit file is refused with its reasons (failure)
  Given a file with a reserved key, a value that is no number, too many params or no kits
  When it is chosen
  Then every reason is listed and nothing is written
# pinned by: tests/state/drum-kit-file.test.ts, tests/ui/kit-manager-modal.test.ts

Scenario: Each door knows a kit file
  Given a kit file
  When it is dropped or pasted, or chosen in the Song or Preset import
  Then the first two open the kit review and the others name the right door
# pinned by: tests/ui/file-drop.test.ts, tests/ui/paste-import.test.ts, tests/state/preset-file.test.ts
```

## Tests & verification

- Unit: `tests/state/drum-kits.test.ts`, `tests/state/drum-kit-store.test.ts`,
  `tests/state/drum-kit-file.test.ts`, `tests/state/authoring-docs.test.ts` (the schema),
  `tests/ui/drum-kit-picker.test.ts`,
  `tests/ui/kit-manager-modal.test.ts` — `npm test`
- E2E: `e2e/drum-kit.spec.ts`, `e2e/workspace.spec.ts` — `npm run e2e`
- By ear: a saved kit with delay and reverb picked while a song plays, in Chromium
  and Firefox (ADR-010).
- Dev-bridge: `window.__synth.bus.get('drum.t0.tune')` (DEV only)

## Open questions / future

- A share link for a kit.
