# User scales

```yaml
id: user-scales
status: implemented
version: 1
owner: core
related:
  - scale-quantization         # the key these scales are one choice of
  - chord-tools                # degrees and numerals of a scale of any size
  - song-file                  # REQ-song-file-v14-adds-user-scales
  - motion-sequencer
  - motion-panel               # the readout that shows a name
  - untrusted-input            # the names are payload-reachable
  - ../decisions/adr-042-a-longer-scale-list-rescales-its-motion
source:
  - src/state/user-scale.ts               # ids, mask <-> steps, scaleLabel, readScale
  - src/state/scale-motion.ts             # the v14 upgrade
  - src/state/motion-rescale.ts           # the motion walk it shares with the v12 upgrade
  - src/utils/music.ts                    # the theory, over an index or a list of steps
  - src/state/patterns.ts                 # scaleNames, beside sampleNames
  - src/state/serialize.ts                # an empty bank is not written
  - src/audio/transport/scale-quantizer.ts
  - src/audio/engine-params.ts
  - src/ui/components/scale-editor.ts     # the editor in the KEY tab
  - src/ui/panels/key-panel.ts
```

Four scales the player makes: which notes, and a name. They are the last four entries
of the Scale list and save with the song.

## Background / Why

The built-in scales can never cover every player. A user scale is any set of 2 to 11
notes, stored relative to the root, so it transposes like a built-in one. Everything
that reads the key ([scale-quantization](scale-quantization.md)) treats it as one more
scale: the three trigger sites, chord memory, the chord writer, SNAP and both pictures.

## Requirements

- **REQ-a-user-scale-is-a-mask** — `scale.user.a` … `scale.user.d` are whole numbers
  0..4095. Bit *n* is the note *n* semitones above the root, so major is 2741, the
  numbering published scale catalogues use. One number per bank makes every edit one
  bus write. The root is read as present whatever bit 0 says, and a mask always
  survives the export rounding (four digits,
  [ADR-011](../decisions/adr-011-export-precision-and-default-sparse-serialization.md)).
- **REQ-an-empty-user-scale-is-chromatic** — A bank with no note besides the root, the
  default 0 included, is **empty**. Selecting it plays exactly as chromatic, and every
  reader says so: the KEY lamp is off, SNAP and the chord tools ask for a scale, the
  keyboard is untinted. All of them ask `readScale`, never `scale.type > 0`.
- **REQ-user-scales-are-always-listed** — `UA` `UB` `UC` `UD` are the last four entries
  of `SCALE_LABELS` whether or not they hold notes, because a motion lane stores a
  position along that list.
- **REQ-a-user-scale-can-be-named** — A name is display only. Every surface that shows
  the scale's value shows the prefix, then the name: `UA Hirajoshi`, or `UA` alone. The
  prefix keeps labels unique, whatever the names are. It comes from one function,
  `scaleLabel`: the Scale list, the KEY hint and a motion lane's readout. A motion
  lane's picker lists params, not values, so the name is in the readout beside it.
- **REQ-scale-names-belong-to-the-song** — Names live in `PatternStore.scaleNames` and
  save as the optional `scaleNames`, left out when no bank has one. A load is
  authoritative: a song without the field clears all four, unlike `sampleNames`. A name
  goes through `cleanName` at `MAX_SCALE_NAME_CHARS`
  ([untrusted-input](untrusted-input.md) REQ-names-are-capped) and reaches the DOM as
  text only.
- **REQ-an-empty-user-scale-is-not-saved** — `compactParams` leaves out a mask that is
  0, so a song without user scales is written as it always was.
- **REQ-older-scale-motion-keeps-its-scale** — A motion value on `scale.type` is a
  position along the list, and the list grew from 11 entries to 15. `upgradeScaleMotion`
  rewrites a v13 or older file on load so every value selects the scale it did, also
  after the song is saved again
  ([ADR-042](../decisions/adr-042-a-longer-scale-list-rescales-its-motion.md)). A file
  that never drives `scale.type` comes back as the same object.
- **REQ-motion-selects-a-user-scale-not-its-notes** — A motion lane and the XY pad may
  drive `scale.type` onto a user scale. They may not drive a mask
  (`motionTargetAllowed`): a sweep through masks is noise, not a scale.
- **REQ-an-edited-scale-is-heard-at-once** — Editing the bank that is playing re-keys
  every later note, the arpeggiator's included. A held note is released at the pitch it
  started ([scale-quantization](scale-quantization.md)
  REQ-resolve-once-release-the-stored-note). Editing another bank rebuilds nothing.
- **REQ-the-scale-editor-edits-the-chosen-bank** — The editor is in the KEY tab after
  the dropdowns, and only while the player has a user scale chosen. It follows the
  **authored** `scale.type` (`bus.home`), so a motion lane that steps through scales
  does not swap the bank under a finger.
  - Twelve toggles, `R` then `1` … `11`: semitones above the root. They are ordered by
    interval, so changing the root moves nothing. Each `title` names the interval and
    the note it is in this key.
  - A lane stepping `scale.type` repaints nothing in it.
  - `R` is always on and cannot be pressed off.
  - At eleven notes the one toggle left is disabled and says why: twelve is chromatic.
  - The map and the playable keyboard show each edit as it lands.
- **REQ-each-toggle-says-its-degree-and-note** — Under each toggle stand two labels: its
  scale degree, `1 b2 2 b3 3 4 b5 5 b6 6 b7 7`, and the note it is in this key. Semitones
  are a count; the degree is how players spell a chord, and the note is where to put a
  finger. A tooltip says it too, but a phone never shows one.
  - They are lit exactly while their toggle is on, `R` included.
  - Toggle and labels are one column, so they stay together when a phone wraps the
    twelve into two rows.
  - Notes are spelled with sharps, as in the Root list, the map and the hint. Where the
    degree makes that sharp really a flat (the b3 of C is a kind of E, so `D#` is Eb) the
    note's `title` gives the flat. A sharp that is right has no `title`.
  - They are text: no gesture, and hidden from assistive technology, which has the note
    and the interval from the toggle's `title`. The flat is a spelling aid on hover only.
- **REQ-a-user-scale-can-start-from-a-built-in** — **Start from** copies a built-in
  scale's notes into the bank and keeps the name. **Clear** empties the notes and the
  name. Each can replace ten toggles' work with one press, so each offers Undo in its
  toast, which puts back that bank's notes and name.
- **REQ-the-name-field-commits-once** — Enter, or leaving the field, stores the name.
  Escape puts the stored one back. No key typed in it reaches the musical keyboard or a
  shortcut.
- **REQ-a-load-ends-the-editors-pending-work** — Loading a song replaces the user
  scales, so nothing the editor was holding for the old song may reach the new one: a
  focused Name field shows the new song's name and drops its draft, and an Undo toast
  goes. A sound, which carries no key, leaves the toast.
- **REQ-bebop-needs-a-built-in-scale** — The bebop extra note is chosen per built-in
  scale ([scale-quantization](scale-quantization.md) REQ-bebop-is-relative-to-the-mode),
  so on a user scale it adds nothing and the hint says so. The fixed extra notes work.

## Technical design

### Contract / public interface

```yaml
src/utils/music.ts:
  ScaleRef: number | readonly number[]    # a SCALE_LABELS index, or semitone steps from the root
  FIRST_USER_SCALE: 11                    # USER_SCALE_COUNT: 4
  # isScaleActive, scaleSize, scaleTones, extraTone, buildQuantizeTable, degreeOf,
  # diatonicChord and degreeLabel take a ScaleRef. A user index on its own has no steps,
  # so it reads as inactive.
  DEGREE_LABELS: string[12]               # semitones above the root -> '1', 'b2', … '7'
  flatName(root, step): string | null     # the flat a note shown as a sharp really is, or null
src/state/user-scale.ts:
  USER_SCALE_IDS: readonly ParamId[]      # scale.user.a .. d
  isUserScaleId(id): boolean
  stepsOfMask(mask): readonly number[]    # ascending from 0; [] when empty
  maskOfSteps(steps): number
  userBankOf(type): number                # 0..3, or -1 for a built-in scale
  scaleRef(type, maskOf): ScaleRef        # an empty bank resolves to 0, chromatic
  readScale(bus): { root, type, scale: ScaleRef, extra }
  SCALE_PARAMS: readonly ParamId[]        # everything readScale depends on
  scaleIsOn(bus) / isEmptyUserScale(state): boolean
  onParams(bus, ids, fn): () => void      # fn once now, then on every change of ids
  scaleLabel(type, names): string
src/state/patterns.ts:
  PatternStore.scaleNames: (string | null)[4]
  PatternStore.setScaleName(bank, name) / onScaleNameChange(fn)
src/audio/transport/scale-quantizer.ts:
  ScaleQuantizer.setUserScale(bank, mask)
src/ui/components/scale-editor.ts:
  buildScaleEditor(bus, patterns): HTMLElement
```

### Data shapes

```yaml
scale.type:      { discrete, labels: SCALE_LABELS, range: 0..14, default: 0 }
scale.user.a..d: { range: 0..4095, step: 1, default: 0 }
SongFile.scaleNames?: (string | null)[4]     # v14
```

### Gesture inventory — the scale editor (ADR-014)

| Gesture | Outcome | Why |
| --- | --- | --- |
| tap an interval | toggles that note | one press, one note; pressing again undoes it |
| tap a degree or note label | — nothing | it explains the toggle above it; two targets for one note would look like two settings |
| hover a note that is really a flat | its `title` gives the flat | spelling matters to a reader, and not to the sound |
| tap `R` | — nothing; disabled, and says the root is always in the scale | a scale without its root has no degree 1 |
| `Tab`, then `Space` / `Enter` | moves to and presses a toggle | native buttons |
| drag across the row | — nothing | a swipe on a phone scrolls the panel |
| wheel over the row | — nothing | an invisible edit |
| pick from **Start from** | replaces the notes; toast with Undo | the chosen scale is the preview |
| tap **Clear** | empties notes and name; toast with Undo | no confirm on what one tap restores |
| Name: `Enter` / blur, `Escape` | store, restore | what a text field does elsewhere |
| double-tap, long press | — nothing | a second meaning would be undiscoverable |

### Persistence

The masks are params and the names a song field, so save, autosave, share links and the
project zip carry both. Presets carry neither: the key belongs to the song
([presets](presets.md) REQ-a-preset-is-only-a-sound).

## Scenarios (BDD)

```gherkin
Scenario: A mask and its notes are two views of one thing (REQ-a-user-scale-is-a-mask)
  Given any mask from 0 to 4095
  When it becomes steps and back
  Then every note besides the root survives, and the root is present
  And the steps of 2741 are the major scale's
# pinned by: tests/state/user-scale.test.ts

Scenario: Every user scale quantizes safely (REQ-a-user-scale-is-a-mask, stability)
  Given each possible user scale
  Then quantizing twice equals quantizing once, and stays within 0..127
# pinned by: tests/state/user-scale.test.ts

Scenario: An empty bank plays as written (REQ-an-empty-user-scale-is-chromatic)
  Given scale.type is UB and scale.user.b is 0
  Then notes pass unchanged and nothing on the key map is out of scale
  And the KEY lamp is off, and SNAP asks for a scale
  When a note is added to UB
  Then the lamp lights and notes snap
# pinned by: tests/state/user-scale.test.ts, tests/ui/key-panel.test.ts

Scenario: The list keeps its order (REQ-user-scales-are-always-listed, backward compat)
  Then the first eleven scale labels are the ones a v13 song indexes
  And UA, UB, UC and UD follow, with nothing after them
# pinned by: tests/utils/music.test.ts

Scenario: The name shows wherever the scale's value does (REQ-a-user-scale-can-be-named)
  Given UA is named "Hirajoshi"
  Then the Scale list, the hint and a motion lane on scale.type read "UA Hirajoshi"
  And an unnamed UB reads "UB"
# pinned by: tests/state/user-scale.test.ts, tests/ui/key-panel.test.ts, tests/ui/motion-readout.test.ts

Scenario: Two equal names still select their own bank (REQ-a-user-scale-can-be-named, edge)
  Given UA and UC are both named "major"
  When "UC major" is picked
  Then scale.type is UC's
# pinned by: tests/ui/key-panel.test.ts

Scenario: Names travel with the song and stop there (REQ-scale-names-belong-to-the-song)
  Given a song with a named UA is saved
  When it is loaded into an empty session, UA has its name
  And when a song without scaleNames is loaded next, UA has none
# pinned by: tests/state/song.test.ts

Scenario: A hostile name is made safe (REQ-scale-names-belong-to-the-song, edge)
  Given a file whose scale name is long, holds control characters and markup
  Then it is cleaned and capped, and shown as text
# pinned by: tests/state/song.test.ts, tests/ui/key-panel.test.ts

Scenario: A song without user scales is written as before (REQ-an-empty-user-scale-is-not-saved)
  Given only UA holds notes and no bank is named
  When the song is saved
  Then it holds scale.user.a, no other mask, and no scaleNames
# pinned by: tests/state/serialize.test.ts, tests/state/song.test.ts

Scenario: Older scale motion plays the scale it did (REQ-older-scale-motion-keeps-its-scale, backward compat)
  Given a v13 song driving scale.type from a track, from the pad's axis and from a bank's override
  When it is loaded, and when it is saved and loaded again
  Then each of the 10001 four-decimal positions selects the scale it selected before
  And motion on other params, and a file without scale motion, are untouched
# pinned by: tests/state/scale-motion.test.ts

Scenario: Motion reaches the user scales (REQ-motion-selects-a-user-scale-not-its-notes)
  Given a lane on scale.type at 1
  Then it selects UD
  And no lane may target scale.user.a
# pinned by: tests/state/motion-lanes.test.ts, tests/state/scale-motion.test.ts

Scenario: An edit re-keys the arp and strands nothing (REQ-an-edited-scale-is-heard-at-once)
  Given UA is playing and a key is held
  When UA is edited so that key maps elsewhere, and the key is released
  Then the note that started is the note released, and the arp's next note is in the new scale
# pinned by: tests/audio/engine-scale.test.ts, tests/audio/transport/arpeggiator.test.ts

Scenario: The editor stays on the chosen bank (REQ-the-scale-editor-edits-the-chosen-bank)
  Given the player chose UA and a motion lane is holding scale.type on UB
  When the 3 toggle is pressed
  Then UA gains the note and UB does not
  And with a built-in scale chosen the editor is not shown
# pinned by: tests/ui/scale-editor.test.ts

Scenario: Twelve notes cannot be reached (REQ-the-scale-editor-edits-the-chosen-bank, edge)
  Given UA holds eleven notes
  Then the last toggle is disabled and its title says twelve notes is chromatic
  And R is on and disabled throughout
# pinned by: tests/ui/scale-editor.test.ts

Scenario: The labels follow their toggle (REQ-each-toggle-says-its-degree-and-note)
  Given UA is chosen and empty
  Then the degrees read 1 b2 2 b3 3 4 b5 5 b6 6 b7 7, and only the root's column is lit
  When notes are added, by a toggle or Start from, and then cleared
  Then each column is lit exactly when its toggle is on
  And pressing a label changes nothing
# pinned by: tests/ui/scale-editor.test.ts, e2e/key.spec.ts

Scenario: The note labels follow the root (REQ-each-toggle-says-its-degree-and-note)
  Given the root is C and the notes read C to B
  When the root becomes A
  Then they read A to G#, and the degrees are unchanged
# pinned by: tests/ui/scale-editor.test.ts

Scenario: A sharp that is really a flat says so (REQ-each-toggle-says-its-degree-and-note)
  Given each of the twelve roots
  Then a note has a flat name only where its degree falls on the next letter
  And on C the D# label's title says Eb, and on A the C# label has none
# pinned by: tests/utils/music.test.ts, tests/ui/scale-editor.test.ts

Scenario: Start from and Clear can be undone (REQ-a-user-scale-can-start-from-a-built-in)
  Given UA is named and holds notes
  When Start from picks minor, UA holds minor and keeps its name
  And when Clear is pressed, UA is empty and unnamed
  And when that toast's Undo is pressed, both are back
# pinned by: tests/ui/scale-editor.test.ts

Scenario: Escape leaves the name as it was (REQ-the-name-field-commits-once)
  Given UA is named "Hirajoshi"
  When another name is typed and Escape is pressed
  Then the name is still "Hirajoshi"
  And typing it played no note
# pinned by: tests/ui/scale-editor.test.ts, e2e/key.spec.ts

Scenario: A song loaded over the editor keeps its own scales (REQ-a-load-ends-the-editors-pending-work, regression)
  Given song A's UA is named, the Name field has focus, and Clear has just been pressed
  When song B loads
  Then the field shows B's name, leaving it stores nothing new, and the Undo toast is gone
  And applying a sound instead leaves the toast
# pinned by: tests/ui/scale-editor.test.ts

Scenario: Bebop explains itself on a user scale (REQ-bebop-needs-a-built-in-scale, edge)
  Given UA holds seven notes and scale.extra is bebop
  Then the table equals the one without it, and the hint says bebop needs a built-in scale
# pinned by: tests/state/user-scale.test.ts, tests/ui/key-panel.test.ts

Scenario: A user scale survives a reload (end to end)
  Given UA is chosen, named and given notes in the KEY tab
  When the page is reloaded
  Then the scale, its name and the tinted keyboard are back
# pinned by: e2e/key.spec.ts
```

## Tests & verification

- `npm test`, `npm run e2e`.
- **By eye**: the editor on a phone width and in every theme.
- **By ear** (ADR-010, [verify-audio-by-ear](../recipes/verify-audio-by-ear.md)): a
  sequence and the arp through a user scale, and a motion lane stepping between a
  built-in scale and two user scales.

## Open questions / future

- Sharing a scale between songs, microtonal steps, and a scale that differs going up
  and down are not covered.
