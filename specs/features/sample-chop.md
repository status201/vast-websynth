# Sample chop

```yaml
id: sample-chop
status: implemented
version: 4
owner: core
related:
  - sampler
  - sampler-step-locks    # equal slices of one slot, picked per step
  - sample-recorder
  - sample-persistence
  - project-export
  - dialog
  - toast
  - untrusted-input
  - dropdown
  - panel-tabs           # REQ-chop-row-lives-in-a-tab's strip
  - testids
source:
  - src/audio/recorder/buffer-dsp.ts        # sliceEqual / detectOnsets (pure)
  - src/audio/recorder/buffer-edit.ts       # crop / fades / peakOf: the boot half buffer-dsp re-exports
  - src/ui/components/studio-tools.ts       # buildChopPage: the chop row and Spread
  - src/ui/components/studio-waveform.ts    # the markers: drawn, hit-tested, dragged
  - src/ui/components/record-sound-modal.ts # owns the marks and the selection
  - src/audio/transport/sampler-machine.ts  # setBuffer — the one fill path
```

Chop a loaded break into slices and spread them across the sampler's slots, so a
one-bar loop becomes eight playable one-shots on the existing grid.

## Background / Why

A beatmaker cuts one long recording at its transients and replays the pieces in a
new order. The [record/edit modal](sample-recorder.md) already owns the hard half
(waveform, selection handles, preview, undo), so chopping is a slice calculation
plus a way to place the results.

**Slices go to slots** (the MPC's "chop to pads"). As slots, slices inherit the
whole per-slot channel ([sampler](sampler.md)
REQ-each-slot-has-a-channel/REQ-a-hit-plays-a-window-of-the-buffer) and the
existing eight-lane grid, and they can be cut at detected onsets. The other route,
**equal** slices of one slot picked per step, is
[sampler-step-locks](sampler-step-locks.md): one lane and no new buffers, but equal
parts only. A break FIT to the bar suits the step locks; a live take with uneven
hits suits the chop.

## Requirements

- **REQ-slices-are-real-buffers** — **Slices are real, short buffers, one per
  slot.** Spreading crops the audio and hands each piece to
  `SamplerMachine.setBuffer` — the single fill path ([sampler](sampler.md)
  REQ-set-buffer-is-the-one-door) — so [persistence](sample-persistence.md) and [project
  export](project-export.md) work with no knowledge of chopping. Deliberately
  **not** eight slots sharing one buffer with different start/end windows:
  `SampleAutosave` reconciles by `AudioBuffer` *reference identity*, so sharing
  would write eight copies of the whole break to IndexedDB and eight full WAVs
  into a project zip. Real slices total roughly the original's bytes.

  Slices then persist like any other slot: device-locally through
  [sample-persistence](sample-persistence.md), and — because a *song* stores only
  filenames while a **project zip** stores the audio
  ([project-export](project-export.md)) — a chopped kit travels intact by
  exporting the **project** rather than the song.

- **REQ-chop-divides-the-selection** — **The chop divides the current selection,
  not the whole file.** The modal's rule is already "effects apply to the
  selection"; chopping follows it, so topping and tailing a break before cutting
  it is the same gesture it always was. A crop moved **after** the chop hides the
  cuts outside it: they are not drawn, grabbed, counted in the row's label, or
  spread. Widening the crop brings them back.

- **REQ-two-ways-to-place-the-cuts** — **Two ways to place the cuts, and the
  markers are draggable after either.** `sliceEqual(n)` divides the selection
  evenly — what a clean one-bar loop wants. `detectOnsets` places them at
  transients — what a live recording wants. Neither is trusted to be right:
  every boundary can be dragged, because an onset detector that cannot be
  corrected is worse than no detector.

- **REQ-detect-onsets-is-pure-and-cheap** — **`detectOnsets` is pure and
  cheap.** Short-time RMS over a mono mixdown, peaks in the rising edge above a
  threshold, with a minimum spacing so a snare's body does not register as a
  second hit. It lives in `buffer-dsp.ts` beside `crop`/`normalize` —
  [sample-recorder](sample-recorder.md) already requires new edit operations to
  be pure and `AudioContext`-free, which is what makes this unit-testable
  against a synthetic click train.


- **REQ-no-slice-spreads-into-a-missing-slot** — **No slice is ever spread into
  a slot that isn't there.** Spreading starts at the picker's slot and fills
  forward, so from S5 there is room for four. Two things enforce that, and
  **both are needed**:
  - the count dropdown lists only counts that fit, so an over-long chop cannot be
    *made* from the current slot; and
  - the picker can still **move after** a chop, so the fit is re-checked whenever
    it does. A chop that no longer fits **disables Spread and says why** — it is
    not quietly re-cut, and it is *not* clamped at spread time. The user chose
    that many slices, and dropping or merging the tail is a silent edit.

- **REQ-spreading-is-confirmed-then-reversible** — **Spreading is confirmed,
  then reversible.** It overwrites up to eight slots at once, so it asks first
  ([dialog](dialog.md)) naming what it will replace. Afterwards a
  [toast](toast.md) offers **Undo**, which restores every overwritten buffer
  *and* name together — the same contract `samplerSlotClearRow` provides for a
  single slot, and for the same reason: the pattern-undo stack carries steps
  only, so an audio mutation has to own its own reversal.

- **REQ-slices-are-named-for-their-origin** — **Slices are named for their
  origin.** `amen-break.wav` chopped four ways gives `amen-break 1/4` …
  `amen-break 4/4`, so the grid's row labels say what is in them and a saved
  song's `sampleNames` still describe the material after the audio is gone
  ([sampler](sampler.md) REQ-only-sample-filenames-persist).

- **REQ-a-boundary-lands-at-or-before-its-onset** — **A boundary lands at or
  *before* its onset, never after.** The rising-energy signal peaks one analysis
  frame *into* the attack — the frame holding a hit's first samples is only
  partly loud, so the next one shows the bigger jump — and cutting there saws
  the front off the slice's own transient. `detectOnsets` therefore walks back
  to the foot of the rise, capped at `ONSET_BACKOFF_FRAMES` so a slow swell
  cannot drag the cut into the previous slice. The error has to be **signed**: a
  few ms early costs a slice some lead-in silence, a few ms late costs it its
  attack, and only one of those is still a chop. A test asserting "within a few
  ms" passes either way, which is why the ones here assert the direction.

- **REQ-chop-row-lives-in-a-tab** — (v3) **The chop row is the studio's `Chop`
  tab** — the tab strip and its rules are [sample-recorder](sample-recorder.md)
  REQ-the-tools-are-tabs. What this spec owns is the consequence: the editor
  opens on Effects, so the chop is something the user goes to rather than
  something the editor opens with.

  The **boundary markers are not part of the tab**. They are strokes on the
  waveform the studio already draws (REQ-two-ways-to-place-the-cuts), and the
  waveform is above every tab — so a chop laid out and then left for another tab
  stays visible and stays draggable. Switching tabs hides the *controls*, never
  the cut.

## Technical design

### Contract / public interface

```yaml
# src/audio/recorder/buffer-dsp.ts — pure, AudioContext-free
sliceEqual(a: CapturedAudio, n, from?, to?): number[]
  # n-1 interior boundaries, evenly spaced across [from, to). Never returns the
  # outer edges: a boundary list is what falls BETWEEN slices.
detectOnsets(a: CapturedAudio, opts?): number[]
  # opts: { from, to, maxSlices, minGapMs, threshold }
  # Interior boundaries at rising-energy peaks, same shape as sliceEqual so the
  # two are interchangeable at the call site.
sliceRanges(from, to, bounds): Array<[number, number]>
  # Boundaries -> consecutive [start, end) pairs. One definition, so the drawing,
  # the count and the crop cannot disagree.
```

### Data shapes

```yaml
# Modal-local state (nothing persists — a chop is an edit, not a document)
marks: number[]         # interior boundaries, absolute sample indices, ascending
chopCount: number       # 0 = no chop; else marks.length + 1
# Spread's undo record, held by the toast closure only
prev: Array<{ slot: number; buffer: AudioBuffer | null; name: string | null }>
```

### Layer touchpoints & ordering

```yaml
studio-tools.ts (buildChopPage):
  the `Chop` tab — see sample-recorder.md REQ-the-tools-are-tabs:
    its page holds the chop row
  chop row: Dropdown(counts) · Detect · Spread to slots
  markers drawn by studio-waveform.ts `redraw`, dragged on the canvas — the hit test checks markers
    BEFORE the crop handles, which are separate DOM elements and keep priority
    where they overlap
  Spread: confirmDialog -> crop per range -> setBuffer + setSampleName -> close
          -> showToast({ actionLabel: 'Undo' })
buffer-dsp.ts: sliceEqual / detectOnsets / sliceRanges — no imports beyond types
```

### Persistence

Nothing. Marker positions live only while the modal is open: the *result* of a
chop is eight ordinary slots, and those persist by the routes they already had
([sample-persistence](sample-persistence.md), [project-export](project-export.md)).
Re-chopping needs the original file again, which is the same bargain every other
destructive edit in this modal already makes.

## Visual aids

```
the studio's Chop tab (REQ-chop-row-lives-in-a-tab)
|  .:iI|Ii:.  |  .:iI|Ii:.  |  .:iI|Ii:.  |  .:iI|Ii:.  |   <- markers, on every tab
  effects : CHOP : fit & shift : scratch
| Chop: 4 slices -> S1-S4      [4 slices v] [Chop][Detect][Spread] |
```

### Gesture inventory (ADR-014)

| Control | Tap / click | Drag | Long press | Double | Keyboard |
| --- | --- | --- | --- | --- | --- |
| `ptab-sample-chop` | shows the chop row | — | — | — | Enter/Space when focused |
| a boundary marker on the waveform | — | moves the cut (REQ-two-ways-to-place-the-cuts) | — | — | — |
| `chop-count` | opens the list | — | — | — | inherited from [dropdown](dropdown.md) |
| `chop-equal` | cuts the selection into equal slices | — | — | — | Enter/Space when focused |
| `chop-detect` | cuts at detected onsets | — | — | — | Enter/Space when focused |
| `chop-spread` | confirms, then fills the slots | — | — | — | Enter/Space when focused |

A `—` is a decision. Only the markers are continuous, and a second press is a
second, undoable chop. Precedent (law 4): `createPanelTabs`, and the crop
handles' own drag.

## Scenarios (BDD)

```gherkin
Scenario: The chop row waits on its tab (REQ-chop-row-lives-in-a-tab)
  Given a slot holding audio
  When the user opens it in the editor
  Then the Chop tab is visible and the chop row is not
  When the user picks the Chop tab
  Then the chop row appears with its slice count and its buttons
# pinned by: e2e/sample-editor-tabs.spec.ts, e2e/sample-chop.spec.ts

Scenario: Chop a break into four and play the pieces
  Given a 2 s loop is loaded in the editor
  When the user chooses 4 slices and presses Spread to slots
  Then slots 0..3 hold four consecutive quarters of the loop
  And each is named "<base> 1/4" … "<base> 4/4"
# pinned by: tests/audio/buffer-dsp.test.ts, e2e/sample-chop.spec.ts

Scenario: The chop divides the selection, not the file (REQ-chop-divides-the-selection)
  Given the crop handles select the middle half of a recording
  When the user chops it into two
  Then the two slices together are that middle half — the topped and tailed
    audio is not chopped and not spread
# pinned by: tests/audio/buffer-dsp.test.ts

Scenario: Cropping after a chop counts only the slices inside (REQ-chop-divides-the-selection, regression #269)
  Given a clip chopped into four
  When the right crop handle is dragged to 40 %
  Then the row reads 2 slices and names two slots, as Spread will fill them
  And pressing the waveform where a hidden cut was moves nothing
# pinned by: tests/ui/record-sound-modal.test.ts

Scenario: Transient detection finds the hits (REQ-detect-onsets-is-pure-and-cheap)
  Given a click train with four hits at known offsets
  When detectOnsets runs
  Then it returns boundaries at those offsets and not between them
# pinned by: tests/audio/buffer-dsp.test.ts

Scenario: A boundary never cuts into the attack it marks (REQ-a-boundary-lands-at-or-before-its-onset, regression)
  Given a click train with four hits at known offsets
  When detectOnsets runs
  Then every boundary is at or before its hit, within ~25 ms
# pinned by: tests/audio/buffer-dsp.test.ts

Scenario: A long decay does not register as a second hit (REQ-detect-onsets-is-pure-and-cheap, edge)
  Given one hit whose tail rings for half a second
  When detectOnsets runs with the default minimum gap
  Then exactly one onset is reported
# pinned by: tests/audio/buffer-dsp.test.ts

Scenario: The count offered fits the slots remaining (REQ-no-slice-spreads-into-a-missing-slot, edge)
  Given the slot picker is on S7
  When the chop count dropdown is opened
  Then it offers 2 only — never 8, which would drop six slices on the floor
# pinned by: e2e/sample-chop.spec.ts

Scenario: Moving the picker after a chop refuses rather than truncating (REQ-no-slice-spreads-into-a-missing-slot, regression)
  Given the selection has been chopped into four
  When the slot picker is moved to S6, which has room for three
  Then Spread is disabled and the row says four slices need four slots
  And the row never names a slot past the last one
  And moving back to a slot with room re-enables it with all four intact
# pinned by: e2e/sample-chop.spec.ts

Scenario: Spreading asks first and can be undone (REQ-spreading-is-confirmed-then-reversible)
  Given slots 0 and 1 already hold samples
  When the user spreads four slices over them and presses the toast's Undo
  Then both slots hold their previous audio and their previous names again
# pinned by: e2e/sample-chop.spec.ts

Scenario: Declining the confirmation changes nothing (REQ-spreading-is-confirmed-then-reversible, edge)
  Given a chop is ready to spread
  When the user cancels the confirmation
  Then every slot is untouched and the modal stays open on the same chop
# pinned by: e2e/sample-chop.spec.ts
```

## Tests & verification

- Unit: `tests/audio/buffer-dsp.test.ts` — `sliceEqual`, `sliceRanges`,
  `detectOnsets` against synthetic material with known onsets.
- E2E: `e2e/sample-chop.spec.ts` — the chop row, the fitted count, spread, its
  confirmation and its undo. Its `openEditor` helper picks the tab first
  (REQ-chop-row-lives-in-a-tab); `e2e/sample-editor-tabs.spec.ts` is what asserts the tabs themselves.
- **By ear** ([ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md)): a chop
  is only right if the slices *start on the hit*. Render one with
  `npm run bench:audio -- --sample <break.wav> --slot 0 --hits 4` and listen for a
  clipped attack or a leading fragment of the previous hit — neither shows up in a
  passing test.

## Open questions / future

- **Chop at the grid** — dividing by the song's bar rather than by a count, so a
  break recorded at another tempo lands on the meter. **Largely answered from the
  other side** by [time-stretch](time-stretch.md): fit the break to a bar first
  and an equal chop into 16 *is* the grid chop, with no new control. What is left
  open is chopping at the grid *without* retiming the audio — worth a surface only
  if fitting first turns out to be the wrong default for someone.
- **Onset slices picked per step** — the chop's markers kept on one slot for a
  step's `slice` to pick ([sampler-step-locks](sampler-step-locks.md) "Open
  questions"). Equal slices are what the step lock picks today.
- **Re-chop without re-loading** — the original is discarded once slices are
  spread. Keeping it would mean holding a second copy of every chopped break.
