# Filter models

```yaml
id: filter-models
status: implemented
version: 6
owner: core
related:
  - ladder-filter
  - key-tracking
  - lfo
  - envelopes
  - presets
  - runtime-performance
  - dropdown
  - panel-tabs
  - ../decisions/adr-005-cutoff-as-midi-note
  - ../decisions/adr-006-no-op-param-defaults
  - ../decisions/adr-010-musical-stable-cheap-dsp
  - ../decisions/adr-016-one-filter-worklet-model-per-block
  - ../decisions/adr-030-filter-models-own-their-state
source:
  - public/worklets/ladder-filter.js      # every model (branch per block)
  - src/audio/ladder-filter/node.ts        # model + shape AudioParams
  - src/audio/voice.ts                     # per-voice setters
  - src/audio/lfo.ts                       # shape destination
  - src/audio/engine-params.ts             # bindVoiceParams: the subscribeParams fan-out
  - src/state/params.ts                    # filter.model / filter.shape
  - src/state/preset.ts                    # factory presets carry both keys
  - src/ui/panels/synth-panels.ts          # FILTER panel
  - src/ui/filter-model-faces.ts           # categories + per-model knob faces (UI-only)
  - src/ui/components/filter-model-controls.ts  # category title, model switch, faces wiring
  - src/ui/components/family-picker.ts          # the title dropdown + segmented switch, shared with the OSC panels
  - scripts/filter-calibrate.ts            # the level-calibration harness
```

The synth's filter is **selectable** among several **models**, grouped for the
player into **categories** (LADDER, 2-POLE, SPECIAL). The first two are ladders:
`GROWL` (index 0, the 4-pole transistor ladder of
[ladder-filter.md](ladder-filter.md)) and `SCREAM` (index 1, a bass-preserving
4-pole multimode). The names describe what each model's resonance does rather
than the circuit — GROWL's saturated stages growl, SCREAM's clean stages let the
resonance scream over a full low end — and they stay clear of the header's MONO /
POLY voicing switch. This spec owns the *selector* — the model table, the
categories, the per-model knob faces, switching and level matching — plus the
SCREAM DSP and the `SHAPE` pole-mix morph. Each later model's DSP has its own
spec, listed in the model table. Key tracking, which serves every model, is
[key-tracking.md](key-tracking.md).

## Background / Why

GROWL is the synth's character, but its topology forces two limits. It
**loses low end as resonance rises** — the feedback is subtracted from the input
(`v = x - res*fb`), so its DC gain is `1/(1+res)`, and `RES_MAKEUP` lifts the
whole response rather than restoring the body. And it is **low-pass only**: no
high-pass or band-pass exists anywhere in the voice path, so thin plucks, hollow
formant pads and notch-ish sweeps are unreachable.

SCREAM answers both from the *same* four-stage cascade, with three deliberate
divergences: the resonance compensation moves to the **loop input**, so the body
holds up instead of sagging as resonance rises (the Curtis/Prophet-600
behaviour); saturation moves out of the four stages into the **feedback path**
only (glassy passband, a resonance that screams instead of growling — and two
saturator calls per sample instead of five); and the four stage outputs are
**mixed** to yield LP24 / LP12 / BP12 / HP24 for about five multiply-adds.

Per [ADR-006](../decisions/adr-006-no-op-param-defaults.md) the default is index
`0 = GROWL`, so every existing preset, demo and share link is unchanged.

## Requirements

- **REQ-filter-model-is-a-discrete-param** — `filter.model` is a discrete param,
  `labels: FILTER_MODEL_LABELS`, range `[0, FILTER_MODEL_LABELS.length - 1]`,
  **default `0`**. The list is **append-only** and its indices are permanent (the
  model table below) — an index here is a stored value in every preset, song and
  share link. A label names what the model does, never the hardware it is after
  ([control-labels](control-labels.md) REQ-a-label-describes-never-brands), and can be renamed: only the index is stored. It grows only as a model ships, so the registered range is always
  exactly the implemented models and nothing selectable stands in for another. A
  label is display text only (the switch, the param catalogue, the authoring
  guides): no file stores it, so relabelling a model moves no stored value.
  Changing it updates **every voice in the pool** live (`all(...)`). The pool is
  `VOICE_COUNT` (8) on the medium/strong tiers and 5 on `weak` — see
  [performance-mode](performance-mode.md). `filter.model` is **not** a
  modulation destination (`MOD_DEST_LABELS`): a model is a patch choice, and a
  per-block branch has no meaning between two indices. A hand-written file
  holding an index beyond the registered range is out of range — the validator
  says so and the bus clamps it to the last model — so the same invalid file can
  load as a different model once the table grows; a valid file never moves.
- **REQ-the-first-two-models-are-frozen** — GROWL and SCREAM are **frozen**:
  whatever the worklet grows, models 0 and 1 render the same Float32 samples, bit
  for bit, as the two-model worklet did — for any input, any setting, any
  modulation, any switch between them and any idle-gate cycle. Pinned by golden
  hashes taken before the third model, which are never refreshed to make a change
  pass (`runtime-performance.md` REQ-a-worklet-optimisation-is-bit-exact applied
  to the whole of both models). A later model never retunes them, including
  their level trims (REQ-new-models-match-growl).
- **REQ-an-unknown-model-index-runs-growl** — The worklet's `model` param spans
  the table (`0..7`), and the processor runs GROWL for any value it has no loop
  for (fractional values round). Defensive only: the AudioParam clamps to the
  table and the registry offers nothing past it
  (REQ-filter-model-is-a-discrete-param).
- **REQ-categories-are-a-ui-table** — Categories are **UI-only**: no file stores
  one, and `filter.model` alone decides the sound. One table
  (`FILTER_CATEGORIES`) gives the category order and each category's ordered
  models, and the category of a model is looked up from it, so a preset or song
  load moves the category display with no extra state. Every registered model sits
  in exactly one category; a category none of whose models is registered yet is
  not offered.
- **REQ-the-filter-title-is-the-category-dropdown** — The FILTER panel's title is
  the category dropdown: a `FILTER` legend with its caret over the current
  category (`Dropdown`'s legend form, dropdown.md
  REQ-a-toggle-can-carry-a-legend), the Delay panel's look. The category itself
  reads in the type of its sibling panel titles — their size, weight, tracking
  and colour — not the effect headers' (panel-tabs.md
  REQ-a-header-fits-a-two-line-title); the legend over it keeps the Delay's
  small serif. Picking a category
  selects the **model last used in it** this session, or its first model; the
  memory is session UI state, never saved. Picking the current category changes
  nothing.
- **REQ-the-model-switch-shows-the-category** — The model switch in the panel's
  top zone shows only the current category's models, as segments; a category of
  one model shows that model's name as a static label in the same slot (the lone
  segment, without the switch's well), so the zone never empties. Each segment keeps its model-index testid
  (`seg-filter.model-<index>`), so a test names a model, not a position.
- **REQ-each-model-has-a-knob-face** — The six FILTER knobs (CUTOFF, RESO, SHAPE,
  DRIVE, ENV, KEYTRK) and their param ids serve every model. Each model has a
  **face**: per knob, an optional label, an optional readout format, and whether
  the model uses it. A knob the model does not use is **dimmed, never hidden**, so
  the layout never moves (ADR-014). A face is an overlay on the FILTER panel's
  knobs only; the registry's formats, which every other readout uses, are
  unchanged (`fmtFilterShape` names SCREAM's anchors wherever else SHAPE is
  shown). ENV and the filter envelope's velocity amount always add semitones to
  the cutoff note (ADR-005), whatever a face calls CUTOFF.
- **REQ-models-own-their-state** — A model owns its **own slots** of the
  per-channel state, disjoint from every other model's, except that GROWL and
  SCREAM share their four pole states (REQ-switching-model-mid-note-is-safe).
  So a model that is not running is never touched: its slots hold whatever it
  last left, and only the idle gate and a switch *into* it clear them
  (REQ-a-switch-into-a-model-starts-it-clean). The idle gate clears only the
  models that ran since the last clear, so a large state (a delay line) costs
  nothing to a voice that never selected its model.
- **REQ-a-switch-into-a-model-starts-it-clean** — Every switch is the
  REQ-a-model-switch-crossfades fade. Between GROWL and SCREAM it is exactly as
  that REQ says (a copy of the shared state, then the fade). Between any other
  pair the incoming model's own slots are **zeroed** at the switch and it starts
  from rest, while the outgoing model goes on running on its own live slots for
  the fade — no copy is needed, because nothing else writes them. That fade is
  `MODEL_XF_FRESH_S` (10 ms) and a **smoothstep**, not a line: a linear fade's
  corner at its first sample multiplies (incoming − outgoing), which from rest
  is the whole outgoing signal, a click. The incoming model is also *fed* its
  input on the same S-curve, so its filters rise from rest without a step to
  ring on. Measured as the peak second difference across the switch against the
  settled signal: about 3× with a line; with both S-curves, under 1.3× for every
  ordered pair of the shipped models at the default resonance and at resonance 2
  (up to 2.2× without the input ramp), where the linear GROWL ↔ SCREAM fade reads
  7–12× at resonance 2 (it is frozen, REQ-the-first-two-models-are-frozen).
  A switch that arrives while such a fade is running waits for it to finish
  (at most 10 ms): cutting it would drop the outgoing model and jump the
  half-faded one, and switching straight back would clear the slots of a model
  still sounding. Only a switch between GROWL and SCREAM during their own fade
  restarts it, as it always has.
- **REQ-new-models-match-growl** — Each model after SCREAM carries one output trim,
  set with the calibration harness (`npm run calibrate:filters`) so that on a
  band-limited 110 Hz saw at a 0.6 peak (the default patch's level at the filter),
  resonance 0, drive 1.2, cutoff 80 and SHAPE 0, its RMS is **within 1 dB of
  GROWL's** at the same settings. A model whose CUTOFF is not a cutoff is
  matched where that knob is neutral instead (FORMANT's SHIFT is 0 at cutoff 90),
  since that is where a patch switched to it lands (`calPointFor`). GROWL is the reference because the default is GROWL. SCREAM is
  outside the rule: it is matched on the passband at resonance 0.5 instead
  (REQ-scream-trim-matches-the-levels), so at the calibration point it reads about
  1.4 dB under GROWL (+1.1 dB at resonance 0.5), and it is frozen
  (REQ-the-first-two-models-are-frozen). The match holds at that point
  only. Resonance, drive and SHAPE move every model's level differently, which is
  part of what makes them different. The harness also prints cutoff 90 and
  resonance 0.5, so the spread around the point is on record.
- **REQ-both-models-live-in-one-worklet** — Every model lives in **one worklet**
  (`public/worklets/ladder-filter.js`), selected by a **k-rate `model`
  AudioParam**, not by swapping nodes
  ([ADR-016](../decisions/adr-016-one-filter-worklet-model-per-block.md), extended
  to N models by [ADR-030](../decisions/adr-030-filter-models-own-their-state.md)).
  The model branch sits **outside** the sample loop — one loop per model,
  dispatched once per render quantum by `runModel` — so GROWL's per-sample path
  is untouched and its output stays **bit-identical** to the frozen reference
  (`runtime-performance.md` REQ-a-worklet-optimisation-is-bit-exact).
- **REQ-scream-preserves-the-low-end** — **SCREAM preserves the low end.** The
  resonance compensation is a *pre*-gain on the loop input, `v = x * (1 +
  res*BASS_COMP) - res*fb`, which cancels the `1/(1+res)` that the feedback
  subtraction would otherwise cost the low end. `RES_MAKEUP` is not applied in
  this path. Measured on a sub-cutoff sine as resonance sweeps `0 → 4.2`, GROWL
  **loses ~7 dB** of low end while SCREAM **gains ~3 dB**. Flat was the design
  target; the residual rise is the saturating feedback under-subtracting at high
  resonance, and it is kept — "crank the resonance and the bottom thickens" is
  the musical inverse of GROWL's flaw, which is the whole point of the
  model.
- **REQ-scream-saturates-only-at-two-points** — SCREAM saturates **only** at the
  input (the `drive` stage) and on the feedback tap; the four one-pole stages
  are **linear**. This is the character divergence — a clean, glassy passband
  under drive — and it is *cheaper* than GROWL (2 saturator calls per
  sample vs 5). The input rail is **wider** than GROWL's: `satWide(x) =
  H·sat(x/H)`, `H = SCREAM_HEADROOM = 3`. The reason is structural, not cosmetic —
  see the note under the recurrence.
- **REQ-scream-output-is-finite-and-bounded** — SCREAM output is **finite and
  bounded** for any input at any setting
  ([ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md) #2,
  non-negotiable). The bound is structural: `|satWide| < 3` and `|fb| < 1` bound
  the loop input at `3(1+res) + res`, and four linear one-poles with
  `g ∈ (0,1)` are strictly stable, so no state can exceed it. Measured worst
  case — full-scale noise × `drive 8` × `resonance 4.2` × HP24 — peaks near 13,
  inside the ceiling GROWL's own boundedness test already uses. Stable also
  means cheap at rest: every model flushes a state below 1e-20 (−400 dB) to 0
  at block end (COMB also each sample it writes to its delay line), so a silent
  voice's decaying states never run through the slow subnormal range.
- **REQ-shape-morphs-the-pole-mix** — `filter.shape` (`[0, 1]`, **default `0`**)
  morphs the pole mix across four anchors — **LP24 → LP12 → BP12 → HP24** — as a
  linear crossfade between adjacent anchors. `0` is LP24, so the default is a
  plain 4-pole low-pass and the param is a no-op. The resonance feedback is
  always taken from the **fourth** pole in every mode, so the peak tracks cutoff
  throughout.
- **REQ-shape-is-scream-only** — Among the ladders, `SHAPE` is **SCREAM's**.
  Under GROWL the DSP ignores it and GROWL's face marks the knob unused, so it
  dims (REQ-each-model-has-a-knob-face). GROWL's taps are saturated, so the
  binomial cancellation that makes the high-pass anchors work would leak low
  end.
- **REQ-mix-coefficients-resolve-once-per-block** — The five mix coefficients
  are resolved **once per block** when the `shape` array is all-equal (the
  common case — the LFO is permanently connected, so a full 128-length array
  always arrives), with a **per-sample** fallback when it is genuinely
  modulated. Same scan-with-early-exit shape as
  [ladder-filter.md](ladder-filter.md) REQ-filter-coefficients-hoist-per-block.
- **REQ-switching-model-mid-note-is-safe** — Switching model **mid-note is
  safe**: the four pole states carry over (they mean the same thing in both
  models, so the switch is a character crossfade, not a reset), and GROWL's
  carried saturations are **re-primed** from the current states on the switching
  block so the GROWL path resumes self-consistent. Output stays finite across
  the switch.
- **REQ-a-model-switch-crossfades** — The switch is **click-free**: for
  `MODEL_XF_S` (5 ms) the outgoing model keeps running on a copy of the state
  taken at the switch, and the output is a linear crossfade from it to the
  incoming model. The two models settle at different passband levels and from
  different internal states, so swapping the recurrence on a block edge steps
  the output on a held note, a click at every switch. The incoming model runs on the shared state exactly
  as before, so once the fade is over the output is the un-faded output; only
  the fade window pays for two models. A processor's first block, and the first
  block after a deactivate, have nothing to fade from and run plain.
- **REQ-scream-trim-matches-the-levels** — **Level matching**: `SCREAM_TRIM` is
  tuned so that at the *default* resonance (0.5) the two models put out the same
  **passband** level on a sub-cutoff sine **at one operating point**: drive 1 and
  a 0.5 peak, where they meet within 0.1 dB — so flipping the switch is an A/B of
  character rather than of loudness. The match cannot hold everywhere: GROWL's
  drive multiplies its feedback too (`sat((x - res·fb)·drive)`), so its passband
  gain falls as drive rises, while SCREAM's resonance compensation is independent
  of drive. Measured at resonance 0.5: at the default drive 1.2, SCREAM is +1.5 dB
  on a quiet input (0.05 peak), +0.2 dB at 0.5 and −0.8 dB at full scale; at
  drive 2 the quiet-input gap is +3.3 dB. Deliberate: the trim is not re-centred.
  The default patch reaches the filter at about a 0.6 peak (saws at 0.7 and 0.5
  through the voice's 0.5 mix), where the gap at the default drive is +0.2 dB,
  and a gap that moves with input level has no single trim to follow it. Two
  further honest caveats.
  Away from that resonance they diverge by REQ-scream-preserves-the-low-end's ~10
  dB, which is the feature. And **broadband** SCREAM reads about **2 dB hotter**
  on harmonically rich material (measured on the `basic` patch's two saws),
  because its linear stages pass harmonics GROWL's per-stage saturation
  compresses away — brightness, not gain. Trimming that out would drag the
  passband *below* GROWL and undo REQ-scream-preserves-the-low-end's whole
  point.
- **REQ-shape-is-an-lfo-destination** — `shape` is reachable as an **LFO
  destination** (`'shape'` appended to `LFO_DEST_LABELS`) and, with no extra
  code, as an **XY-pad axis** and a **motion-sequencer lane** — both address
  `ParamBus` ids directly. The LFO's `toShape` hangs off the **smoothed** LFO
  output (like `toAmp`/`toPan`, not the raw path used by `toCutoff`): a square
  LFO stepping filter coefficients would click.
- **REQ-every-preset-carries-model-and-shape** — Every factory preset carries
  `filter.model` and `filter.shape` explicitly. Factory presets set the *full*
  sound ([presets.md](presets.md) REQ-a-factory-preset-sets-the-full-sound), so an omitted key would leak the
  previous patch's model on a preset change.
- **REQ-shared-worklet-contracts-cover-both-models** — The shared worklet
  contracts apply to **every** model unchanged: the `setActive` idle gate
  ([ladder-filter.md](ladder-filter.md) REQ-the-filter-idles-when-gated, clearing
  only the models that ran — REQ-models-own-their-state), the mono node
  (ladder-filter.md REQ-the-filter-worklet-is-mono), the drive ramp
  (ladder-filter.md REQ-drive-moves-without-a-step), and `cutoffNote` in MIDI-note
  units with additive semitone modulation
  ([ADR-005](../decisions/adr-005-cutoff-as-midi-note.md)). Each model hoists its
  own block-constant coefficients the way ladder-filter.md
  REQ-filter-coefficients-hoist-per-block does for GROWL's, through the same
  expression in both paths.

## Technical design

### Contract / public interface

```yaml
LadderFilterNode:  # src/audio/ladder-filter/node.ts — hosts EVERY model
  model:  AudioParam   # k-rate, 0..7, 0 = GROWL; no loop -> GROWL (REQ-an-unknown-model-index-runs-growl)
  shape:  AudioParam   # a-rate, 0..1, pole-mix morph; LFO sums in here (REQ-shape-morphs-the-pole-mix/REQ-shape-is-an-lfo-destination)
  # (+ cutoffNote / resonance / drive / setActive per ladder-filter.md)
Voice setters (per-voice, called by the engine):
  setFilterModel(m) / setFilterShape(s)
LFO:  # src/audio/lfo.ts
  toShape: GainNode    # fed from the SMOOTHED oscillator path (REQ-shape-is-an-lfo-destination)
UI table:  # src/ui/filter-model-faces.ts (REQ-categories-are-a-ui-table, REQ-each-model-has-a-knob-face)
  FILTER_CATEGORIES: readonly { name: string; models: readonly number[] }[]
  categoryOf(model) -> name | undefined
  offeredCategories(registered) -> the categories with a registered model
  FILTER_FACES: Record<model, Partial<Record<knob, { label?, format?, unused? }>>>
FILTER panel wiring:  # src/ui/components/filter-model-controls.ts
  filterCategoryTitle(bus) -> HTMLElement   # testid dropdown-filter.category
  filterModelSwitch(bus) -> HTMLElement     # seg-filter.model + label-filter.model
  applyFilterFaces(bus, knobs)              # face + dimming on every filter.model change
Knob.setFace({ label?, format? })           # src/ui/components/knob.ts; omitted = the knob as built
Segmented.showOnly(indices | null)          # hide the other segments; null = all
createPanel(title: string | HTMLElement, …) # an element title (REQ-the-filter-title-is-the-category-dropdown)
```

### Data shapes (registry)

```yaml
filter.model: { range: 0..len-1, default: 0, step: 1, taper: discrete, labels: FILTER_MODEL_LABELS }
filter.shape: { range: 0..1, default: 0, format: fmtFilterShape }   # names the nearest SCREAM anchor
FILTER_MODEL_LABELS: ['growl', 'scream', 'svf', 'rasp', 'acid', 'formant', 'comb', 'dual']  # APPEND-ONLY, grows as models ship (REQ-filter-model-is-a-discrete-param)
LFO_DEST_LABELS:     [..., 'shape']       # APPEND-ONLY, index 6 (REQ-shape-is-an-lfo-destination)
```

### The model table

Permanent indices (REQ-filter-model-is-a-discrete-param). A row is registered when
its model ships; until then its index is reserved and its category does not show
it.

```yaml
# idx  label     category  DSP spec
0:  { label: growl,   category: LADDER,  spec: ladder-filter }
1:  { label: scream,  category: LADDER,  spec: filter-models }
2:  { label: svf,     category: 2-POLE,  spec: svf-filter }
3:  { label: rasp,   category: 2-POLE,  spec: rasp-filter }
4:  { label: acid,   category: LADDER,  spec: acid-filter }
5:  { label: formant, category: SPECIAL, spec: formant-filter }
6:  { label: comb,    category: SPECIAL, spec: comb-filter }
7:  { label: dual, category: SPECIAL, spec: svf-filter }
FILTER_CATEGORIES: [ LADDER: [0, 1, 4], 2-POLE: [2, 3], SPECIAL: [5, 6, 7] ]
```

### Knob faces

What each knob means per model (REQ-each-model-has-a-knob-face). `—` is unused
(dimmed); a blank cell is the knob as registered.

```yaml
# model    CUTOFF  RESO  SHAPE                    DRIVE  ENV  KEYTRK
growl:   {               SHAPE: —                                  }
scream:  {               SHAPE: LP24 · LP12 · BP12 · HP24          }
svf:     {               SHAPE: MODE  LP · NOTCH · HP              }
rasp:   {               SHAPE: HPF   OFF · n% · BP                }
acid:   {               SHAPE: —                                  }
formant: { CUTOFF: SHIFT ±n st, RESO: Q, SHAPE: VOWEL A · E · I · O · U }
comb:    { CUTOFF: PITCH note, RESO: FDBK fb %, SHAPE: DAMP %              }
dual: {               SHAPE: ROUTE LP-LP · LP-BP · BP+BP · LP+HP      }
```

### Per-model state

Each channel's state is one `Float64Array` of `STATE_SLOTS`, cut into
per-model ranges (REQ-models-own-their-state). GROWL and SCREAM share `0..7`
(`0..3` the pole states, `4..6` GROWL's carried saturations, `7` the half-sample
feedback tap). Later models take the next free range; a model whose state is a
buffer (a delay line) keeps it beside the array, allocated with the processor,
never in `process()`.

### The SCREAM recurrence

Same cascade, same half-sample feedback tap, three divergences (REQ-scream-preserves-the-low-end/REQ-scream-saturates-only-at-two-points/REQ-shape-morphs-the-pole-mix):

```js
const q3 = sat(s3);
const fb = (q3 + q3prev) * 0.5;            // half-sample tap, as GROWL
const x  = satWide(inCh[i] * drive);       // saturator #1 of 2 (REQ-scream-saturates-only-at-two-points)
const v  = x * (1 + res * BASS_COMP) - res * fb;   // bass preservation (REQ-scream-preserves-the-low-end)
s0 += g * (v  - s0);                       // linear stages (REQ-scream-saturates-only-at-two-points)
s1 += g * (s0 - s1);
s2 += g * (s1 - s2);
s3 += g * (s2 - s3);
q3prev = q3;
outCh[i] = (cv*v + c0*s0 + c1*s1 + c2*s2 + c3*s3) * SCREAM_TRIM;   // REQ-shape-morphs-the-pole-mix/REQ-scream-trim-matches-the-levels
```

**Why SCREAM's input rail is wider than GROWL's** (REQ-scream-saturates-only-at-two-points).
GROWL feeds back `sat(s_n)` inside each stage, so at DC its state settles at
`sat⁻¹(v)`: the cascade **undoes** its own input saturation. SCREAM's stages are
linear, so a tight input `sat()` would be ~3.5 dB of level-dependent compression,
the growl SCREAM exists not to have. `H = 3` (slope 1 at the origin, bounded to ±3)
is transparent at instrument levels and leaves `drive` its bite. Do not
"simplify" it back to `sat()`.

Anchor coefficient vectors over `[v, s0, s1, s2, s3]` — binomial, i.e.
`HP_n = (1 - LP)^n` applied to the loop input:

```yaml
# shape  mode   [v, s0, s1, s2, s3]     DC   Nyquist
0.00:  LP24  [ 0,  0,  0,  0,  1]       1     0
0.33:  LP12  [ 0,  0,  1,  0,  0]       1     0
0.67:  BP12  [ 0,  2, -2,  0,  0]       0     0
1.00:  HP24  [ 1, -4,  6, -4,  1]       0     1
```

`t = shape*3`, `seg = floor(t)`, lerp anchor `seg` → `seg+1` by `t - seg`.

**Tuning constants are ear calls, not derivations** — the stance
[ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md) takes on
`RES_MAKEUP`. `BASS_COMP` (1.0), `SCREAM_HEADROOM` (3) and `SCREAM_TRIM` (0.85,
REQ-scream-trim-matches-the-levels) were placed by measurement and settled by listening, so changing them is
a judgement call, not a bug fix.

### Layer touchpoints & ordering

```yaml
1_registry:  src/state/params.ts  -> registerDefaults()   # filter.model, filter.shape
2_engine:    src/audio/engine-params.ts  -> bindVoiceParams() (from Engine.subscribeParams)
   filter.model -> all((v, x) => v.setFilterModel(x))
   filter.shape -> all((v, x) => v.setFilterShape(x))
   per-voice wiring: lfo.toShape.connect(v.filter.shape)   # beside the toCutoff connect
3_ui:        src/ui/panels/synth-panels.ts -> FILTER panel, built from filter-model-controls.ts:
             title = filterCategoryTitle (REQ-the-filter-title-is-the-category-dropdown)
             top   = filterModelSwitch (REQ-the-model-switch-shows-the-category)
             knobs = the six, then applyFilterFaces (REQ-each-model-has-a-knob-face)
init order:  unchanged — one loadModule, one node per voice
```

### Persistence

Nothing new. `filter.*` is a patch param by prefix (`isPatchParam`), so both ids
are snapshotted, restored and shared automatically; a file that predates them
falls back to the registered defaults (ADR-006). `SONG_VERSION` does **not**
move — new scalars never bump it (ADR-007).

### Worklet message contract

None. The idle gate is the `active` AudioParam ([ladder-filter.md](ladder-filter.md)
REQ-the-gate-is-scheduled-not-messaged), shared by every model, and model
selection is an AudioParam too, so everything the processor is told is
sample-scheduled and automatable.

## Visual aids

```
                     GROWL                          SCREAM
 res high    |    /\                        |    /\
             |___/  \                       |______/  \
             |       \                      |          \
             +----------------              +----------------
             body sags with res             body holds at unity gain

 SHAPE  0.00 --------- 0.33 --------- 0.67 --------- 1.00
        LP24           LP12           BP12           HP24
        dark           open           hollow         thin
```

## Scenarios (BDD)

```gherkin
Scenario: The model switch is live and fans out to every voice
  Given the audio engine is running
  When the user clicks the SCREAM segment
  Then bus.get('filter.model') returns 1
  And every voice's filter model AudioParam reads 1
# pinned by: tests/state/params.test.ts, e2e/controls.spec.ts

Scenario: GROWL and SCREAM render their golden samples (REQ-the-first-two-models-are-frozen, regression)
  Given the cases the two-model worklet was hashed on — every SHAPE, modulated cutoff and shape, max settings, switches, idle-gate cycles, silent tails, stereo
  When the current worklet renders each case
  Then every case's FNV-1a hash of the Float32 output equals its golden value
# pinned by: tests/audio/filter-models-golden.test.ts

Scenario: An index with no loop runs GROWL (REQ-an-unknown-model-index-runs-growl, edge)
  Given the model param holds a reserved index whose model has not shipped
  Then the output equals GROWL's, sample for sample
# pinned by: tests/audio/filter-models-golden.test.ts

Scenario: The title shows the current model's category (REQ-the-filter-title-is-the-category-dropdown)
  Given the FILTER panel
  When filter.model changes, by the switch or by a preset load
  Then the title's value names that model's category
  And only categories with a registered model are offered
# pinned by: tests/ui/filter-model-controls.test.ts

Scenario: A category pick returns to the model last used in it (REQ-the-filter-title-is-the-category-dropdown)
  Given the player used model 7 in SPECIAL, then moved to LADDER
  When they pick SPECIAL from the title
  Then filter.model is 7
  And a category never visited this session gives its first model
  And picking the current category changes nothing
# pinned by: tests/ui/filter-model-controls.test.ts

Scenario: The switch shows the current category only (REQ-the-model-switch-shows-the-category)
  Given filter.model is in LADDER
  Then only LADDER's registered models show, each as seg-filter.model-<its index>
  When the category holds one registered model
  Then that model shows alone, without the switch's well, in the same slot
# pinned by: tests/ui/filter-model-controls.test.ts

Scenario: A model's face relabels and dims knobs, never hides them (REQ-each-model-has-a-knob-face)
  Given a model whose face renames SHAPE and gives it a readout
  When that model is selected
  Then the SHAPE knob shows the face's label and readout, and its slider is named by it
  When the model is switched back
  Then the knob is as registered again
  And a knob the model ignores is dimmed, never hidden
# pinned by: tests/ui/filter-model-controls.test.ts

Scenario: Every later model sits within 1 dB of GROWL at the calibration point (REQ-new-models-match-growl)
  Given a 110 Hz band-limited saw at a 0.6 peak, resonance 0, drive 1.2, cutoff 80, SHAPE 0
  Then every model after SCREAM measures within 1 dB RMS of GROWL
  And SCREAM measures where its passband trim puts it, about 1.4 dB under
# pinned by: tests/audio/filter-level-match.test.ts

Scenario: The default model leaves GROWL bit-identical (regression)
  Given filter.model is at its default 0
  When a block is processed
  Then every output sample equals the frozen naive ladder reference
# pinned by: tests/audio/ladder-filter-worklet.test.ts

Scenario: SCREAM holds its low end as resonance rises (headline)
  Given a sine well below cutoff
  When resonance sweeps 0 -> 4.2 under SCREAM
  Then the output amplitude does not fall — it rises slightly
  And the same sweep under GROWL loses roughly 7 dB
  And the two models measure within 0.5 dB of each other at the default resonance
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: SCREAM is bounded at any setting (stability)
  Given full-scale noise, maximum drive and maximum resonance
  When many blocks are processed at several SHAPE values
  Then every output sample is finite and below a sane ceiling
  And with zero input at maximum resonance it self-oscillates rather than dying
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: SHAPE morphs from low-pass to high-pass (edge)
  Given SCREAM with cutoff in the middle of the band
  When SHAPE is 0
  Then energy well above cutoff is strongly attenuated
  When SHAPE is 1
  Then energy well below cutoff is strongly attenuated instead
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: A block-constant SHAPE hoist matches the per-sample path (perf)
  Given the same input and SHAPE value
  When one processor receives an all-equal 128-length shape array
  And another receives a shape array that varies around it
  Then the all-equal run equals a per-sample run at that same constant value
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: SHAPE does nothing under GROWL (edge)
  Given filter.model is 0
  When SHAPE is swept 0 -> 1
  Then the output is unchanged sample-for-sample
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: Switching model mid-note stays finite and resumes clean (edge)
  Given a processor running under SCREAM with non-zero state
  When the model switches back to GROWL and blocks are processed
  Then every sample is finite
  And the GROWL path matches a GROWL processor primed to the same states
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: A model switch on a held note does not click (REQ-a-model-switch-crossfades, regression)
  Given a sine held through the filter at the default resonance
  When the model flips GROWL -> SCREAM and back on block edges
  Then the output's second difference across each switch stays within 1.5x its steady state
  And after MODEL_XF_S the output equals an un-faded processor's sample for sample
# pinned by: tests/audio/scream-filter-worklet.test.ts

Scenario: The LFO can sweep SHAPE through the smoothed path
  Given lfo.dest is 'shape'
  Then toShape carries the smoothed LFO signal, not the raw oscillator
  And every other destination gain is zero
# pinned by: tests/audio/lfo.test.ts

Scenario: An old preset without a model loads as GROWL (backward compat)
  Given a preset saved before filter.model existed
  When it is loaded
  Then filter.model sits at 0 and the patch sounds unchanged
# pinned by: tests/state/preset.test.ts

Scenario: Factory presets never leak a model (edge)
  Given the user selects SCREAM and then loads any factory preset
  Then that preset's own filter.model applies, because every factory preset sets it
# pinned by: tests/state/preset.test.ts

Scenario: A silent tail settles the pole states to exactly zero (REQ-scream-output-is-finite-and-bounded, regression)
  Given either model has filtered a signal
  When it is fed silence
  Then every pole state reaches exactly 0 once it falls below −400 dB
# pinned by: tests/audio/ladder-filter-worklet.test.ts
```

## Tests & verification

- Unit (DSP): `tests/audio/scream-filter-worklet.test.ts` — the DC-gain claim,
  boundedness, SHAPE anchors, the block-constant hoist, model switching.
  `tests/audio/ladder-filter-worklet.test.ts` keeps pinning the GROWL path
  bit-exact, and `tests/audio/filter-models-golden.test.ts` pins both models
  bit for bit against the two-model worklet. `npm test`.
- Level: `tests/audio/filter-level-match.test.ts`; the numbers and trim factors
  come from `npm run calibrate:filters` (both through `tests/audio/filter-level.ts`,
  so they measure the same thing).
- UI: `tests/ui/filter-model-controls.test.ts` (categories, the title, the
  switch, faces); `tests/ui/panel-header-height.test.ts` (the 28 px header).
- Cost: `npm run bench:perf -- --only "8 voices" --set filter.model=<n> --name m<n>`,
  then `--compare m0 m<n>` (runtime-performance.md).
- Unit: `tests/state/params.test.ts`, `tests/state/preset.test.ts`,
  `tests/audio/lfo.test.ts`.
- E2E: `e2e/controls.spec.ts` — `seg-filter.model-1`. `npm run e2e`.
- Typecheck: `npm run typecheck`.
- **By ear** — the acceptance test, not the suite
  ([ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md), procedure in
  [verify-audio-by-ear.md](../recipes/verify-audio-by-ear.md)). A/B GROWL
  against SCREAM on the same note at high resonance; `BASS_COMP`, `SCREAM_TRIM` and
  the choice of top anchor are settled by listening.

## Open questions / future

- **SHAPE on the GROWL.** The pole mix could read GROWL's taps too, but
  they are saturated, so the binomial cancellation is imperfect and the
  high-pass anchors would leak low end. Deliberately out of scope (REQ-shape-is-scream-only);
  revisit only with a measured answer.
- **HP24 is the top anchor**, chosen by ear over the gentler HP12
  (`[1, -2, 1, 0, 0]`).
- **No oversampling.** Every model runs at the context rate with the bounded
  `sat()`, as GROWL does; no performance tier changes the filter's sound. If a
  driven nonlinear model aliases audibly, that is measured and decided then.
- **Faces stop at the FILTER panel.** A motion lane or XY axis on `filter.shape`
  reads it through the registry's `fmtFilterShape`, so it shows SCREAM's anchor
  names under every model. A model-aware `format` would need the bus inside a
  pure formatter; left until it matters.
- **Which level match is the right one** (REQ-scream-trim-matches-the-levels). `SCREAM_TRIM` currently matches
  the *passband*; broadband, SCREAM reads ~2 dB hotter on saw material. Matching
  broadband instead would cost ~2 dB of the low end the model exists to keep.
  The passband was chosen because that is what the bass-preservation claim is
  about, but it is one constant and one ear away from the other answer.
- **Burst metrics read high on BP/HP shapes, legitimately.** A band-pass strips
  the fundamental and leaves a sawtooth's edges, so `bench:metrics` reports
  ~190 bursts/s on the `basic` patch under BP12 where LP24 reports none. Verified
  as the source waveform, not the filter: the same take with a sine oscillator
  reports zero. Don't chase it as a regression.
