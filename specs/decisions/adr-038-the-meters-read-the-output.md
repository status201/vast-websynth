# ADR-038 — The meters read the output level, not the pre-volume mix

```yaml
id: adr-038-the-meters-read-the-output
status: accepted
date: 2026-12-14
deciders: core
related:
  - ../features/vu-meter
  - ../features/scope-spectrum
  - ../features/output-loudness
  - ../features/master-limiter
  - adr-034-output-is-calibrated-to-streaming-loudness
```

## Context / Forces

The VU meter and the Spectrum read the scope's analysers, which sit before the VOL
knob and the fixed +9 dB output trim
([ADR-034](adr-034-output-is-calibrated-to-streaming-loudness.md)). The speakers
and the export both take the signal after the volume and the limiter, so what
leaves the instrument is the meter's reading plus 9 dB plus VOL in dB. Both
meters were labelled in dBFS, and both were 4 to 9 dB under the real clip point,
by an amount that moved with VOL. A demo at VOL −0.6 dB reached the limiter's
−1 dBTP at about −9.4 on the meter; one at VOL −5 dB reached it at about −5. A
player levelling a mix by the meter could not see the clip point coming.

Reading before the volume was chosen on purpose: the displays should look good
whatever the player's volume. That wish assumed VOL was a listening control. It
is not: it is the master, and it sets the level of every recording and export.
How loud a player listens is set on the device. So the level worth reading is
the one after VOL.

## Decision

The analysers stay where they are: the Wave view keeps showing the mix at a size
that does not follow the volume, so the wish still holds where it is about looks.
What the two dB displays print is moved to the
output: both add `outputOffsetDb(volume, expression)`, the master stage's gain in
dB, to what they read. `master` is a plain gain, so the offset is exact, and no
node is added to the graph. 0 dBFS on either meter is now where the speakers and
the export clip. The VU meter marks where limiting starts: the ceiling less DRIVE.

The Spectrum's bars are per-bin levels, so a mix's tallest bar reads several dB
under its sample peak, by an amount that depends on the music. Its colour turns
orange from `SPECTRUM_WARN_DB` (−12 dB) and red from `SPECTRUM_HOT_DB` (−10 dB),
as a "getting loud" hint. The clip meter is the VU meter's peak marker.

## Alternatives considered

- **Keep the mix reading and draw a moving clip line** — rejected: the numbers
  would still disagree with every export, and turning VOL down would move the line
  instead of the level, which is backwards from every mixing desk.
- **Move the analysers after the volume** — rejected: the Wave view would shrink
  with the volume, and two more analysers would add audio-thread work to say what
  one multiplication already says.
- **Only lower the Spectrum's red** — rejected on its own: the meters would stay
  off by 9 dB plus VOL, so the threshold would be right for one volume setting.
