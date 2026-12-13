# ADR-035 — Swing is bipolar, and older motion on it is rescaled to keep its swing

```yaml
id: adr-035-swing-is-bipolar
status: accepted
date: 2026-12-12
deciders: core
related:
  - ../features/transport
  - ../features/song-file
  - adr-006-no-op-param-defaults
  - adr-007-songfile-additive-versioning
  - adr-033-a-lane-fader-sits-after-its-effects
```

## Context / Forces

`transport.swing` ran `0..1` and could only lay the off-beat 16ths **back**. To push
them **early** (a rushing, on-top feel) the player had to nudge every off-beat step
by hand with micro-timing. Widening the param to `-1..1` keeps its default (0, straight)
and every stored value, so the params of an old song mean what they did
([ADR-006](adr-006-no-op-param-defaults.md)).

Motion is the exception. A motion lane or XY step stores its value **normalized**
`0..1` across the param's range ([motion-sequencer](../features/motion-sequencer.md)),
and `transport.swing` is a legal motion target. If the range widens, a stored 0.5
(50 % swing) plays as 0, and a stored 0 plays as −100 %.

Hardware labels swing in two ways. The MPC, Linn and Novation Circuit show a
ratio in which 50 % is straight. The Electribe 2 shows a signed amount in which
0 is straight.

## Decision

`transport.swing` becomes `-1..1`. A negative value brings the off-beat 16th early,
by the same amount a positive value delays it. The knob reads a signed percentage
(`-35%`, `0%`, `+27%`), so every value a song already holds still reads as it did.

Song format **v12** marks the change. `upgradeSwingMotion` rewrites every older file
on load: each motion value that drives `transport.swing` goes from `v` to `(1 + v) / 2`.
The taper is linear, so the move is **exact**. It is the second value-transforming
rung, and it qualifies on the same terms as v11's ([ADR-033](adr-033-a-lane-fader-sits-after-its-effects.md)):
one pure, idempotent function, run at every door, that returns a file with no swing
motion unchanged.

An early off-beat can be due **before** the clock would have handed out its tick.
At slow tempos, and on a lane slower than a 16th, it could even fall before
`currentTime`. So while swing is negative, the clock looks further ahead, by the
most any lane can pull a cell early ([transport](../features/transport.md)
REQ-negative-swing-widens-the-look-ahead). At zero or positive swing nothing
changes.

## Alternatives considered

- **The MPC ratio (50 % straight)** — rejected: every existing song's readout would
  change (27 % becomes 64 %), and "50 % means none" is a surprise for anyone who has
  not used an MPC.
- **A separate "push" param** — rejected: two knobs for one axis, and a song could
  set both.
- **Cap the early offset in seconds, like micro-timing's `MAX_EARLY_S`** — rejected:
  at slow tempos the cap would flatten the swing the knob shows. Micro-timing can cap
  because its offset is a small nudge; swing's offset grows with the 16th.
- **No upgrade** — rejected: a song with a motion lane on swing would play a
  different groove, silently.

## Consequences

- At negative swing, ticks reach listeners up to two 16ths earlier, so a live edit
  (a mute, a knob, a step toggle) lands that much later. Play waits the same reach
  longer for its first step (at 120 BPM and -100 %, 300 ms instead of 50 ms), and
  Stop lets the steps already handed out sound. At zero or positive swing, playback
  is identical to before. The reach is the worst case, a 1/4 lane's; basing it on
  the slowest lane actually playing would cut it to a quarter for 1/16 lanes, and is
  left for if it is felt.
- A move into negative swing while playing eases in over that reach: each tick carries
  only the swing its own lead allows, so nothing is scheduled in the past.
- The authoring dialect has no discriminator for swing motion, so it speaks the current
  meaning, as it did for the channel strip (ADR-033). A file authored before v12 with
  motion on `transport.swing` now plays that motion on the bipolar range.
- A MIDI-learned CC on swing now has straight at its centre. That is not stored data,
  so nothing migrates.
- An older build refuses a v12 file as newer rather than playing its swing motion
  rescaled.
