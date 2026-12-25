# ADR-041 — A stored reverb size keeps its number, not its tail

```yaml
id: adr-041-a-reverb-size-keeps-its-number-not-its-tail
status: accepted
date: 2026-12-25
deciders: core
related:
  - ../features/effects
  - ../features/song-file
  - ../features/preset-share-link
  - ../recipes/evolve-the-song-format
  - adr-006-no-op-param-defaults
  - adr-010-musical-stable-cheap-dsp
  - adr-036-the-master-limiter-holds-true-peak
```

## Context / Forces

The reverb's SIZE knob picked the nearest of five tail lengths, so 37% played 0.8 s and
38% played 1.5 s. Heard on drums, that is the step from nearly dry to a wash. Finer
steps fix it, but every size saved between the five points then plays another length:
at most half an old step, which is −29% to +41% across the demos.

A song saved in the app stores every param, so nothing tells a size the player chose from one they never
touched. [ADR-006](adr-006-no-op-param-defaults.md) and the
[song-format recipe](../recipes/evolve-the-song-format.md) ask that an old song keep its
sound.

## Decision

**A saved size keeps the number on the knob, and its tail follows the finer scale. There
is no new song version.** The owner chose this over an exact upgrade.

- The five old lengths stay where they were, at 0, 25, 50, 75 and 100%, so a size saved
  there is unchanged.
- **No shipped sound gets more reverb.** A demo or factory preset whose tail would have
  grown was set to the anchor that plays its old length. Those that got shorter kept
  their number.
- The default size moves from 0.6 to 0.3 (0.94 s), for all three reverbs. Every demo and
  factory preset with its reverb on names a size, so the default reaches new sounds, and
  drum kits or presets that switch the reverb on without naming one.

## Alternatives considered

- **Snap the size in an older song to the point it played (a v14 rung)** — rejected by
  the owner. It is exact, but the number on the knob changes in every song, a preset or
  a kit has no version ladder to do the same, and the difference is small.
- **Keep five lengths and move them closer together** — rejected. It shortens the longest
  tails, or leaves the same cliff higher up the knob.
- **A continuous size, one IR per value** — rejected. Building and loading an IR costs 8
  to 100 ms of main thread, and each length is kept for the session
  ([ADR-018](adr-018-audio-graph-memory-is-committed-not-reclaimed.md)). 17 lengths put
  about 11 MB of IRs at the worst.
- **Two convolvers with a crossfade** — rejected for now. It lets the old tail ring out,
  at twice the audio-thread cost during every move.

## Consequences

- **Good:** the knob is even from end to end, and the short sizes drums need are
  reachable.
- **Trade-off:** a song a player saved between the anchors plays a slightly shorter or
  longer reverb than when it was made. Putting SIZE on the nearest anchor restores it.
- **Trade-off:** a preset, a kit or a hand-written song file that left SIZE out now gets
  the shorter default.
- **Trade-off:** a sound link names only what is off its default
  ([preset-share-link](../features/preset-share-link.md)
  REQ-a-preset-link-carries-a-sparse-preset). One shared before this change with the
  reverb on at exactly 60% carries no size, and now opens at 30%: 0.94 s, where it
  played 1.5 s. A sound already stored, and a song link, name the size and keep it.
