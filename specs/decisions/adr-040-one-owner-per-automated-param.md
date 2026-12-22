# ADR-040 — One owner per automated param, and one value to return to

```yaml
id: adr-040-one-owner-per-automated-param
status: accepted
date: 2026-12-22
deciders: core
related:
  - ../features/param-holds
  - ../features/motion-sequencer
  - ../features/xy-pad
  - ../features/performance
  - adr-017-modulation-in-graph
```

## Context / Forces

[ADR-017](adr-017-modulation-in-graph.md) put automation on the `ParamBus` and named a
defect it left open: the XY Pad, the motion sequencer and Tape Stop each kept their own
copy of the value to put back, over one slot. Issue #166 measured what that did. With
`filter.cutoff` authored at 80 and a lane playing 120, one tap on the pad at 50 left the
cutoff at 50 after Stop, and a save stored 50. The pad's writes looked like user edits
to motion, and motion's values looked like the authored sound to the pad. The pad's
default axes are the params motion lanes drive most, so this was an ordinary gesture.

The same question decides what a player hears when a hand and a lane want one param.
Motion won on its next frame, so the hand was barely audible.

## Decision

**The bus holds one return value per automated param, and a fixed order says who is
heard: Tape Stop, the XY Pad, motion, then the authored value. A hand on a control beats
motion for as long as it touches it.**

`ParamHolds` (`src/state/param-holds.ts`) keeps the records and `ParamBus` applies them.
Holders claim with `hold` and release with `letGo`; none stores a return value. The rules
are [param-holds](../features/param-holds.md)'s.

This is the base/effective split ADR-017 rejected for *modulation*, used only for
*automation*. The reasons it failed there do not apply: nothing here is per voice, and
nothing has to be recomputed, because only the top holder's value is ever live.

## Alternatives considered

- **Fix each cache where it stands** (the pad stops looking like an edit, motion learns
  about the pad) — rejected because every pair needs its own rule, and the next writer
  adds a pair with each of the others.
- **The hand keeps the param until Stop** (a DAW's Latch) — rejected because it needs a
  control and an indicator for "give it back to motion", and the pad's HOLD already
  offers it where it is used most.
- **A setting for touch or latch** — rejected for now because one rule can be learnt and
  a setting stored in a song would make the same knob behave differently between songs.
  It can be added without changing any song.
- **Only the pad beats motion** — rejected because two controls on one param would then
  answer differently.
- **Add the hand to motion as an offset** — rejected because it is wrong at the ends of a
  range and across a taper, and the knob would show neither value.

## Consequences

- **Good:** a gesture, a lane and Tape Stop can overlap in any order and the authored
  value survives, in the sound and in a save.
- **Good:** a new holder is a layer in one order, not a new cache.
- **Good:** pad use no longer marks the sound as edited or arms the autosave.
- **Trade-off:** a wheel, a key or a MIDI CC has no release, so it needs an idle time
  (500 ms), and motion comes back half a second after the last step.
- **Trade-off:** the playlist's Sweep and Fade still put their own value back. They have
  their own takeover rule and are outside this decision.
- **Trade-off:** when a knob is let go, the value goes to the lane at once. Only the pad
  glides.
