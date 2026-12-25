# Custom oscillator waves

```yaml
id: custom-waves
status: implemented
version: 2
owner: core
related:
  - oscillators                # the wave selector and the native path this extends
  - oscillator-sync            # the pair a custom wave moves into when it must
  - filter-models              # the category-in-the-title pattern the picker shares
  - control-labels             # what a shape may be called
  - untrusted-input            # the draw points are payload-reachable
  - ../decisions/adr-031-a-custom-wave-is-native-until-it-must-move
source:
  - src/state/osc-waves.ts               # labels, indices, draw param ids (boot path)
  - src/state/wave-shapes.ts             # shape maths + the built-in recipes (lazy)
  - src/audio/custom-waves.ts            # which wave each oscillator plays, and when it is rebuilt
  - src/audio/oscillator.ts              # Osc.setShape
  - src/audio/osc-pair-policy.ts         # when the pair plays a custom wave, and its tables
  - public/worklets/sync-osc.js          # table playback
  - src/audio/engine-params.ts           # the osc1/osc2 wave subscriptions
  - src/state/params.ts                  # registration
  - src/state/serialize.ts               # an empty drawing is not written
  - src/ui/osc-wave-families.ts          # the family table (UI-only)
  - src/ui/components/family-picker.ts   # the title dropdown + switch FILTER shares
  - src/ui/components/wave-icons.ts      # one glyph per shape
  - src/ui/panels/synth-panels.ts        # OSC 1 / OSC 2
```

OSC 1 and OSC 2 play more than the four classic waves: a set of built-in shapes,
and one drawn shape each.

## Background / Why

Sine, triangle, saw and square, plus a filter, reach a lot of subtractive sounds
and few others: no struck bell, no fixed formant, no digital grit. The Web Audio
`PeriodicWave` plays any single cycle, band-limited, at the cost of a built-in saw.

## Requirements

- **REQ-a-shape-is-points-and-an-edge** — A drawn shape is `SHAPE_POINTS` (32)
  values in `-1..1` across one cycle, plus an **edge** that says how they join:
  `smooth` (band-limited, harmonics 1-15 only), `line` (straight segments) or
  `step` (a staircase). Its harmonics come straight from the points: their DFT,
  repeated upwards and weighted by 1, `sinc²` or `sinc`. So the points and the first
  15 harmonics are two views of one thing, and no shape needs a large transform.
- **REQ-every-shape-is-levelled** — A shape has no DC, the RMS of the native saw
  (`SHAPE_RMS`) and a peak of at most `SHAPE_PEAK`, whichever is quieter. So
  switching shape changes the timbre and not the volume, and a faint drawing is as
  loud as a bold one. The wave is built with normalization **disabled**: the level is
  ours, and the same on every engine.
- **REQ-a-drawing-is-never-silent** — A flat drawing, the all-zero default included,
  plays as a sine.
- **REQ-osc-waves-are-append-only** — `osc1.wave` / `osc2.wave` index
  `OSC_WAVE_LABELS`. Indices 0-3 are `WAVE_LABELS`, 4 is `draw`, and the built-in
  shapes follow. The list is append-only: an index is a stored value in every preset,
  song and share link. The sub-oscillator and the LFOs keep the four basic waves.
- **REQ-basic-waves-are-unchanged** — Waves 0-3 take the path they always took, and
  a session that never selects a custom wave asks for none of this module (the idle
  warm-up still fetches it, for offline use).
- **REQ-shapes-load-on-first-use** — The shape maths and recipes load with the first
  custom wave selected. Until then, and if the load fails, the oscillator keeps the
  wave it was playing. A failure is logged, never thrown into the subscriber, and
  forgotten, so the next selection retries.
- **REQ-one-wave-serves-every-voice** — A built-in shape is one `PeriodicWave` per
  context, built on first use and kept. A drawn shape holds only its latest one.
- **REQ-redraws-are-coalesced** — Any number of point writes in one turn (a preset
  load writes 32) make one rebuild. During a drag, rebuilds are at least
  `REDRAW_MS` apart and the last one always lands. A write to a drawing that is not
  the selected wave rebuilds nothing.
- **REQ-a-custom-wave-moves-into-the-pair** — While sync is on, or while OSC 2 is a
  custom wave and FM is in use, the sync pair plays the shape ([oscillator-sync](oscillator-sync.md),
  ADR-031). Sync because a native node cannot reset its phase. FM because Gecko builds
  a custom wave's tables on the audio thread, 15-35 ms per oscillator under FM.
- **REQ-the-pair-reads-band-limited-tables** — In the pair a shape is one table per
  pitch range, √2 apart, each holding only partials below Nyquist there, and a
  continuous blend of two of them plays: nothing steps as the pitch moves. A sync reset
  gets the same residuals as any wave's. The shape keeps its level against a saw,
  synced and free-running.
- **REQ-a-custom-carrier-is-through-zero** — FM may run a custom OSC 2 backwards, as it
  does a native one. So does a basic OSC 2 that free-runs in the pair because OSC 1
  morphs, or touching MORPH would retune it. Two cases still stop at 0 Hz: a basic wave
  under sync, and a square.
- **REQ-one-table-serves-every-pair** — The main thread builds an oscillator's tables
  once and posts them once; every pair reads them. Nothing is built before a pair
  exists. A pair asked for a wave whose tables have not landed keeps its wave.
- **REQ-morph-fades-from-a-sine** — `osc{1,2}.morph` fades a custom wave from a sine at
  0% to the full shape at 100%, the default. The sine takes the phase of the shape's own
  fundamental, so nothing cancels on the way, and the loudness stays level. It is inert
  on the basic waves, whose panel shows WIDTH (or nothing) in its place.
- **REQ-morph-is-a-modulation-destination** — `morph 1` and `morph 2` are mod-matrix
  destinations, at full knob range, summed with the knob and clamped to 0-100%. So an
  envelope, an LFO or velocity can open the shape per voice.
- **REQ-morph-costs-nothing-at-rest** — A custom wave at 100% with no route on its morph
  plays natively. Below 100%, or while a route targets it, the pair free-runs in its
  place; a return releases it after `PAIR_RELEASE_HOLD_MS`. Each handover over a held note
  crossfades two oscillators that are not in phase: a dip of up to ~4 dB for ~20-40 ms. The per-voice junction a
  morph sums in is built when something first needs it.
- **REQ-the-osc-title-is-the-family-dropdown** — The OSC 1 and OSC 2 titles are
  family dropdowns like FILTER's ([filter-models](filter-models.md)
  REQ-the-filter-title-is-the-category-dropdown): the oscillator's name as legend
  over the family. The switch below shows that family's shapes, a
  built-in one as a bar per harmonic: a drawn cycle is fuzz at that size. Families
  are UI-only (`OSC_WAVE_FAMILIES`); the stored wave alone decides the sound. Picking
  a family selects the shape last used in it this session, or its first.
- **REQ-draw-points-are-not-targets** — The draw points are sound data, not
  controls. No motion lane and neither XY axis may drive one (`motionTargetAllowed`):
  a write per frame would rebuild the wave per frame.
- **REQ-automation-keeps-its-range** — A motion lane and the XY pad store a position,
  0-1 of the param's range, so a list that grows would move every stored position to
  another entry. `ParamDef.autoMax` holds what they span: the four basic waves on
  `osc{1,2}.wave`, the sources up to `key` on `mod.<n>.src`, the destinations up to `fm`
  on `mod.<n>.dst`. The entries past it are picked by hand.
- **REQ-an-empty-drawing-is-not-saved** — An oscillator whose 32 points are all 0 has
  no drawing, and no song or preset writes them (`compactParams`,
  [ADR-011](../decisions/adr-011-export-precision-and-default-sparse-serialization.md)).
  One non-zero point keeps all 32. The selected wave does not matter: a drawing stays in
  the file while another wave plays. Every load starts from the defaults, so a file
  without points loads an empty drawing, never the last sound's.
- **REQ-the-prose-table-folds-a-drawing** — The authoring guide and `params.md`
  list a drawing's 32 points on one line; `params.json` lists each.

## Technical design

### Data shapes (registry)

```yaml
osc{1,2}.wave:       { discrete, labels: OSC_WAVE_LABELS, default: 2 }   # 0..3 as ever
osc{1,2}.morph:      { range: 0..1, default: 1 }
osc{1,2}.drawEdge:   { discrete, labels: smooth | line | step, default: 1 }
osc{1,2}.draw.0..31: { range: -1..1, default: 0 }
```

They are scalar params, so presets, songs, share links and autosave carry a drawn
shape with no format change. An empty one is left out (REQ-an-empty-drawing-is-not-saved).

### Contract / public interface

```yaml
wave-shapes.ts (pure):
  Harmonics: { re, im }                 # cos / sin amplitudes, index = partial, 0 unused
  pointsToHarmonics(points, edge)       # levelled; a flat drawing gives a sine
  builtInShape(waveIndex)               # levelled harmonics of a built-in, or null
  shapeTables(harmonics)                # { tops, data, sine, lift }: the pair's tables, and morph's 0%
  shapeIconPath(harmonics)              # the glyph, in wave-icons' viewBox
custom-waves.ts:
  CustomWaves.setWave(osc, index)       # every osc{1,2}.wave write goes through here
  CustomWaves.redraw(osc)               # a draw point or the edge moved
OscPairPolicy.setShape(osc, wave, build)  # kept, and posted as soon as a pair exists
sync-osc.js port message: { osc: 0 | 1, wave, tops: [partials per table], data: Float32Array, sine: [cos, sin], lift }
Osc:
  setWave(0..3) / setShape(index, PeriodicWave)
```

### Layer touchpoints & ordering

`bindVoiceParams` sends `osc{1,2}.wave` to `CustomWaves`, which calls `Osc.setWave`
at once for a basic wave. A custom one is applied in a microtask, so a preset's wave
and its 32 points always land together. `Osc` defers the write while the node is
unheard ([oscillators](oscillators.md) REQ-wave-writes-reach-only-a-heard-oscillator).

## Scenarios (BDD)

```gherkin
Scenario: A drawn cycle becomes the harmonics that draw it (REQ-a-shape-is-points-and-an-edge)
  Given 32 points sampled from a sine, and from a sine plus its 5th harmonic
  When the edge is smooth
  Then only those harmonics are present, in the drawn proportion
  And with line or step the same points gain harmonics above the 16th
# pinned by: tests/state/wave-shapes.test.ts

Scenario: Shapes match in level (REQ-every-shape-is-levelled)
  Given every built-in shape and a faint and a bold copy of one drawing
  Then each has no DC, peaks within SHAPE_PEAK and reaches SHAPE_RMS unless the peak stops it
  And the faint and the bold drawing give the same wave
# pinned by: tests/state/wave-shapes.test.ts

Scenario: An empty drawing plays a sine (REQ-a-drawing-is-never-silent, edge)
  Given a drawing whose points are all equal, or not finite
  Then the wave is a sine
# pinned by: tests/state/wave-shapes.test.ts

Scenario: The stored indices keep their meaning (REQ-osc-waves-are-append-only, backward compat)
  Then OSC_WAVE_LABELS starts with the four basic waves and draw, in that order
  And sub.wave and lfo.wave still offer the four basic waves only
# pinned by: tests/state/wave-shapes.test.ts

Scenario: A basic wave never loads the shapes (REQ-basic-waves-are-unchanged, backward compat)
  Given osc1.wave moves through sine, triangle, saw and square
  Then each voice is told at once and the shape module is not asked for
# pinned by: tests/audio/custom-waves.test.ts

Scenario: A failed load keeps the old wave and retries (REQ-shapes-load-on-first-use, edge)
  Given the shape module fails to load once
  When a custom wave is selected
  Then nothing throws and the oscillator keeps its wave
  When a custom wave is selected again
  Then it plays
# pinned by: tests/audio/custom-waves.test.ts

Scenario: A wave left before it loaded is not applied (REQ-shapes-load-on-first-use, edge)
  Given a custom wave is loading
  When the user picks saw
  Then the oscillator plays saw when the load lands
# pinned by: tests/audio/custom-waves.test.ts

Scenario: A preset's drawing lands as one wave (REQ-redraws-are-coalesced)
  Given osc1.wave is draw
  When 32 points are written in one turn
  Then one PeriodicWave is built
  And writing points while osc1.wave is saw builds none
# pinned by: tests/audio/custom-waves.test.ts

Scenario: A custom wave syncs without aliasing (REQ-the-pair-reads-band-limited-tables)
  Given a drawn shape as the synced slave at several pitches and ratios
  Then its aliasing below 10 kHz is at the floor a saw slave is held to
  And free-running and synced it sits at the saw's level
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: A pitch sweep does not step (REQ-the-pair-reads-band-limited-tables, edge)
  Given a shape gliding through several table ranges
  Then no sample-to-sample step exceeds what the shape itself makes
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: A song that automates the wave plays as saved (REQ-automation-keeps-its-range, backward compat)
  Given a motion lane on osc1.wave at 1 and at 0.667, saved when there were four waves
  When it plays
  Then the oscillator is on square and on saw
# pinned by: tests/ui/taper.test.ts

Scenario: OSC 1's morph leaves an FM'd OSC 2 alone (REQ-a-custom-carrier-is-through-zero, regression)
  Given FM at index 3 on a sine, triangle or saw free-running in the pair
  Then it has the sidebands of through-zero FM, as the native oscillator does
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: FM runs a custom carrier backwards (REQ-a-custom-carrier-is-through-zero)
  Given a custom OSC 2 that is a sine, and a sine OSC 1, at FM index 3
  Then the output has the sidebands of through-zero FM
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: A pair waits for its tables (REQ-one-table-serves-every-pair, edge)
  Given a pair playing a saw
  When its wave param asks for a custom wave that has not been posted
  Then it keeps playing the saw, and changes once the tables land
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: FM on a custom OSC 2 frees the pair (REQ-a-custom-wave-moves-into-the-pair)
  Given osc2.wave is a custom wave
  When osc1.fm rises above 0
  Then every voice frees its pair, and releases it after FM returns to 0
# pinned by: tests/audio/engine-sync.test.ts

Scenario: MORPH fades level from a sine to the shape (REQ-morph-fades-from-a-sine)
  Given any built-in shape in the pair
  Then at 0% it is a pure sine, at 100% the shape, and no setting between is louder or quieter by more than 1.5 dB
# pinned by: tests/audio/sync-osc-shapes.test.ts

Scenario: Only a morph that moves frees the pair (REQ-morph-costs-nothing-at-rest)
  Given osc1.wave is a custom wave and osc1.morph is 100%
  Then no voice frees its pair
  When osc1.morph drops, or a matrix row targets morph 1
  Then every voice frees it
  And with osc1.wave at saw the same changes free nothing
# pinned by: tests/audio/engine-sync.test.ts

Scenario: The matrix reaches morph per voice (REQ-morph-is-a-modulation-destination)
  Given a row from the filter envelope to morph 1
  Then each voice's envelope reaches that voice's own morph junction
# pinned by: tests/audio/mod-matrix.test.ts

Scenario: The title picks the family (REQ-the-osc-title-is-the-family-dropdown)
  Given osc1.wave is saw
  Then the OSC 1 title reads BASIC and the switch shows the four basic waves
  When the user picks another family
  Then its first shape is selected, and picking BASIC again returns to saw
# pinned by: tests/ui/osc-wave-families.test.ts, e2e/custom-waves.spec.ts

Scenario: A glyph shows its shape (REQ-the-osc-title-is-the-family-dropdown)
  Then every built-in shape's glyph is the one drawn from its recipe
# pinned by: tests/ui/osc-wave-families.test.ts

Scenario: A motion lane cannot redraw a wave (REQ-draw-points-are-not-targets, edge)
  Then no lane may target a draw point
# pinned by: tests/state/wave-shapes.test.ts

Scenario: An empty drawing is left out of the file (REQ-an-empty-drawing-is-not-saved)
  Given osc1 has a drawing, osc2's points are all 0, and both oscillators play saw
  When the song or the preset is saved
  Then it holds all 32 points of osc1 and none of osc2
  And morph and drawEdge are written for both
# pinned by: tests/state/serialize.test.ts, tests/state/preset-file.test.ts

Scenario: A file without points clears the last drawing (REQ-an-empty-drawing-is-not-saved, edge)
  Given a session with a drawing
  When a song or a preset saved without points is loaded
  Then every point is 0
# pinned by: tests/state/song.test.ts, tests/state/preset.test.ts

Scenario: A preset saved with 64 zeros is the same sound (REQ-an-empty-drawing-is-not-saved, backward compat)
  Given a stored preset that writes its empty drawings
  When the same sound is imported from a file that omits them
  Then the import review calls it identical
# pinned by: tests/state/preset-file.test.ts

Scenario: A drawing is one line of the prose reference (REQ-the-prose-table-folds-a-drawing)
  Then paramTable lists each oscillator's 32 points as one row
# pinned by: tests/state/wave-shapes.test.ts
```

## Tests & verification

- `npm test`, `npm run e2e`.
- **By ear** (ADR-010, `recipes/verify-audio-by-ear.md`): every built-in shape is
  chosen by listening, held and played, on Chromium and Firefox.

## Open questions / future

- Custom waves for the sub-oscillator and the LFOs. The LFO would need the shape in
  `pwm.ts` too. (issue #181)
