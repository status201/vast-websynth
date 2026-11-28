# Diode filter

```yaml
id: diode-filter
status: implemented
version: 1
owner: core
related:
  - filter-models
  - ms20-filter
  - ladder-filter
  - runtime-performance
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # diodeSolve, diodeBlock
  - src/ui/filter-model-faces.ts          # DIODE's face
  - src/state/factory-presets.ts          # the preset that shows it off
```

Filter model `4`, **DIODE**, in the LADDER category: a 4-pole diode ladder in the
manner of the Roland TB-303 and EMS, whose stages load one another. The selector,
faces, switching and level matching are [filter-models.md](filter-models.md); this
spec owns DIODE's DSP.

## Background / Why

GROWL's transistor ladder buffers each stage, so its four poles are four equal,
independent one-poles. A diode ladder's capacitors are coupled through the
diode pairs: each stage is pulled by the next as well as driven by the last. That
coupling is the 303's sound. The response is rounder and darker at low
resonance, the resonance needs far more feedback to build, and so it
eats the bass as it rises, which is the squelch an acid line is made of.

## Requirements

- **REQ-diode-is-a-coupled-ladder** — The linear model is the RC-coupled ladder
  of the diode ladder analyses (Zavalishin, *The Art of VA Filter Design*; Will
  Pirkle, *Virtual Analog Diode Ladder Filter*, AN-6): `ẏ = ωc·(M·y + m·u)`. `M`
  is the tridiagonal coupling (each node pulled by its neighbours, the last only
  by the one before it), with the first row at half rate, and `m` feeds `u` into
  the first stage. That stage scaling is Pirkle's: its loop goes critical at
  `DIODE_K_CRIT ≈ 16.57`, against the transistor ladder's 4. The output is the
  fourth stage.
- **REQ-diode-is-solved-zdf** — It is integrated trapezoidally (TPT) with zero
  delay feedback. The open-loop ladder is tridiagonal, so each sample is two
  4-element Thomas solves, `z = T⁻¹·s` and `w = T⁻¹·m·g` with `T = I − g·M`.
  The feedback is a scalar ZDF solve, `u = (x − k·z₄)/(1 + k·w₄)`. Then
  `y = z + w·u` and `s ← 2y − s`. No matrix inverse, and no sample waits for its
  own feedback.
- **REQ-diode-resonance-sits-on-the-cutoff** — The ladder's resonant peak (where
  the open loop's phase is −180°, at `DIODE_W180 ≈ 0.957·ωc`) is placed on the
  CUTOFF note, prewarped there: `g = tan(π·f/sr)/DIODE_W180`, `f/sr` clamped to
  0.45. So CUTOFF says where the squelch is. Below the peak the open ladder rolls
  off early (−3 dB at about 0.12× the cutoff), which is the diode ladder's
  darker low-resonance sound.
- **REQ-diode-reso-curve** — RESO maps to `k = DIODE_K_MAX·r^0.6`,
  `r = res/4.2`, `DIODE_K_MAX = 1.04·DIODE_K_CRIT`. A diode ladder's peak only
  rises above its passband in the top half of `k`, so the curve spends the knob
  there; only its last 5 % (RESO ≥ 4.0) self-oscillates. A steeper curve
  (`2r − r²`) was measured to self-oscillate from 3.6.
- **REQ-diode-loses-bass-with-resonance** — The ladder's DC gain is `1/(1+k)`,
  so the bass falls as resonance rises. That is the model's character and is
  kept. A make-up gain `1 + DIODE_MAKEUP·k` (0.25) lifts the whole output just
  enough that a high-resonance patch does not vanish, without restoring the
  body. Measured on a sub-cutoff sine: about −8 dB by RESO 1, flattening near
  −9.5 dB below self-oscillation, against GROWL's −6.6 dB at RESO 2. The saw's
  overall level stays within 2 dB across the knob. That is GROWL's `RES_MAKEUP`
  stance, set by measurement and settled by ear.
- **REQ-diode-input-clips** — The loop input `u` passes through the hard-kneed
  clip MS-20 uses (`satKnee`, rail `DIODE_RAIL` = 1), outside the linear solve.
  DRIVE scales the input into it, so drive and resonance share the one
  nonlinearity, as on the hardware. The clip holds self-oscillation at a fixed
  level.
- **REQ-diode-shape-is-unused** — SHAPE does nothing under DIODE (a fixed
  low-pass), and DIODE's face marks the knob unused.
- **REQ-diode-is-bounded** — Output is finite and bounded at any setting: `u` is
  clipped to ±1, the open-loop ladder is passive (stable for any `g > 0`), so no
  state exceeds a fixed ceiling. States below 1e-20 flush to 0 at block end.
- **REQ-diode-coefficients-hoist-per-block** — The Thomas factors and `w` depend on
  the cutoff only, and `k` on the resonance only. Each is solved once per block
  while its input is block-constant (cached across blocks), and per sample
  otherwise.
- **REQ-diode-trim** — `TRIM_DIODE` (1.417) puts DIODE on GROWL's level at the calibration
  point (filter-models.md REQ-new-models-match-growl). Its darker low-resonance
  response is what the trim makes up; at the default resonance it reads about
  1.8 dB under GROWL, the bass loss starting.

## Technical design

### The tick

```js
// per cutoff: g; the Thomas factors of T = I - g*M; w = T^-1 (g*m)
// per resonance: k
z  = thomas(s)                              // open-loop response to the states
u  = satKnee((x*drive - k*z[3]) / (1 + k*w[3]))   // ZDF feedback + clip
y  = z + w*u;  s = 2*y - s
out = y[3] * (1 + DIODE_MAKEUP*k) * TRIM_DIODE
```

### Knob face (DIODE)

```yaml
diode: { SHAPE: unused }
```

### State

Slots `15..18` of the channel state: the four integrator states.

## Scenarios (BDD)

```gherkin
Scenario: DIODE is bounded at any setting (REQ-diode-is-bounded, stability)
  Given full-scale noise, maximum drive and maximum resonance
  When many blocks are processed with the cutoff at both clamps
  Then every sample is finite and below a sane ceiling
# pinned by: tests/audio/diode-filter-worklet.test.ts

Scenario: The top of RESO self-oscillates at the cutoff note (REQ-diode-resonance-sits-on-the-cutoff)
  Given an impulse at maximum resonance and then silence
  Then the filter still rings long after, at a held level
  And its pitch is within a semitone of the cutoff note
# pinned by: tests/audio/diode-filter-worklet.test.ts

Scenario: Resonance eats the bass (REQ-diode-loses-bass-with-resonance)
  Given a sine well below the cutoff
  When resonance sweeps 0 -> 2
  Then its level falls by more than GROWL's does over the same sweep, and by more than 6 dB
# pinned by: tests/audio/diode-filter-worklet.test.ts

Scenario: SHAPE is inert (REQ-diode-shape-is-unused)
  Given the same input and settings
  When SHAPE is swept 0 -> 1
  Then the output is unchanged sample for sample
# pinned by: tests/audio/diode-filter-worklet.test.ts

Scenario: A block-constant hoist matches a full constant array (REQ-diode-coefficients-hoist-per-block)
  Given the same input, cutoff and resonance
  When one processor receives length-1 arrays and another full 128-length constant arrays
  Then their outputs are identical
# pinned by: tests/audio/diode-filter-worklet.test.ts

Scenario: A switch into and out of DIODE does not click (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)
  Given a sine held through the filter
  When the model flips GROWL -> DIODE -> SCREAM -> DIODE -> MS-20 on block edges
  Then the output's second difference across each switch stays under 1.5x the settled signal's
# pinned by: tests/audio/diode-filter-worklet.test.ts
```

## Tests & verification

- `tests/audio/diode-filter-worklet.test.ts`; the level pin in
  `tests/audio/filter-level-match.test.ts`; the golden hashes stay green.
- Cost, measured in the worklet alone against GROWL: 0.93x per voice with a
  held cutoff, 1.42x with a modulated one (a `tan` and the Thomas factors a
  sample). Through the whole graph at 8 voices `bench:perf` reads 25.9-26.7 %
  mean audio load against GROWL's 27.8-28.4 %.
- By ear: an acid line with RESO high and a snappy filter envelope; RESO swept on
  a held bass note (the bass should thin, not vanish); GROWL ↔ DIODE on the same
  patch.
