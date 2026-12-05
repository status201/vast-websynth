# MIDI import (a .mid → a drafted song)

```yaml
id: midi-import
status: implemented
version: 3
owner: state
related:
  - midi-file-reader      # the parser this drafts from
  - song-authoring-dialect  # what the draft is written in; Song.parse expands it
  - banks                 # the 16-bank ceiling the fold works under
  - arrangement           # one chain slot per bar, seqChain transposes
  - meter                 # barTicks, LANE_RATES, paged multi-bar lanes
  - sequencer             # four monophonic tracks per bank, ties
  - drum-machine          # rows and drum.t{i}.model
  - session-autosave      # the stash + Undo every apply gets
  - paste-import          # the window drop routes a .mid here
  - untrusted-input       # a .mid picked or dropped is an ingest surface
  - presets               # the factory sound a GM program suggests
  - motion-sequencer      # tempo changes ride a motion track
source:
  - src/state/midi-draft.ts                 # draftMidiSong (pure)
  - src/state/import-cap.ts                 # the 'midi' file kind and its cap
  - src/ui/components/midi-import-modal.ts  # the review dialog (lazy chunk)
  - src/ui/styles/midi-import.module.css
  - src/ui/panels/song-io.ts                # SongIo.importMidi — sized, then the dialog
  - src/ui/panels/song-panel.ts             # the Import button accepts .mid; the drop route
  - src/ui/file-drop.ts                     # the drop's midi branch
```

## Background / Why

Bringing an existing song in meant an AI agent: `read_midi`
([midi-file-reader](midi-file-reader.md)) reports the form, grid and parts, and
the agent writes the banks. Most of that drafting is mechanical, and the
instrument's shape makes most of its choices for it: one synth (four monophonic
tracks of one sound), eight drum rows, at most sixteen banks per machine, one chain
slot per bar. This feature makes those choices in code, shows them in a review
dialog, and lands the result through the same apply, Undo and saved slot as any
import. Arranging well remains the user's (or an agent's) job: the draft is a
starting point that keeps the song's form and length, and says what it had to
leave out.

## Requirements

### The door

- **REQ-a-midi-file-opens-the-review** — A file whose name ends `.mid`/`.midi`,
  or whose type is `audio/midi`/`audio/x-midi`, is kind `midi` (`fileKindOf`,
  ahead of the generic `audio/` kind). It is sized against `MAX_MIDI_FILE_BYTES`
  before it is read ([untrusted-input](untrusted-input.md)
  REQ-a-file-is-sized-before-it-is-read). It is then parsed, and the review dialog
  opens on it. This holds whether the file is chosen with the Song panel's Import
  (whose picker accepts `.mid`), dropped on the window
  ([paste-import](paste-import.md) REQ-a-dropped-file-takes-the-paste-routes) or
  opened with the installed app, whose manifest lists `.mid`/`.midi` as file
  handlers and whose `launchQueue` takes the Import button's door
  ([pwa-install](pwa-install.md) REQ-manifest-declares-install-extras). A
  file that fails to parse opens no dialog: the parser's errors go to the import
  failure alert.
- **REQ-the-importer-loads-on-demand** — The parser, the drafter and the dialog
  are one lazy chunk, loaded through `loadSurface` on the first `.mid`
  ([runtime-performance](runtime-performance.md) REQ-boot-cost-matches-the-request).
  The boot path gains only the file-kind routing.

### The draft (`draftMidiSong`, pure)

- **REQ-the-draft-is-an-author-song** — `draftMidiSong` returns an author-dialect
  song ([song-authoring-dialect](song-authoring-dialect.md)) and a report. The
  dialog imports it through `Song.parse`, so the expander's validation,
  version ladder and machine auto-enable
  (REQ-machines-with-content-auto-enable) apply unchanged. Only the sequencer and
  the drum machine are drafted.
- **REQ-the-draft-keeps-the-current-sound** — The song's `params` are the current
  patch (`patchSnapshot` of the bus) plus what the draft decides: the transport
  (`transport.bpm`/`beats`/`beatUnit`), each drafted machine's `rate` and `len`,
  the drum rows' `model`s, and `voicing.mode` = poly when any bank uses more than
  one track. The import changes the notes, not the sound — unless the review's
  suggested sound is picked (REQ-a-gm-program-suggests-a-sound), which replaces
  the patch and nothing else.
- **REQ-a-gm-program-suggests-a-sound** — `gmSound(program)` names a factory
  preset (`FACTORY_NAMES`) for each of the 128 GM programs: one per GM family of
  eight (pianos → `piano`, organs → `b3`, basses → `bass`, strings and ensembles
  → `solina`, brass → `brass`, pipes → `breath`, synth leads → `lead`, synth pads
  → `pad`, …), with a few programs closer to another sound (Electric Piano 1 →
  `rhodes`, Church Organ → `pipes`, Acoustic Bass → `upright`, Choir Aahs →
  `aria`, …). The review offers it for the busiest **selected** melodic channel,
  as an opt-in: **Keep current** is on when the dialog opens. Picking the
  suggestion drafts with that factory sound as the patch — the pristine factory
  definition, not a stored copy the user may have edited. The rest of
  REQ-the-draft-keeps-the-current-sound still applies on top (`voicing.mode`, the
  transport). The row is absent when no melodic channel is selected, and when the
  factory bank cannot load.
- **REQ-one-meter-throughout** — The song takes the file's first time signature
  and re-bars the whole file in that one signature from tick 0:
  - `n/4` → `n` beats of 1/4, `n/8` → `n` beats of 1/8, `n/2` → `2n` beats of 1/4.
  - A signature outside `transport.beats`' range, or with another denominator,
    becomes 4/4.
  - The fallback, and every later change of signature, is a report warning naming
    the bar.
  - The song starts at the bar holding the first selected note the instrument can
    play, and ends at the last one: a drum note with no row (a crash cymbal)
    neither opens nor extends the song. The empty bars before it are not drafted.
  - `transport.bpm` is the tempo in force where the song starts (120 before a
    file's first tempo event), rounded and clamped to the param's range; a tempo
    outside it is a warning.
- **REQ-tempo-changes-ride-a-motion-track** — When the tempo changes inside the
  song, the draft automates `transport.bpm` on motion track A, in **Step** mode
  (`motion.t0.slide` 0), so each change is a jump, as in the file
  ([motion-sequencer](motion-sequencer.md) REQ-set-steps-are-anchors):
  - The motion lane runs at the finest straight rate whose bar is whole cells
    (at most sixteen), one bar per bank (`motion.rate`, `motion.len`).
  - Each bar is a page: an anchor on cell 0 with the tempo in force at the bar
    line, then one on the cell where each change inside the bar lands (the later
    change wins a shared cell; a repeat of the value before it is no anchor).
    `v` is the tempo in the param's normalised space, `(bpm − 40) / 200`.
  - Pages fold like the machines' (REQ-pages-fold-into-at-most-sixteen-banks):
    identical pages share a bank, the sixteen most frequent are kept, and every
    other bar plays the kept bank whose bar-line tempo is nearest, counted as
    approximated. `motionChain` has one slot per bar, the length of the others.
  - A song whose tempo never changes gets no motion content at all.
  - The report gives the number of changes, the banks and the approximated bars.
  - The tempo events are walked once, whatever the bar count: a hostile file
    holds tens of thousands of them ([untrusted-input](untrusted-input.md)).

  The motion lane writes the tempo when the step is **heard**, so a change lands
  up to one look-ahead late on the clock (motion-sequencer.md
  REQ-the-governing-cell-is-the-latest-heard); a gradual change written as many
  small events plays as small steps.
- **REQ-each-machine-picks-its-own-rate-and-page** — Seq and drums each choose a
  straight lane rate (1/32, 1/16, 1/8, 1/4) and a page of `k` bars per bank:
  - The candidates are the **finest** rate whose bar is a whole number of cells
    ≤ 16, plus every coarser rate on whose cells every onset of that machine lands
    exactly.
  - At a candidate rate, `k = ⌊16 / cells-per-bar⌋` and `len = k × cells-per-bar`.
  - Each candidate is folded (REQ-pages-fold-into-at-most-sixteen-banks). The one
    with the fewest approximated bars wins, ties going to the smaller `k`.
  - A `k`-bar bank is paged: its letter fills `k` consecutive chain slots
    ([meter](meter.md) REQ-a-multi-bar-lane-restarts-with-its-chain), and every
    page starts on a slot that is a multiple of `k`.
- **REQ-onsets-quantize-to-a-cell-and-a-micro** — An onset lands on the nearest
  cell, and the remainder goes to the step's `micro` in `1/MICRO_UNITS` of a cell.
  That is exact for triplets at 1/16.
  - A machine whose onsets do not all land exactly on that 1/24-cell grid (a
    played performance) snaps to the cell with `micro` 0, so its repeated bars
    can still be found.
  - Velocity is `velocity / 127`.
  - Two onsets of one pitch or drum row that are neither one note nor a roll
    (REQ-a-roll-is-a-ratchet) but still round onto one cell — a 32nd and a
    triplet — keep the earlier; each other one is **dropped** and counted in its
    machine's report, never lost silently.
- **REQ-a-long-note-is-tied** — A note that lasts `d` cells from its cell `c` is
  ON on every cell from `c` to its last cell, `⌈c + d⌉ − 1` (at least `c`), all at
  the same pitch:
  - every cell but the last carries `tie` with gate 1;
  - the last cell's gate is the rest of the note, clamped to `[0.1, 1]`;
  - a note is cut at its page's end, and the last cell of the page then has gate 1
    and no tie.
- **REQ-four-tracks-hold-the-top-and-the-bass** — The selected melodic channels
  are merged and laid onto the four seq tracks page by page, in cell order:
  - A track is busy until its note's last cell, and new notes take free tracks.
  - When more than four notes would sound at once, the highest and the lowest are
    kept first, then new notes before held ones, higher first.
  - A held note that loses its track is **cut** (it ends on the cell before), and
    a new note that gets no track is **dropped**. The report counts both.
  - Onsets of one pitch less than ⅛ of a cell apart are one note: the longer, at
    the louder velocity. A faster run is a roll (REQ-a-roll-is-a-ratchet).
- **REQ-drum-notes-map-to-rows** — Channel 10's notes go to drum rows by
  `gmDrum(note).websynth`:
  - A track key (`kick`, `snare`, `chat`, `ohat`, `ltom`, `mtom`, `htom`, `clap`)
    names its row.
  - A `model:<Voice>` voice takes a row the file never uses, the most-hit voice
    first, and sets that row's `drum.t{i}.model`.
  - A note with no websynth equivalent (`null`), or a voice with no free row left,
    is not played. The report names it with its GM name and count.
  - Hits on one row less than ⅛ of a cell apart are one hit, at the louder
    velocity (a flam, or two GM notes that share a row). A faster run is a roll
    (REQ-a-roll-is-a-ratchet).
- **REQ-a-roll-is-a-ratchet** — A **roll** is a run of onsets, of one drum row
  or one seq pitch, each at most ¾ of a cell after the last. It is written as
  ratchets, not dropped:
  - `per = round(1 / gap)`, from the run's median gap and clamped to
    `2..MAX_RATCHET`, sub-hits go on each cell;
  - the run is cut into chunks of `per` onsets (the last takes whatever is left),
    and each chunk is one ratchet on the cell of **its own** first onset, with
    that onset's micro — so a roll keeps its span, whatever its spacing;
  - a seq roll's gate is the notes' average share of a sub-hit.

  An even roll whose rate divides the cell (32nds or 64ths at 1/16) lands exactly.
  Other rolls — 16th-note triplets at 1/16 are one, ⅔ of a cell apart — keep
  their count and their span, not their spacing inside a cell.
- **REQ-pages-fold-into-at-most-sixteen-banks** — Each machine's pages are grouped
  into banks by content:
  - **Grouping key.** Seq pages compare on (track, cell, micro, pitch, ratchet)
    and drum pages on (row, cell, micro, ratchet). Velocity and gate are not compared, the same
    "onsets and pitches" rule as [midi-file-reader](midi-file-reader.md)
    REQ-repeats-are-grouped.
  - **Transposes.** A seq page that equals a group up to a shift of every pitch
    joins it with a chain transpose, if the shift is within `MAX_CHAIN_TRANSPOSE`.
  - **Empty pages** are rests (`.`).
  - **Over budget.** When there are more than `MAX_BANK_COUNT` groups, the groups
    with the most pages are kept (ties: the earliest). Every other page plays the
    kept bank nearest to it, and the report counts those bars as **approximated**.
    "Nearest" is the smallest symmetric difference of (cell, micro, pitch) tokens,
    trying the bank at no shift and at the shift that aligns the lowest notes.
  - **Bank content and lettering.** A bank's content is its group's first page,
    and the banks are lettered in order of first use.
- **REQ-the-chains-cover-the-song** — Each drafted machine gets a chain of one slot
  per bar, from the first drafted bar to the last sounding one.
  - An onset that rounds onto the cell after the last bar lengthens the song by
    that bar; no note is lost off the end.
  - The song is padded with rests to a whole number of every drafted machine's
    pages.
  - A song longer than `MAX_CHAIN_STEPS` bars — or one that rounding up to whole
    pages pushes past it — is cut on a page boundary below it, with a warning
    naming the bars kept. The report's cut and dropped notes count only the kept
    pages.
  - A machine with no selected notes gets no banks and no chain, so it stays off.

### The dialog

- **REQ-the-review-shows-the-draft-before-it-lands** — The dialog shows the file's
  name, tempo, meter, bar count and grid. It then lists:
  - each melodic channel as a toggle, labelled with its number, GM instrument, note
    count, polyphony and range; the channel with the most notes starts on
    (`defaultMidiParts`, shared with the MCP `draft_midi` tool,
    [mcp-server](mcp-server.md) REQ-draft-midi-drafts-a-song);
  - channel 10, when present, as one toggle for the drum machine, plus the drum
    mapping (GM name → row or voice, or *not played*);
  - a **Sound** choice while a melodic channel is on: *Keep current*, or the
    factory sound its GM program suggests (REQ-a-gm-program-suggests-a-sound);
  - a report re-drafted on every toggle: per machine, the rate, bars per bank,
    banks used, approximated bars and cut/dropped notes; the tempo track's changes
    and banks (REQ-tempo-changes-ride-a-motion-track); then the warnings.

  **Import** is disabled while the draft holds nothing to play: no part is on, or
  the parts that are on have no note the instrument can play (a channel 10 of
  cymbals only), which the report says. **Cancel**, Escape and the ✕ change
  nothing, and a stray backdrop click does not close the dialog.
- **REQ-an-import-lands-like-any-import** — Import parses the draft through
  `Song.parse` and hands it to `SongIo.applyProjectBundle` with `persist: true`. It
  therefore gets everything a file import gets:
  - the session stash and the Undo toast
    ([session-autosave](session-autosave.md) REQ-every-destructive-apply-stashes-first);
  - a saved slot named after the file, which asks before replacing a different
    song;
  - the play cue.

  A draft the validator refuses shows the import failure alert and applies
  nothing.

## Technical design

### Contract / public interface

```ts
// src/state/midi-draft.ts — pure: no DOM, no AudioContext
export function draftMidiSong(file: MidiFile, opts: MidiDraftOptions): MidiDraft;
export function defaultMidiParts(file: MidiFile): { synthChannels: number[]; drums: boolean };  // the review's starting parts; MCP draft_midi's defaults
export function gmSound(program: number): string;  // GM program 0-127 → a FACTORY_NAMES entry
// src/state/import-cap.ts
export type FileKind = 'zip' | 'json' | 'midi' | 'audio' | 'other';
// src/ui/panels/song-io.ts
SongIo.importMidi(file: File): Promise<boolean>;   // sized → lazy dialog; true once imported
// src/ui/components/midi-import-modal.ts (lazy) — parses, then the dialog; resolves when it closes
export function openMidiImport(opts: MidiImportOptions): Promise<boolean>;
```

### Data shapes

```yaml
MidiDraftOptions:
  name: string                  # the song name (the file's, without extension)
  synthChannels: number[]       # 1-16, merged onto the four seq tracks
  drums: boolean                # draft channel 10 onto the drum machine
  patch: Record<string, number> # the current sound (REQ-the-draft-keeps-the-current-sound)
MidiDraft: { song: object, report: MidiDraftReport }   # song is websynth-song-author
MidiDraftReport:
  bpm: number
  meter: string                 # '4/4'
  startBar: number              # the file's bar the song starts on
  bars: number                  # chain length
  seq: MachineReport | null
  drums: MachineReport | null
  tempo: "{changes, banks, approximatedBars} | null"   # REQ-tempo-changes-ride-a-motion-track
  drumMap: "{note, name, count, target: string | null}[]"   # target e.g. 'kick', 'Conga (row 7)'
  warnings: string[]
MachineReport: { rate: string, barsPerBank: number, banks: number, approximatedBars: number, cutNotes: number, droppedNotes: number }
MidiImportOptions:
  bytes: Uint8Array
  fileName: string
  patch: "() => Record<string, number>"           # read once, as the dialog opens
  onErrors: "(errors: string[]) => Promise<void>"  # a refused file: the import failure alert
  onImport: "(song: object) => Promise<boolean>"   # after the dialog closes; true = applied
```

### Layer touchpoints & ordering

`midi-draft.ts` imports only pure modules (`midi-file.ts` types, `gm-names.ts`,
`meter.ts`, `limits.ts`, `pattern-model.ts`, `params.ts`' label tables,
`song-author-format.ts`), like the parser, so the MCP song core could expose it
later. The dialog owns no song state: Import closes it first, then `onImport`
hands the draft to `SongIo`, which owns the apply — so the apply's own dialogs
(a slot conflict) never open over the review. The dialog is in the idle warm list
(`warmDeferred`), so a `.mid` imports offline after one online visit.

## Interaction (gesture inventory, ADR-014)

| Control | Gesture | Result |
| --- | --- | --- |
| Import (Song panel) | press, pick a `.mid` | the review dialog opens |
| window | drop a `.mid` | the review dialog opens (ignored while a dialog is open) |
| channel / drums toggle | press | on/off; the report re-drafts |
| Keep current · suggested sound | press | picks the draft's patch; the other turns off |
| Import (dialog) | press | the draft is applied; the dialog closes |
| Cancel · ✕ · Escape | press / key | the dialog closes; nothing changes |
| backdrop | click | nothing (`dismissOnBackdrop: false`) |

## Scenarios (BDD)

```gherkin
Scenario: Eighth-note material pages two bars per bank when one bar per bank would not fit (REQ-each-machine-picks-its-own-rate-and-page)
  Given a 4/4 part whose every onset is on an eighth, twenty distinct bars
  When it is drafted
  Then seq.rate is 1/8, seq.len 16, ten banks hold every bar exactly, and the chain lists each bank twice ("A A B B …")
  And with four distinct bars the part stays at 1/16, one bar per bank
# pinned by: tests/state/midi-draft.test.ts

Scenario: A triplet keeps its place as micro (REQ-onsets-quantize-to-a-cell-and-a-micro)
  Given an onset on the second eighth-note triplet of a beat
  Then it is drafted on cell 1 with micro +8 at 1/16
  And a part with an onset off the 1/24-cell grid snaps with micro 0
# pinned by: tests/state/midi-draft.test.ts

Scenario: A held note is tied (REQ-a-long-note-is-tied)
  Given a note three and a half sixteenths long at 1/16
  Then cells 0-2 tie with gate 1 and cell 3 has gate 0.5
# pinned by: tests/state/midi-draft.test.ts

Scenario: A six-note chord keeps its top and bass (REQ-four-tracks-hold-the-top-and-the-bass)
  Given six notes struck together
  Then four tracks hold the highest, the lowest and the two highest of the rest
  And the report counts two dropped notes
# pinned by: tests/state/midi-draft.test.ts

Scenario: A roll is a ratchet (REQ-a-roll-is-a-ratchet)
  Given a four-stroke 32nd-note snare roll on channel 10
  Then the snare row has ratchet 2 on two consecutive cells
  And four 64th notes are one cell at ratchet 4, and two hits two ticks apart are one hit
  And a repeated 32nd note on the synth is one step at ratchet 2
# pinned by: tests/state/midi-draft.test.ts

Scenario: A run of 16th-note triplets keeps its span (REQ-a-roll-is-a-ratchet, regression)
  Given two bars of closed hats in 16th-note triplets at 1/16
  Then each bar's hats are ratchet 2 on cells 0 1 3 4 5 7 8 9 11 12 13 15, and the chain is "A A"
  And no hit is dropped, and no bar after it drifts early
# pinned by: tests/state/midi-draft.test.ts

Scenario: A transposed repeat shares a bank (REQ-pages-fold-into-at-most-sixteen-banks)
  Given bar 2 equals bar 1 a fourth higher
  Then both play bank A and the chain is "A A+5"
# pinned by: tests/state/midi-draft.test.ts

Scenario: Twenty distinct bars fold into sixteen banks (REQ-pages-fold-into-at-most-sixteen-banks)
  Given twenty different bars, the first four repeated
  Then sixteen banks are used, the song is still every bar long, and four bars are approximated
# pinned by: tests/state/midi-draft.test.ts

Scenario: A last onset that rounds over the bar line is kept (REQ-the-chains-cover-the-song, regression)
  Given a one-bar file whose last onset is five ticks before the bar line
  Then the song is two bars long and the note plays on the first cell of bar 2
# pinned by: tests/state/midi-draft.test.ts

Scenario: Nothing is lost silently (REQ-onsets-quantize-to-a-cell-and-a-micro, REQ-the-chains-cover-the-song, REQ-one-meter-throughout, regression)
  Given a snare 32nd at half a cell and a snare triplet at 1.333 cells
  Then the snare row has one hit and the report counts one dropped note
  Given 1022 distinct 3/4 bars of quarter-note drums, drafted five bars per bank
  Then 1020 bars are drafted and a warning says so
  Given a crash cymbal in bars 1 and 4 and a kick in bar 2
  Then the song starts at bar 2 and is one bar long
  And a name with control characters and 500 more characters is cleaned and capped
# pinned by: tests/state/midi-draft.test.ts

Scenario: Percussion takes a free row (REQ-drum-notes-map-to-rows)
  Given channel 10 with kick, snare, conga and a crash
  Then the conga plays on a row the file does not use, with drum.t{i}.model Conga
  And the crash is reported as not played
# pinned by: tests/state/midi-draft.test.ts

Scenario: One meter throughout (REQ-one-meter-throughout)
  Given a 6/8 file at 100 BPM that changes to 2/4 later
  Then the song is 6/8 at 100 BPM and the report warns about the meter change
# pinned by: tests/state/midi-draft.test.ts

Scenario: A tempo change rides motion track A (REQ-tempo-changes-ride-a-motion-track)
  Given a four-bar 4/4 file at 100 BPM that changes to 120 at bar 3 and to 90 on beat 3 of bar 4
  Then transport.bpm is 100, motion.t0.slide is 0 and motion.rate is 1/16
  And motionTracks holds three banks on transport.bpm: 100 at cell 0; 120 at cell 0; 120 at cell 0 and 90 at cell 8
  And motionChain is "A A B C", and the report counts 2 changes and 3 banks
  And a file whose tempo never changes has no motion content
  And expandAuthorSong accepts the draft with motion.on, and an imported .mid lands with it
# pinned by: tests/state/midi-draft.test.ts, e2e/midi-import.spec.ts
# pinned by: tests/state/midi-draft.test.ts

Scenario: The draft is a valid song that keeps the sound (REQ-the-draft-is-an-author-song, REQ-the-draft-keeps-the-current-sound)
  Given a two-channel file and a patch
  Then expandAuthorSong accepts the draft, the patch values are in its params and voicing.mode is poly
# pinned by: tests/state/midi-draft.test.ts

Scenario: Every GM program suggests a factory sound (REQ-a-gm-program-suggests-a-sound)
  Then gmSound names a FACTORY_NAMES entry for each of programs 0-127
  And program 0 is piano, 4 rhodes, 19 pipes, 32 upright, 33 pbass, 56 brass, 81 lead and 89 pad
# pinned by: tests/state/midi-draft.test.ts

Scenario: The suggested sound is opt-in (REQ-a-gm-program-suggests-a-sound)
  Given a file whose busiest channel is an Electric Bass (finger)
  When the dialog opens
  Then Keep current is on and the suggestion names pbass
  When the suggestion is picked and Import pressed
  Then the draft's params carry the factory pbass sound
  And with only the drums on, the Sound choice is hidden
# pinned by: tests/ui/midi-import-modal.test.ts

Scenario: A .mid is its own kind with its own cap (REQ-a-midi-file-opens-the-review)
  Given "song.mid" and a file of type audio/midi
  Then fileKindOf is midi and importCapFor is MAX_MIDI_FILE_BYTES
# pinned by: tests/state/import-cap.test.ts

Scenario: The review lists the parts and re-drafts (REQ-the-review-shows-the-draft-before-it-lands)
  Given a file with two melodic channels and drums
  When the dialog opens
  Then the busier channel and the drums are on, the report names the banks
  And a file whose tempo changes reports its tempo track
  And with every toggle off, Import is disabled
  And a channel 10 of cymbals only disables Import and says nothing can play (regression)
# pinned by: tests/ui/midi-import-modal.test.ts

Scenario: Importing a .mid lands a song that Undo takes back (REQ-an-import-lands-like-any-import)
  Given a generated .mid chosen with the Song panel's Import
  When the dialog's Import is pressed
  Then the sequencer grid holds the notes, and the undo toast restores the previous song
  And a .mid dropped on the window opens the same dialog
# pinned by: e2e/midi-import.spec.ts
```

## Tests & verification

- Unit: `tests/state/midi-draft.test.ts`, `tests/state/import-cap.test.ts` — files
  built by `tests/fixtures/smf.ts`. `npm test`.
- UI: `tests/ui/midi-import-modal.test.ts` (jsdom).
- E2E: `e2e/midi-import.spec.ts` — `npm run e2e`.
- By ear (ADR-010): import a real multi-part file and play it; the tests prove the
  draft's shape, not that it sounds like the song.

## Open questions / future

- A sound per channel: the four tracks share one synth, so only one sound is
  suggested.
- Keeping meter changes: one meter is a song-level param, not automatable.
