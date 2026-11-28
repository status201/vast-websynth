# Comb filter

```yaml
id: comb-filter
status: implemented
version: 1
owner: core
related:
  - filter-models
  - key-tracking
  - runtime-performance
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # combFb, combTarget, combBlock
  - src/ui/filter-model-faces.ts          # COMB's face
  - src/state/factory-presets.ts          # the preset that shows it off
```

Filter model `6`, **COMB**, in the SPECIAL category: a feedback comb filter, a
delay line fed back into itself, which rings at a pitch, so a noise burst or
a bright pluck turns into a string, a pipe or a metallic resonance. The
selector, faces, switching and level matching are
[filter-models.md](filter-models.md); this spec owns COMB's DSP.

## Background / Why

A feedback comb adds a delayed copy of its own output back to its input, which
reinforces every harmonic of `sr/D`: a resonator tuned to a pitch rather than a
slope. With the feedback high and a low-pass in the loop it is the
Karplus-Strong string; with the pitch following the keyboard it is a tuned
resonator a whole patch can play through. That makes it a different kind of
filter from every other model here.

## Requirements

- **REQ-comb-is-a-feedback-comb** — `y = x + fb·loop(read(D))`; the output is `y`,
  written into the delay line. The delay `D = sr/f`, where `f` is the CUTOFF note's
  frequency, so CUTOFF is the comb's **PITCH** and its readout is a note name.
  ENV and KEYTRK add to it in semitones like every cutoff (ADR-005). With KEYTRK
  at 100 % and CUTOFF at C4 (the key-tracking centre, note 60) the comb rings at
  the played note.
- **REQ-comb-reads-between-samples** — The delay is fractional: a 4-point cubic
  Hermite read at `w − D`, so any pitch is in tune, not just those whose period
  is a whole number of samples. `D` is clamped to `[3, line − 4]`.
- **REQ-comb-pitch-glides** — `D` follows its target through a one-pole
  smoother with a `COMB_GLIDE_S` (5 ms) time constant, so a pitch change or an
  envelope sweep glides rather than zippering. A comb starting from rest takes
  its target at once.
- **REQ-comb-delay-covers-every-note** — The delay line is a power of two at
  least `sr/8.18 + 8` samples, covering cutoff note 0 (8.18 Hz), the lowest the
  worklet's `cutoffNote` reaches. It is allocated with the processor for the
  first channel, never in a hot loop (runtime-performance.md
  REQ-no-allocation-in-a-hot-loop), and cleared whenever COMB starts from rest
  (a switch into it, or the idle gate after it ran).
- **REQ-comb-reso-is-feedback** — RESO, labelled **FDBK**, sets
  `fb = COMB_FB_MAX·√(res/4.2)`, `COMB_FB_MAX = 0.98`: no comb at 0, a long ring
  at the top. The square root puts audible ringing early on the knob. The readout
  is `fb` as a percentage.
- **REQ-comb-shape-damps** — SHAPE, labelled **DAMP**, sets a one-pole low-pass
  in the loop, `lp += a·(tap − lp)`, `a = 1 − COMB_DAMP_MAX·shape`: bright and
  metallic at 0, dark and string-like at 1, the high harmonics dying faster than
  the low. The feedback polarity is positive throughout, so no point on the
  knob flips the pitch by an octave.
- **REQ-comb-rings-in-tune** — The damping one-pole delays the low frequencies
  by `(1 − a)/a` samples. That is taken off `D`, so a damped comb rings at the
  same pitch as a bright one.
- **REQ-comb-drive-saturates-the-loop** — DRIVE saturates the loop signal:
  `back = COMB_RAIL·satKnee(lp·drive/COMB_RAIL)/drive`. The small-signal loop gain
  stays `fb`, whatever DRIVE is; DRIVE only sets how early a loud ring clips,
  adding grit to the resonance, not to the dry signal.
- **REQ-comb-is-bounded** — The comb never runs away: `|fb| < 1`, and the loop
  signal is clipped to `±COMB_RAIL/drive`, so `|y| ≤ |x| + fb·COMB_RAIL/drive` at
  any setting. Values under 1e-20 are written to the line as 0, and the damping
  state flushes too, so a silent tail settles to exactly 0.
- **REQ-comb-trim** — `TRIM_COMB` (0.91) puts COMB on GROWL's level at the
  calibration point (filter-models.md REQ-new-models-match-growl), where FDBK is
  0 and COMB passes its input.

## Technical design

### The tick

```js
dS  += (dTarget - dS) * glide                     // REQ-comb-pitch-glides
tap  = hermite(buf, w - dS)                       // REQ-comb-reads-between-samples
lp  += a * (tap - lp)                             // REQ-comb-shape-damps
back = RAIL * satKnee(lp * drive / RAIL) / drive  // REQ-comb-drive-saturates-the-loop
y    = x + fb * back;  buf[w++] = y;  out = y * TRIM_COMB
```

### Knob face (COMB)

```yaml
comb: { CUTOFF: { label: PITCH, format: note name }, RESO: { label: FDBK, format: "fb %" }, SHAPE: { label: DAMP, format: "%" } }
```

### State

Slots `27..29` of the channel state (write index, smoothed delay, damping state),
plus the delay line beside the state array.

## Scenarios (BDD)

```gherkin
Scenario: COMB is bounded at any setting (REQ-comb-is-bounded, stability)
  Given full-scale noise, maximum drive and maximum feedback
  When many blocks are processed at several DAMP values and the pitch at both clamps
  Then every sample is finite and below a sane ceiling
# pinned by: tests/audio/comb-filter-worklet.test.ts

Scenario: The comb rings at its pitch, damped or not (REQ-comb-reads-between-samples, REQ-comb-rings-in-tune)
  Given an impulse into the comb at a pitch whose period is not a whole number of samples
  When DAMP is 0 and when it is 0.8
  Then the ring's fundamental is within 10 cents of the pitch both times
# pinned by: tests/audio/comb-filter-worklet.test.ts

Scenario: FDBK sets how long it rings, and a silent tail reaches zero (REQ-comb-reso-is-feedback, REQ-comb-is-bounded)
  Given an impulse
  Then at FDBK 0 the output is the impulse alone
  And at the top of FDBK it still rings a second later
  And with feedback at the default it settles to exactly 0
# pinned by: tests/audio/comb-filter-worklet.test.ts

Scenario: A pitch change glides (REQ-comb-pitch-glides)
  Given a comb ringing at one pitch
  When the pitch jumps an octave on a block edge
  Then the output has no step larger than its steady ring's
# pinned by: tests/audio/comb-filter-worklet.test.ts

Scenario: A switch into and out of COMB does not click (filter-models.md REQ-a-switch-into-a-model-starts-it-clean)
  Given a sine held through the filter
  When the model flips GROWL -> COMB -> FORMANT -> COMB -> SEM on block edges
  Then the output's second difference across each switch stays under 1.5x the settled signal's
# pinned by: tests/audio/comb-filter-worklet.test.ts
```

## Tests & verification

- `tests/audio/comb-filter-worklet.test.ts` (it also pins the UI's FDBK readout
  to the worklet's curve); the level pin in
  `tests/audio/filter-level-match.test.ts`; the golden hashes stay green.
- Cost, measured in the worklet alone against GROWL: 0.81x per voice held,
  1.10x with a modulated cutoff. Through the whole graph at 8 voices `bench:perf`
  reads 34.8-35.3 % mean audio load against GROWL's 36.5-36.7 % in the same
  session. Memory: one delay line per voice, 32 KB at 48 kHz (64 KB at 96 kHz),
  allocated with the processor.
- By ear: the preset played up and down the keyboard (it must stay in tune);
  DAMP swept on a held note; FDBK at the top on a noise burst.
