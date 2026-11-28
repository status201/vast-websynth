# ADR-030 — Filter models own their state, and categories exist only in the UI

```yaml
id: adr-030-filter-models-own-their-state
status: accepted
date: 2026-11-28
deciders: core
related:
  - ../features/filter-models
  - ../features/ladder-filter
  - ../decisions/adr-016-one-filter-worklet-model-per-block
```

## Context / Forces

[ADR-016](adr-016-one-filter-worklet-model-per-block.md) put both filter models in
one worklet, branched per block, and let them share four pole states, because a
GROWL pole and a SCREAM pole mean the same thing. The filter is now growing to
eight models (a state-variable filter, a Sallen-Key, a diode ladder, a formant
bank, a comb, a dual SVF), and most of them share nothing with a ladder: an SVF
has two integrators, a comb a delay line. Eight models are also too many for one
switch on a narrow faceplate panel, so the player needs them grouped. And
every stored preset, song and share link names model 0 or 1 by index, so
neither may move by a sample.

## Decision

**ADR-016 holds and extends to N models. Each model owns a disjoint range of the
per-channel state, except that GROWL and SCREAM keep sharing theirs. The
grouping into categories exists only in the UI.**

- One `process()` branch per render quantum (`runModel`). The model index is one
  flat, append-only `filter.model` param (filter-models.md
  REQ-filter-model-is-a-discrete-param) whose registered range grows only as a
  model ships.
- `MODEL_SLOTS` maps each model to its slot range. A switch between models that
  do not share slots zeroes the incoming model's range and runs the outgoing one
  on its own live range for the 5 ms fade, so no copy is made, not even of a delay
  line (filter-models.md REQ-a-switch-into-a-model-starts-it-clean). GROWL ↔
  SCREAM keeps ADR-016's copy-and-carry path unchanged, and golden hashes pin
  both models bit for bit (REQ-the-first-two-models-are-frozen).
- Categories live in one UI table (`FILTER_CATEGORIES`). Nothing stores a
  category; it is looked up from `filter.model`.

## Alternatives considered

- **One state shared by every model** (ADR-016's carry, generalised) — rejected:
  only the two ladders have states that mean the same thing. Carrying an SVF's
  integrators into a comb is just a wrong initial condition, and it would make
  every new model's switch behaviour depend on every other model's layout.
- **Resetting every model's state on every switch** — rejected: it would change
  GROWL ↔ SCREAM, which carry state today, and so change stored sound.
- **A stored category param (`filter.category`) beside the model** — rejected:
  two params that must agree can disagree in a hand-written file, and a model
  already implies its category. Deriving the category also means a preset load
  moves the display with no extra state.
- **One worklet per category** — rejected for ADR-016's reasons: three permanent
  modulation inputs per voice would have to be re-wired on every cross-category
  switch, and each worklet is another `addModule` plus another `sw.js` asset.

## Consequences

- **Good:** a new model is a slot range, a loop, a `runModel` case, a label
  appended, and a row in the UI table. Nothing it does can reach another model's
  state. An idle voice clears only the models that ran since the last clear
  (the `ran` mask), so a model with a large state costs nothing to voices that
  never select it. A new model can never alter the frozen two.
- **Trade-off:** the worklet file keeps growing. Each model's loop is
  self-contained, so the file reads as a list of models rather than one
  algorithm. A switch into a non-ladder model starts it from rest, and the 5 ms
  fade has to cover that start-up, which the switch-pair click tests check.
