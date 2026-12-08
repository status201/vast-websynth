# Sampler step locks (per-step pitch and slice)

```yaml
id: sampler-step-locks
status: implemented
version: 1
owner: core
related:
  - sampler              # the slot, its window and play() — what a lock narrows
  - step-settings        # the shared per-step model and edit row this extends
  - step-grid-editing    # the grid's wheel gesture
  - sample-chop          # the other way to re-sequence a break: slices spread to slots
  - time-stretch         # FIT a break to a bar, then equal slices land on the grid
  - song-file            # REQ-song-file-v10-adds-sampler-step-locks
  - song-authoring-dialect
  - untrusted-input
  - wheel-steps
  - ../decisions/adr-006-no-op-param-defaults
  - ../decisions/adr-007-songfile-additive-versioning
  - ../decisions/adr-014-dont-make-me-think
source:
  - src/state/pattern-model.ts          # SamplerStep, SAMPLER_STEP_DEFAULTS, SLICE_COUNTS
  - src/state/limits.ts                 # STEP_PITCH_MAX, SLICE_MAX
  - src/state/params.ts                 # sampler.t{i}.slices
  - src/audio/transport/sampler-machine.ts
  - src/audio/engine-params.ts          # bindMachineParams
  - src/state/serialize.ts              # compactSamplerStep
  - src/state/song-validate.ts          # readSamplerLocks
  - src/state/song-author.ts
  - src/ui/components/step-settings.ts  # the Pitch / Slice sliders, paintSamplerCell
  - src/ui/panels/sampler-panel.ts      # SLICES, the cell wheel
```

A sampler step can carry its own **pitch** and pick a **slice** of its slot, so one
slot plays a melodic line or a re-sequenced break.

## Background / Why

A slot's pitch and START/END are per slot ([sampler](sampler.md)
REQ-a-hit-plays-a-window-of-the-buffer), so one slot used to make one sound: a
melody took a slot per note, and re-sequencing a break meant spreading its chops
across slots ([sample-chop](sample-chop.md)). The p-lock idiom of the step
samplers (a step overrides a sound parameter for itself alone) answers both from
one slot. Two locks cover the musical cases. A **pitch** offset gives melodic
lines. A **slice** index into equal divisions of the slot's window gives the
classic "chop to grid" break edit, which [time-stretch](time-stretch.md)'s FIT
already makes exact: fit a one-bar break to the bar, set 16 slices, and slice k is
the 16th note k. Slices are **equal**, not onset markers on the slot: markers would be slot data
that persistence, the project zip and the song would all have to carry, and onset
slices already have a home as slots.

## Requirements

- **REQ-a-sampler-step-carries-two-locks** — A `SamplerStep` is a `TriggerCell` plus
  `pitch` (signed integer semitones, `-STEP_PITCH_MAX..+STEP_PITCH_MAX`, ±24) and
  `slice` (integer `0..SLICE_MAX`, 16; 0 = no lock). Both default to 0, a no-op
  (ADR-006), in `SAMPLER_STEP_DEFAULTS`. They are integers so they survive the
  export's rounding exactly and validate with `Number.isInteger`. **Sampler only**: a
  drum cell carrying either is tolerated, never read, and dropped on export, the
  treatment a trigger cell's `bend` gets ([step-settings](step-settings.md)
  REQ-a-seq-step-carries-a-bend). An authoring file's drum hit carrying either is
  ignored the same way, as its `bend` is: refusing the song would break a file
  that loaded before the locks existed.

- **REQ-a-step-pitch-adds-to-the-slot** — A hit's rate is
  `2 ** ((slotPitch + step.pitch) / 12)`: the step transposes the slot, varispeed
  like the slot's own PITCH, so it also changes the hit's length. Every ratchet
  sub-hit carries it. When the sum is 0 no `playbackRate` is written: a +12 step
  on a −12 slot takes the plain path.

- **REQ-slices-divide-the-window** — `sampler.t{i}.slices` sets the slot's slice
  count N from `SLICE_COUNTS` (`off, 2, 3, 4, 6, 8, 12, 16`; off = 1). The divisions
  are equal parts of the slot's **clamped START..END window**, not of the file, so
  trimming a break before slicing it is the same gesture it always was. Its default,
  off, changes nothing. The list is append-only: its index is what a song stores.

- **REQ-a-step-slice-picks-a-part** — With N > 1 and `slice` k ≥ 1, a hit plays part
  `(k − 1) mod N` of the window. **It wraps rather than clamps**, so lowering the
  count reshuffles a pattern's parts instead of piling every high lock onto the last
  part. With N = 1 or k = 0 the lock is inert and the whole window plays. The part
  replaces the window's `start`/`end` *before* the rest of `play()` runs, so
  everything downstream applies unchanged:
  - the window stays in forward coordinates, so `rev` plays that part backwards;
  - **every part reaches zero at its own end**: the last on the buffer's end, by
    [sampler](sampler.md) REQ-a-slot-ends-at-zero's fade, and an inner part by the
    same early fade. It never fades through the audio after it, because that audio
    is the next part's onset: a break cut on its hits would otherwise sound each
    step's following hit for the fade's length, and parts played in order would
    double every onset. A slot ATK longer than the part is shortened to fit it,
    so the attack ramp still ends before the part's fade begins;
  - the gate choke, decay, choke groups and the shortest-cut rule are untouched.

- **REQ-locks-belong-to-the-pattern** — Only a **pattern hit** reads the locks. A
  manual trigger (`triggerSlot`: the name's audition, a MIDI pad, a channel-10 note)
  plays the slot as it is, because it has no step.

- **REQ-the-edit-row-carries-pitch-and-slice** — The sampler's edit row
  ([step-settings](step-settings.md) REQ-the-sampler-row-carries-its-locks) carries a
  **Pitch** slider (±24, readout `+5 st`) and a **Slice** slider (0..16, readout
  `off`, else the part that plays as `k/N`). The Slice control is dimmed while
  inert (N = 1 or k = 0) but stays editable. Both are the Micro slider's factory, so
  their gestures and testids are inherited.

- **REQ-a-locked-cell-says-what-it-plays** — A sampler cell's label shows its locks:
  the pitch as `+5` / `-7`, the part that plays as its number when the slot is
  sliced, or both as `3 +5`. A lock that is inert (a slice with SLICES off) shows
  nothing on the grid, because the label says what is heard. Changing SLICES repaints
  the slot's row and the edit row's readout. The tooltip says the same: the pitch
  and the part that plays as `slice 3/8`, and nothing for an inert lock. A drum
  cell's tooltip names no lock, even when it carries a stray one.

- **REQ-the-wheel-steps-a-cells-pitch** — The wheel on a sampler cell steps that
  step's pitch by one semitone per notch (Shift: 12), clamped to ±24, and selects the
  cell. It is wired through `attachWheelSteps`, so it steps by distance and only
  once aimed at ([wheel-steps](wheel-steps.md)). This is the seq grid's wheel,
  with the slot's pitch standing in for the note.

- **REQ-slices-sit-on-the-slot-strip** — SLICES is a dropdown on the selected-slot
  strip beside CHOKE: a count is a name on a short list, and a knob landing between
  "8" and "12" would misstate it. The strip's Reset returns it to off.

## Technical design

### Contract / public interface

```yaml
SamplerMachine:
  setSlotSlices(slot, count)          # count >= 1; 1 = off. Read per hit, like setSlotStart
  play(slot, when, vel, chokeAt?, manual?, lock?: StepLock)   # private
StepLock: { pitch: number, slice: number }   # what onTick hands play() from the cell
slicePart(startSec, endSec, count, slice): [number, number]
  # pure, exported for the test: the window unchanged when inert, else part (slice-1) mod count
step-settings.ts:
  StepSettingsEditorOptions.sampler?: { get, set, sliceCount: () => number }
  paintSamplerCell(sb, cell, sliceCount): void
  samplerCellLabel(cell, sliceCount): string    # '' at defaults
```

### Data shapes

```yaml
SamplerStep: TriggerCell + { pitch: int -24..24, slice: int 0..16 }
SAMPLER_STEP_DEFAULTS: TRIGGER_CELL_DEFAULTS + { pitch: 0, slice: 0 }
limits.ts: STEP_PITCH_MAX = 24, SLICE_MAX = 16
SLICE_COUNTS: [1, 2, 3, 4, 6, 8, 12, 16]        # pattern-model.ts; append-only
SLICE_LABELS: [off, 2, 3, 4, 6, 8, 12, 16]
sliceCountAt(index): number                    # the param's stored index -> its count; 1 off the table
sampler.t{i}.slices: { discrete, labels: SLICE_LABELS, default: 0 }
```

### Layer touchpoints & ordering

```yaml
engine-params.ts bindMachineParams: sampler.t{i}.slices -> setSlotSlices(i, SLICE_COUNTS[v])
sampler-machine.ts onTick: forEachActiveHit -> play(s, h.t, vel, chokeAt, false, {pitch, slice})
  play(): rate from slot + step pitch; slicePart() narrows startSec/endSec after the
  MIN_WINDOW clamp and before `trimmed` / `toBufferEnd` are derived
ui: sampler-panel.ts passes `sampler` to StepSettingsEditor; subscribes
  sampler.t{i}.slices to repaint row i and refresh the editor
testids: sampler-pitch (+ -track/-dec/-inc/-value), sampler-slice (same parts),
  sampler-slices (the strip dropdown's cell)
```

### Persistence

The locks are step fields in `PatternStore`, so they travel in the song as
`samplerBanks` cell keys, dropped at 0 ([song-file](song-file.md)
REQ-song-file-v10-adds-sampler-step-locks). SLICES is a param, so it rides the
song's `params` like every other slot setting. No buffer metadata, so
[sample-persistence](sample-persistence.md) and the
[project zip](project-export.md) are untouched.

## Gesture inventory

The edit-row controls inherit the Micro slider's row ([step-settings](step-settings.md)
"Gesture inventory — the Micro control").

| Control | Gesture | Outcome | Precedent |
| --- | --- | --- | --- |
| Pitch slider | − / + | −1 / +1 semitone | Bend |
| Pitch slider | drag / arrows (focused) | sweep / ±1, whole semitones | Bend |
| Pitch slider | double-click | back to 0 | Bend; the knobs |
| Slice slider | − / + / drag / arrows | −1 / +1 / sweep, whole slices | Micro |
| Slice slider | double-click | back to 0 (no lock) | Micro |
| a sampler cell | wheel, once aimed | ±1 semitone (Shift ±12), selects the cell | the seq grid's wheel |
| SLICES | pick | the slot's count | CHOKE beside it |

## Scenarios (BDD)

```gherkin
Scenario: A step transposes its slot (REQ-a-step-pitch-adds-to-the-slot)
  Given slot 0 at pitch -5 and a step with pitch +7
  When the step fires
  Then playbackRate is 2^(2/12)
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: Opposite pitches cancel to the plain path (REQ-a-step-pitch-adds-to-the-slot, edge)
  Given slot 0 at pitch -12 and a step with pitch +12
  When the step fires
  Then play() writes no playbackRate
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A ratchet carries the lock to every sub-hit (REQ-a-step-pitch-adds-to-the-slot)
  Given a step with pitch +3, slice 2 and ratchet 2 on a slot with 4 slices
  When it fires
  Then both sub-hits play at 2^(3/12) from the second part
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A slice plays its part of the window (REQ-a-step-slice-picks-a-part)
  Given a 2 s buffer, SLICES 4 and a step with slice 3
  When the step fires at t
  Then the source starts at offset 1.0 s and is silent 0.5 s after t
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: Slices divide the window, not the file (REQ-slices-divide-the-window)
  Given start 0.5 and end 1 on a 2 s buffer, SLICES 2 and a step with slice 1
  When the step fires
  Then the source starts at offset 1.0 s and plays 0.5 s
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A slice past the count wraps (REQ-a-step-slice-picks-a-part, edge)
  Given SLICES 4 and a step with slice 6
  Then it plays the second part
# pinned by: tests/audio/transport/sampler-step-locks.test.ts (slicePart)

Scenario: A slice lock with SLICES off plays the whole window (REQ-a-step-slice-picks-a-part, edge)
  Given SLICES off and a step with slice 3
  When the step fires
  Then the hit takes the plain path: no offset and no window cut
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A reversed slice plays that part backwards (REQ-a-step-slice-picks-a-part)
  Given a 2 s buffer, rev on, SLICES 4 and a step with slice 1
  When the step fires
  Then the reversed copy plays from offset 1.5 s for 0.5 s
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: The last part fades into the buffer's end (REQ-a-step-slice-picks-a-part, regression guard)
  Given a 2 s buffer, SLICES 4 and a step with slice 4
  When the step fires at t
  Then the per-hit gain reaches 0 at t + 0.5, the buffer's end, not a CHOKE_FADE past it
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: An inner part fades out inside itself (REQ-a-step-slice-picks-a-part, regression)
  Given a 2 s buffer, SLICES 4 and a step with slice 3
  When the step fires at t
  Then the per-hit gain reaches 0 at t + 0.5, the part's end, not a CHOKE_FADE past it
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A long attack is shortened to fit the part (REQ-a-step-slice-picks-a-part, edge)
  Given a 2 s buffer, SLICES 16, ATK 0.3 s and a step with slice 5
  When the step fires at t
  Then the attack ramp ends by t + 0.12 and the per-hit gain reaches 0 at t + 0.125
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A pad plays the slot, not a step (REQ-locks-belong-to-the-pattern)
  Given SLICES 4
  When triggerSlot(0) runs
  Then the whole window plays at the slot's own pitch
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: An unlocked step at an untouched slot is the plain path (REQ-a-sampler-step-carries-two-locks, regression)
  Given every sampler.t0.* param at its default and a step with pitch 0, slice 0
  When it fires
  Then play() writes no playbackRate, passes no offset and schedules no window cut
# pinned by: tests/audio/transport/sampler-step-locks.test.ts

Scenario: A song without locks is unchanged (REQ-a-sampler-step-carries-two-locks, regression)
  Given a v9 song whose sampler cells carry no pitch or slice
  When it is restored and re-exported
  Then every step has pitch 0 and slice 0, and the export carries neither key
  And a step with pitch -3, slice 5 round-trips exactly
# pinned by: tests/state/sampler-step-locks.test.ts

Scenario: A drum cell's stray lock is dropped (REQ-a-sampler-step-carries-two-locks, edge)
  Given a drum cell carrying pitch 4
  When the song is exported
  Then the drum cell has no pitch key
# pinned by: tests/state/sampler-step-locks.test.ts

Scenario: The edit row writes the locks (REQ-the-edit-row-carries-pitch-and-slice)
  Given the sampler edit row on a selected step, its slot at SLICES 8
  When + is pressed twice on Pitch and three times on Slice
  Then the step has pitch 2 and slice 3, and the Slice readout says 3/8
  And the drum and seq rows have no Pitch or Slice controls
# pinned by: tests/ui/step-settings.test.ts

Scenario: An inert slice is dimmed, not hidden (REQ-the-edit-row-carries-pitch-and-slice)
  Given a step with slice 3 on a slot with SLICES off
  Then the Slice control is dimmed and still editable
# pinned by: tests/ui/step-settings.test.ts

Scenario: A cell's label says what it plays (REQ-a-locked-cell-says-what-it-plays)
  Given a step with pitch +5 and slice 11 on a slot with SLICES 8
  Then its label reads "3 +5"
  And with SLICES off it reads "+5"
# pinned by: tests/ui/step-settings.test.ts, tests/ui/sampler-panel.test.ts

Scenario: The wheel retunes a cell (REQ-the-wheel-steps-a-cells-pitch)
  Given the pointer aimed at sampler cell (1, 4)
  When the wheel scrolls up one notch
  Then step 4 of slot 1 has pitch +1 and is the selected step
# pinned by: tests/ui/sampler-panel.test.ts

Scenario: Locks survive a save and load (REQ-a-sampler-step-carries-two-locks)
  Given slot 0 at SLICES 4 and a step locked to slice 2, pitch +7 through the edit row
  When the song is saved and loaded again
  Then the step still reads "2 +7"
# pinned by: e2e/sampler.spec.ts
```

## Tests & verification

- `tests/audio/transport/sampler-step-locks.test.ts` (the machine), `tests/state/sampler-step-locks.test.ts`
  (model, export, validator, dialect), `tests/ui/step-settings.test.ts` (the edit row, the
  label), `tests/ui/sampler-panel.test.ts` (the wheel, the repaint, SLICES on the strip),
  `e2e/sampler.spec.ts` (save and load).
- **By ear** (ADR-010): a break FIT to a bar at SLICES 16, re-sequenced on one bank,
  and a melodic line in step pitch on a second slot, rendered through
  `npm run bench:audio -- --project <zip>` and `--browser firefox`, A/B'd against the
  same song with the locks stripped. Listen for a click at a part's edge and for the
  pitch steps landing in tune.

## Open questions / future

- **Onset slices in one slot** — the chop's markers kept on the slot so a step can
  pick a detected part. That is slot metadata, so it is a persistence and project-zip
  change; [sample-chop](sample-chop.md) spreading to slots covers it meanwhile.
- **More locks** — start, decay or reverse per step. Each is another cell field and
  song-format change (ADR-007), and should earn its place the way these two did.
- **Bank-level locks in the dialect** — a whole bank transposed or sliced by one key.
  A step object only, for now, like `bend`.
