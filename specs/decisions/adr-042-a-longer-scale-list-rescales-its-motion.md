# ADR-042 — A longer scale list rescales its motion, so motion can reach the new scales

```yaml
id: adr-042-a-longer-scale-list-rescales-its-motion
status: accepted
date: 2026-12-31
deciders: core
related:
  - ../features/user-scales
  - ../features/song-file
  - ../features/custom-waves
  - adr-007-songfile-additive-versioning
  - adr-035-swing-is-bipolar
```

## Context / Forces

[User scales](../features/user-scales.md) append four entries to `SCALE_LABELS`, 11
becoming 15. A stored `scale.type` is an index and keeps its meaning. A motion lane or
XY step stores a position 0..1 along the list, so without a rule 88 % of the positions
an older song can hold would select another scale.

The rule for a list that grows is `ParamDef.autoMax`
([custom-waves](../features/custom-waves.md) REQ-automation-keeps-its-range): motion
keeps spanning the old entries and never reaches the new ones. For user scales that is
the wrong half to give up. Stepping between a built-in scale and one's own is what
motion on the scale is for.

A build before this one also clamps index 11 to 10, so it would play `UA` as `blues`
without saying anything.

## Decision

Song format **v14**. Motion spans the whole list, and `upgradeScaleMotion` rewrites each
older motion value on `scale.type` from `v` to `v × 10 / 14` on load. A value exactly
halfway between two entries is moved onto the entry it selected: a plain rescale leaves
it halfway, where the four figures a save keeps can tip it to the neighbour (0.05, 0.15,
0.45, 0.75 and 0.85 do). All 10001 four-decimal positions then select the scale they
did, before and after a save.

This is the third value-transforming rung that keeps what a song plays, on the terms
[ADR-035](adr-035-swing-is-bipolar.md) set: one pure, idempotent function, run at every
door, that returns a file with nothing to move unchanged.

The version bump also makes an older build refuse the song as newer, instead of playing
the wrong key.

## Alternatives considered

- **`autoMax`** — rejected: motion could never select a user scale.
- **A second param, `scale.user` (off, A..D), that overrides `scale.type`** — rejected:
  no bump needed, but two params answer "which scale", a lane on `scale.type` goes dead
  while the other is set, and no single lane can step from major to UA.
- **No upgrade** — rejected: an older song's scale changes would silently be others.

## Consequences

- In SLIDE a lane passes from one scale to the next at the same moments as before. Only
  an anchor sitting exactly on a halfway point moves, by less than half an entry.
- The authoring dialect has no discriminator for scale motion, so it speaks the current
  meaning, as it does for swing (ADR-035). A dialect file from before v14 with motion on
  `scale.type` now spans all fifteen entries.
- The next entry added to this list owes the same choice again: `autoMax` at 14, or
  another rung. A built-in scale added later is stored after `UD`, since the index is
  what a song keeps; showing it above the user scales would be the menu's job.
