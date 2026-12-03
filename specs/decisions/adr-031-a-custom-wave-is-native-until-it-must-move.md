# ADR-031 — A custom wave plays on the native oscillator until it must move

```yaml
id: adr-031-a-custom-wave-is-native-until-it-must-move
status: accepted
date: 2026-12-03
deciders: core
related:
  - ../features/custom-waves
  - ../features/oscillator-sync
  - ../features/cross-modulation
  - adr-010-musical-stable-cheap-dsp
  - adr-026-oscillator-sync-is-a-per-voice-worklet-pair
```

## Context / Forces

A single cycle of any shape can be played by a native `PeriodicWave` or by our own
worklet oscillator, the sync pair. The native node is the cheap one, but it cannot
reset its phase (sync) or change shape continuously (morph), and on Gecko a custom
wave under FM costs a one-off 15-35 ms of table building per oscillator, on the
audio thread. The pair can do all of that, and runs only while something needs it.

Measured 2026-12-03 (Chromium 159, Firefox 159): a custom wave renders at the cost of
a built-in saw on both engines, and the same coefficients come out within 0.1 dB of
each other.

## Decision

**A custom wave that stands still plays natively. It moves into the sync pair when it
is synced, morphed, or an FM carrier**, through the rule that already frees the pair
for a pulse under FM. In the pair a shape is a **band-limited table per pitch range**,
with the existing residuals applied where sync resets it.

## Alternatives considered

- **Every custom wave in the pair** — rejected: one path instead of two, but 3-6 % of
  a core for 8 voices where the native node costs next to nothing, for a wave that is
  not moving.
- **The pair draws each corner exactly**, one band-limited residual per drawn point —
  rejected: cost follows the pitch, and reached 49 % of a core for 8 voices at 1250 Hz.
- **Morph by swapping a bank of `PeriodicWave`s**, as pulse width does — rejected: a
  bank per drawing, ~670 KB an entry, rebuilt on every stroke, and ~0.4 ms of audio
  thread per swap on Gecko.
- **Custom waves without sync** — rejected: a SYNC switch that silently does nothing on
  some waves.

## Consequences

- **Good:** a held custom sound costs what a saw does; sync, FM and morph work on every
  shape.
- **Trade-off:** two renderers of one shape, whose levels must agree; the shape maths
  owns the level for both. Crossing between them on a held note crossfades two
  oscillators that are not in phase.
- **Good:** a table has no edge to correct, so FM can run it backwards: a custom carrier
  is through-zero, as a native one is and an FM'd pulse in the pair is not. (A saw or
  triangle free-running there is too, its edges corrected in reverse.)
