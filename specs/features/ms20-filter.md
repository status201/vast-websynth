# MS-20 filter

```yaml
id: ms20-filter
status: implemented
version: 1
owner: core
related:
  - filter-models
  - svf-filter
  - ladder-filter
  - runtime-performance
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # ms20Solve, ms20Block
  - src/ui/filter-model-faces.ts          # MS-20's face
  - src/state/factory-presets.ts          # rasp, the preset that shows it off
```

Filter model `3`, **MS-20**, in the 2-POLE category: a 12 dB/oct Sallen-Key
low-pass in the manner of the Korg MS-20, whose resonance runs through a
clipping feedback path, followed by a serial high-pass. The selector, faces,
switching and level matching are [filter-models.md](filter-models.md); this spec
owns MS-20's DSP.

## Background / Why

SEM's 2-pole resonance is round and polite. The MS-20's is the opposite: the
feedback clips, so as RESO rises the peak gets harsh and screaming and finally
oscillates with a rasp, while the passband underneath stays a 2-pole. Its
other half is the high-pass in front of the low-pass, which, raised towards the
low-pass, turns the pair into a band-pass, the classic thin, nasal MS-20 lead.

## Requirements

- **REQ-ms20-is-a-korg35-zdf** — The low-pass is the Korg35 Sallen-Key topology,
  solved zero-delay-feedback: two TPT one-pole low-passes in series with a TPT
  one-pole high-pass in the feedback path, its loop gain `K`, after Will
  Pirkle's *Virtual Analog Korg35 Lowpass Filter* (AN-5), the structure
  Zavalishin analyses in *The Art of VA Filter Design*. All three one-poles
  share `G = g/(1+g)`, `g = tan(π·f/sr)` from `svfG` (cutoff clamped below
  0.45·sr). The loop is pre-solved once per coefficient set,
  `α₀ = 1/(1 − K·G + K·G²)`, so no sample waits a sample for its own feedback.
  The output is the second low-pass, which is the textbook `y/K`.
- **REQ-ms20-feedback-clips** — The feedback sum passes through a hard-kneed
  clip, `MS20_FB_RAIL · satKnee(fb / MS20_FB_RAIL)` with `satKnee(x) =
  x/⁴√(1+x⁴)` and the rail at 0.8, before it re-enters the loop. This is the
  diode-clipped feedback that makes the MS-20's resonance harsh. The solve is
  linear and the clip sits outside it, the cheap nonlinear-ZDF approach: no
  iteration per sample. At low resonance the feedback is small and the clip does
  nothing, so the passband stays clean. The knee is not `sat()`: `sat()` bends
  from the first millivolt, so a loop a few percent over unity settles at a
  whisper (measured 0.03 RMS against 0.38 with the knee).
- **REQ-ms20-reso-reaches-self-oscillation** — RESO maps linearly to
  `K = MS20_K_MAX · res/4.2` with `MS20_K_MAX = 2.2`. The linear loop
  oscillates at `K = 2`, so the top tenth of the knob self-oscillates, and the
  clip holds that oscillation at a fixed, bounded level about that of a played
  note instead of letting it grow.
- **REQ-ms20-shape-is-a-serial-highpass** — SHAPE, labelled **HPF**, sets a
  serial 12 dB high-pass (two TPT one-pole high-passes) after the low-pass. Its
  cutoff note is `MS20_HP_FLOOR + shape·(cutoff − MS20_HP_FLOOR)`, a lerp in
  semitones from about 10 Hz (`MS20_HP_FLOOR`, note 3.5) at 0 up to the low-pass
  cutoff at 1, where the pair is a band-pass. So it tracks the cutoff and the
  envelope. At 0 it sits far below anything audible. The readout is `OFF` at 0,
  `BP` at 1 and a percentage between.
- **REQ-ms20-drive-is-input-drive** — DRIVE scales the input into the same
  hard-kneed clip at a rail of 1 (`MS20_IN_RAIL`), which is transparent at
  instrument levels (−0.25 dB on a quiet sine) and clips hard past it. So DRIVE
  adds grit and its level rises and then levels off, rather than acting as a
  plain gain.
- **REQ-ms20-is-bounded** — Output is finite and bounded at any setting. The
  structural bound: the clipped feedback is under 0.8 in magnitude, the input
  under 1, `α₀ ≤ 1/(1 − 2.2/4) < 2.3`, and the one-poles are stable, so no state
  can exceed a fixed ceiling. States below 1e-20 flush to 0 at block end.
- **REQ-ms20-coefficients-hoist-per-block** — The loop's coefficients and the
  high-pass's are solved once per block when cutoff, resonance and SHAPE are
  block-constant (cached across blocks), and per sample through the same
  `ms20Solve` otherwise.
- **REQ-ms20-trim** — `TRIM_MS20` (0.852) puts MS-20 on GROWL's level at the
  calibration point (filter-models.md REQ-new-models-match-growl); at the
  default resonance it reads about 1.2 dB hotter.

## Technical design

### The tick

```js
// coefficients: c = ms20Solve(note, res, shape) -> G, K, alpha0, beta2, betaH, Gh
x   = MS20_IN_RAIL * satKnee(in * drive / MS20_IN_RAIL)     // REQ-ms20-drive-is-input-drive
v1  = (x - s1) * G;  lp1 = v1 + s1;  s1 = lp1 + v1          // LPF1
fb  = beta2 * s2 + betaH * s3                                // the loop's feedback sum
u   = alpha0 * (lp1 + MS20_FB_RAIL * satKnee(fb / MS20_FB_RAIL))   // REQ-ms20-feedback-clips
v2  = (u - s2) * G;  lp2 = v2 + s2;  s2 = lp2 + v2           // LPF2
v3  = (K*lp2 - s3) * G;  lp3 = v3 + s3;  s3 = lp3 + v3       // HPF1: only its state feeds back
// then two one-pole high-passes at Gh on lp2 -> out (HP = in - LP)
// beta2 = (K - K*G)/(1+g), betaH = -1/(1+g)
```

### Knob face (MS-20)

```yaml
ms-20: { SHAPE: { label: HPF, format: OFF · <n>% · BP } }
```

### State

Slots `10..14` of the channel state: the three loop one-poles and the two
high-pass one-poles (filter-models.md "Per-model state").

## Scenarios (BDD)

```gherkin
Scenario: MS-20 is bounded at any setting (REQ-ms20-is-bounded, stability)
  Given full-scale noise, maximum drive and maximum resonance
  When many blocks are processed at several HPF values and the cutoff at both clamps
  Then every sample is finite and below a sane ceiling
# pinned by: tests/audio/ms20-filter-worklet.test.ts

Scenario: The top of RESO self-oscillates at a held level (REQ-ms20-reso-reaches-self-oscillation)
  Given an impulse at maximum resonance and then silence
  Then the filter is still ringing long after an impulse at resonance 0 has died
  And the ring's level does not keep growing
# pinned by: tests/audio/ms20-filter-worklet.test.ts

Scenario: The feedback clip leaves a low-resonance passband clean (REQ-ms20-feedback-clips)
  Given a sine well below cutoff at resonance 0
  Then its gain through MS-20 at a 0.05 and at a 0.2 peak differs by under 0.5 dB
# pinned by: tests/audio/ms20-filter-worklet.test.ts

Scenario: HPF turns the low-pass into a band-pass (REQ-ms20-shape-is-a-serial-highpass)
  Given a cutoff in the middle of the band
  Then at HPF 0 a tone two octaves below the cutoff passes and one two octaves above is attenuated
  And at HPF 1 the tone two octaves below is attenuated too
# pinned by: tests/audio/ms20-filter-worklet.test.ts

Scenario: A block-constant hoist matches a full constant array (REQ-ms20-coefficients-hoist-per-block)
  Given the same input, cutoff, resonance and HPF
  When one processor receives length-1 arrays and another full 128-length constant arrays
  Then their outputs are identical
# pinned by: tests/audio/ms20-filter-worklet.test.ts

Scenario: A switch into and out of MS-20 does not click (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)
  Given a sine held through the filter
  When the model flips GROWL -> MS-20 -> SEM -> MS-20 -> SCREAM on block edges
  Then the output's second difference across each switch stays under 1.5x the settled signal's
# pinned by: tests/audio/ms20-filter-worklet.test.ts
```

## Tests & verification

- `tests/audio/ms20-filter-worklet.test.ts`; the level pin in
  `tests/audio/filter-level-match.test.ts`; the golden hashes stay green.
- Cost, measured in the worklet alone against GROWL: 0.8x per voice with a held
  cutoff, 1.28x with a modulated one at HPF 0 (the floor's coefficient is
  cached), 2.0x with a modulated cutoff and the HPF up (a second `tan` a
  sample). Through the whole graph at 8 voices `bench:perf` reads 22.0-22.5 %
  mean audio load against GROWL's 22.5-22.7 %.
- By ear: **rasp** at the top of RESO; HPF swept against a held note; DRIVE
  pushed with RESO high, where the clip should rasp, not crackle.
