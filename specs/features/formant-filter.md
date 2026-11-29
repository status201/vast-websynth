# Formant filter

```yaml
id: formant-filter
status: implemented
version: 2
owner: core
related:
  - filter-models
  - svf-filter
  - runtime-performance
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # FORMANT_TABLE, formantSolve, formantBlock
  - src/ui/filter-model-faces.ts          # FORMANT's face
  - src/state/factory-presets.ts          # the preset that shows it off
```

Filter model `5`, **FORMANT**, in the SPECIAL category: four parallel
band-passes tuned to the formants of a sung vowel, so a synth voice says *A*,
*E*, *I*, *O* or *U*, and anything between. The selector, faces, switching and
level matching are [filter-models.md](filter-models.md); this spec owns FORMANT's
DSP.

## Background / Why

A vowel is a spectrum with a few resonant peaks, the formants, whose
frequencies say which vowel it is. Four band-passes at those frequencies,
fed a bright source (a saw, a pulse), make it talk. Sweeping SHAPE through the
vowels with an LFO or the mod matrix is the classic "yoi-yoi" talking bass and
choir pad, which no low-pass of any kind can make.

## Requirements

- **REQ-formant-uses-a-vowel-table** — The formants are four per vowel, five
  vowels (A, E, I, O, U), each a centre frequency, a bandwidth and a level in
  dB: the tenor set of the Csound manual's formant table (F1–F4), held in
  `FORMANT_TABLE`.
- **REQ-formant-is-four-svf-bandpasses** — Each formant is a band-pass from the
  TPT state-variable core ([svf-filter](svf-filter.md)
  REQ-the-svf-core-is-tpt), taken as `k·band` so its peak gain is 1 at any Q,
  then weighted by its level. The four run in parallel on the same input and
  are summed.
- **REQ-formant-vowel-morph** — SHAPE, labelled **VOWEL**, sweeps A → E → I → O
  → U across its travel (A at 0, U at 1). Between neighbours each formant's
  frequency and bandwidth are interpolated in the log domain and its level in
  dB, so the sweep moves the peaks the way the vowels do, and an LFO or the mod
  matrix can sweep it smoothly. The readout names the nearest vowel.
- **REQ-formant-cutoff-shifts** — CUTOFF, labelled **SHIFT**, moves every
  formant by the same interval: `(cutoff − 90)` semitones, so the registered
  default 90 leaves the table's own frequencies and a default patch switched to
  FORMANT speaks plain vowels. The readout is that interval rounded to a whole
  semitone (`+5 st`, `-3 st`, `0 st` near 90; [shared-helpers](shared-helpers.md)
  REQ-a-signed-readout-is-signed-after-rounding). ENV, the
  filter envelope's velocity amount and KEYTRK add to it in semitones like every
  other model's cutoff (ADR-005). Each formant is clamped to
  `[FORMANT_MIN_HZ (60), 0.45·sr]`.
- **REQ-formant-reso-sets-sharpness** — RESO, labelled **Q**, scales every
  bandwidth by `2^(1 − 3·res/4.2)`: twice the table's at 0 (soft, breathy), the
  table's own near 1.4, a quarter at the top (sharp, whistling).
- **REQ-formant-is-click-free-under-modulation** — Coefficients are solved at
  nodes every `FORMANT_NODE` (16) samples, once per block for every channel. Node
  0 is where the last block ended, and each sample interpolates `g`, `k` and the
  level between its two nodes. So a fast LFO on VOWEL or a sweeping envelope on
  SHIFT moves the filters continuously rather than in steps, and the TPT core
  stays stable under it. A held setting skips the interpolation. The first
  block after a switch into FORMANT starts its nodes from that block's own values.
- **REQ-formant-drive-is-input-drive** — DRIVE scales the input into the
  wide-rail saturator (`satWide`), as SEM's does.
- **REQ-formant-is-bounded** — Output is finite and bounded at any setting: the
  input is under 3, each band-pass is linear and stable with unity peak gain, and
  the levels are at most 0 dB. The band states also carry a guard rail
  (`FORMANT_STATE_RAIL`) far above anything they reach. States below 1e-20 flush
  to 0 at block end.
- **REQ-formant-trim** — `TRIM_FORMANT` (4.65) puts FORMANT on GROWL's level
  at SHIFT 0, cutoff 90 (filter-models.md REQ-new-models-match-growl: a CUTOFF
  that is not a cutoff is matched where it is neutral). The trim is large because
  the band-passes take out a saw's fundamental, where most of its energy is.

## Technical design

### Per band, per sample

```js
// node coefficients: g = tan(pi*f/sr), k = bw/f, amp = 10^(dB/20)
a1 = 1/(1 + g*(g + k)); a2 = g*a1; a3 = g*a2       // TPT SVF solve
v3 = x - ic2; v1 = a1*ic1 + a2*v3; v2 = ic2 + a2*ic1 + a3*v3
ic1 = 2*v1 - ic1; ic2 = 2*v2 - ic2
out += amp * k * v1                                 // unity-peak band-pass
```

### Knob face (FORMANT)

```yaml
formant: { CUTOFF: { label: SHIFT, format: "±n st" }, RESO: { label: Q }, SHAPE: { label: VOWEL, format: A · E · I · O · U } }
```

### State

Slots `19..26` of the channel state: two integrators per band-pass.

## Scenarios (BDD)

```gherkin
Scenario: FORMANT is bounded at any setting (REQ-formant-is-bounded, stability)
  Given full-scale noise, maximum drive and maximum resonance
  When many blocks are processed at every vowel with SHIFT at both clamps
  Then every sample is finite and below a sane ceiling
# pinned by: tests/audio/formant-filter-worklet.test.ts

Scenario: Each vowel's peaks sit at its table frequencies (REQ-formant-uses-a-vowel-table)
  Given SHIFT at 0 and a vowel's SHAPE position
  Then a tone at that vowel's first formant passes far louder than a tone midway between its first two
# pinned by: tests/audio/formant-filter-worklet.test.ts

Scenario: SHIFT moves every formant by the same interval (REQ-formant-cutoff-shifts)
  Given the vowel A
  When SHIFT is +12 semitones
  Then a tone an octave above A's first formant passes as loudly as A's first formant did unshifted
# pinned by: tests/audio/formant-filter-worklet.test.ts

Scenario: The SHIFT readout's sign follows the semitones it shows (regression, REQ-formant-cutoff-shifts)
  Given FORMANT is the filter model
  When CUTOFF is anywhere that rounds to 0 semitones, either side of 90
  Then the readout is "0 st", never "+0 st"
  And a value that rounds to +1 reads "+1 st", one that rounds to -1 reads "-1 st"
# pinned by: tests/ui/filter-model-controls.test.ts

Scenario: A fast vowel sweep stays smooth (REQ-formant-is-click-free-under-modulation)
  Given a held sine and an LFO sweeping VOWEL end to end at 8 Hz
  Then the output's second difference never jumps past a few times its steady level
  And the output is finite throughout
# pinned by: tests/audio/formant-filter-worklet.test.ts

Scenario: A switch into and out of FORMANT does not click (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)
  Given a sine held through the filter
  When the model flips GROWL -> FORMANT -> SEM -> FORMANT -> DIODE on block edges
  Then the output's second difference across each switch stays under 1.5x the settled signal's
# pinned by: tests/audio/formant-filter-worklet.test.ts
```

## Tests & verification

- `tests/audio/formant-filter-worklet.test.ts`; the level pin in
  `tests/audio/filter-level-match.test.ts`; the golden hashes stay green.
- Cost, measured in the worklet alone against GROWL: 1.02x per voice held,
  0.89x with a modulated cutoff (nodes, not a solve a sample), and 15 µs a
  voice-block with VOWEL swept, about 2.3x GROWL's held cost. Through the whole
  graph at 8 voices `bench:perf` reads 26.1-26.4 % mean audio load against
  GROWL's 26.8-28.4 %.
- By ear: the preset with VOWEL swept by the LFO; a bass line with the filter
  envelope on SHIFT; Q at both ends.
