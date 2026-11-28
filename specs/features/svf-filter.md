# SVF filter (SEM)

```yaml
id: svf-filter
status: implemented
version: 1
owner: core
related:
  - filter-models
  - ladder-filter
  - runtime-performance
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # svfCoef, semBlock
  - src/ui/filter-model-faces.ts          # SEM's face
  - src/state/preset.ts                   # the factory preset that shows it off
```

Filter model `2`, **SEM**, in the 2-POLE category: a 12 dB/oct state-variable
filter in the manner of the Oberheim SEM, whose one knob sweeps it continuously
from low-pass through notch to high-pass. The selector, categories, faces,
switching and level matching are [filter-models.md](filter-models.md); this spec
owns the SVF core, which FORMANT and SHERMAN reuse, and SEM's DSP.

## Background / Why

The two ladders are 4-pole and resonate into a scream or a growl. A 2-pole filter
is the other classic voice: gentler slopes, a rounder resonance that never takes
over, and on the SEM a mode knob that turns one filter into a low-pass, notch or
high-pass with every shade in between. A state-variable topology gives all three
outputs from one pair of integrators, so the morph costs a few multiply-adds,
and it is the building block the later band-pass and dual-filter models need.

## Requirements

- **REQ-the-svf-core-is-tpt** — The core is the trapezoidal (TPT,
  zero-delay-feedback) state-variable filter: Andrew Simper's linear trapezoidal
  SVF (Cytomic, "SvfLinearTrapOptimised2", 2013), the form Zavalishin derives in
  *The Art of VA Filter Design*. Per sample it yields low-pass, band-pass and
  high-pass from two integrator states. `g = tan(π·f/sr)`, with `f/sr` clamped to
  `[0.0001, 0.45]` so `tan` stays finite and the cutoff stays below Nyquist at
  any modulation, and `k = 1/Q`. It is unconditionally stable for `k > 0` under
  any coefficient modulation, which is why it is the core every SVF-based model
  shares.
- **REQ-sem-reso-is-geometric-q** — RESO maps to `Q = 0.5 · (Q_MAX/0.5)^(res/4.2)`
  with `Q_MAX = 30`: 0.5 (fully damped, no peak) at 0, ~0.8 at the default 0.5, 30
  at the top. Geometric, so each part of the knob's travel adds the same amount of
  peak. The SEM does not self-oscillate, and neither does this: at `Q_MAX` an
  impulse rings and decays.
- **REQ-sem-shape-is-a-mode-morph** — SHAPE, labelled **MODE**, morphs
  `out = lp·min(1, 2(1−s)) + hp·min(1, 2s)`: low-pass at 0, notch (`lp + hp`) at
  0.5, high-pass at 1, continuous in between so the LFO can sweep it. The readout
  names the nearest of `LP`, `NOTCH`, `HP`.
- **REQ-sem-drive-is-gentle** — DRIVE scales the input into the wide-rail
  saturator SCREAM uses (`satWide`, transparent at instrument levels), so it adds
  level and a soft edge, not a growl. The integrators are linear.
- **REQ-sem-is-bounded** — Output is finite and bounded at any setting. The two
  integrator states are clamped to `±SVF_STATE_RAIL` (16), far above anything an
  instrument level reaches (the default patch peaks near 0.6), so the clamp is
  inaudible in use and bounds the filter structurally. States below 1e-20 flush to 0
  at block end.
- **REQ-sem-coefficients-hoist-per-block** — `g`, `k` and the three solve
  coefficients are computed once per block when cutoff and resonance are
  block-constant (the scan-with-early-exit of ladder-filter.md
  REQ-filter-coefficients-hoist-per-block, cached across blocks), and per sample
  otherwise, through the same expression, so the two paths are bit-identical.
- **REQ-sem-trim** — `TRIM_SEM` (0.955) puts SEM on GROWL's level at the
  calibration point (filter-models.md REQ-new-models-match-growl). At the default
  resonance 0.5 SEM reads about 1.6 dB hotter, the round peak at Q ≈ 0.8 that a
  ladder's feedback does not give.

## Technical design

### The SVF tick

```js
// coefficients (per block or per sample)
g = tan(PI * clamp(f / sr, 0.0001, 0.45)); k = 1 / Q;
a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
// per sample, states ic1 (band), ic2 (low)
v3 = x - ic2;
v1 = a1 * ic1 + a2 * v3;          // band
v2 = ic2 + a2 * ic1 + a3 * v3;    // low
ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
hp = x - k * v1 - v2;
```

### Knob face (SEM)

```yaml
sem: { SHAPE: { label: MODE, format: nearest of LP · NOTCH · HP } }
```

### State

Slots `8..9` of the channel state (`ic1`, `ic2`), filter-models.md "Per-model state".

## Scenarios (BDD)

```gherkin
Scenario: SEM is bounded at any setting (REQ-sem-is-bounded, stability)
  Given full-scale noise, maximum drive and maximum resonance
  When many blocks are processed at several MODE values and the cutoff at both clamps
  Then every sample is finite and below a sane ceiling
# pinned by: tests/audio/sem-filter-worklet.test.ts

Scenario: SEM rings but does not self-oscillate (REQ-sem-reso-is-geometric-q)
  Given an impulse at maximum resonance
  Then it rings far longer than at resonance 0
  And with no further input it decays to exactly 0
# pinned by: tests/audio/sem-filter-worklet.test.ts

Scenario: MODE sweeps low-pass, notch, high-pass (REQ-sem-shape-is-a-mode-morph)
  Given a cutoff in the middle of the band
  Then at MODE 0 energy well above cutoff is attenuated and energy below passes
  And at MODE 1 energy well below cutoff is attenuated and energy above passes
  And at MODE 0.5 a tone at the cutoff is attenuated far below tones an octave either side
# pinned by: tests/audio/sem-filter-worklet.test.ts

Scenario: A block-constant cutoff and resonance hoist matches the per-sample path (REQ-sem-coefficients-hoist-per-block)
  Given the same input, cutoff and resonance
  When one processor receives length-1 arrays and another full 128-length constant arrays
  Then their outputs are identical
# pinned by: tests/audio/sem-filter-worklet.test.ts

Scenario: A switch into and out of SEM does not click (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)
  Given a sine held through the filter
  When the model flips GROWL -> SEM -> SCREAM -> SEM -> GROWL on block edges
  Then the output's second difference across each switch stays under 1.5x the settled signal's at the default resonance
  And under 2x at resonance 2, where the linear GROWL <-> SCREAM fade reads 7-12x
# pinned by: tests/audio/sem-filter-worklet.test.ts
```

## Tests & verification

- `tests/audio/sem-filter-worklet.test.ts`; the level pin in
  `tests/audio/filter-level-match.test.ts`; the golden hashes stay green.
- Cost, measured: in the worklet alone SEM is about 0.4x GROWL per voice with a
  held cutoff and 1.17x with a modulated one (`tan` per sample); through the whole
  graph at 8 voices, `bench:perf` reads 26.5-26.6 % mean audio load against
  GROWL's 28.2-29.1 %.
- By ear: a held saw, MODE swept by the LFO; RESO at the top on a bass line;
  switching GROWL → SEM on a held note.
