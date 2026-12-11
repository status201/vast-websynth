# ADR-034 — The output is calibrated to streaming loudness, with a fixed trim before the limiter

```yaml
id: adr-034-output-is-calibrated-to-streaming-loudness
status: accepted
date: 2026-12-11
deciders: core
related:
  - ../features/output-loudness
  - ../features/master-limiter
  - adr-006-no-op-param-defaults
  - adr-029-the-master-limiter-is-on-by-default
```

## Context / Forces

A loudness survey (BS.1770, limiter off) put the demos at a median of −25.5 LUFS.
A single preset note measured a median of −34.5. Streaming services play at
−14 LUFS (Spotify, YouTube, Tidal, Amazon) or −16 (Apple Music, AES TD1004), so
VAST sounded about 10 dB quieter than the tab beside it. The headroom dates from
before the master limiter, when an over was a hard clip. The limiter is now on by
default ([ADR-029](adr-029-the-master-limiter-is-on-by-default.md)), so that
headroom only costs loudness.

The demos are peaky: their median peak-to-loudness ratio is 15 dB, against 8–10
for a finished master. Every dB past about +9 makes the limiter work on most demos.

## Decision

A fixed `OUTPUT_TRIM_DB` of **+9 dB** in the master stage's gain law
(`masterGain`), after the scope and before the limiter. That puts the median demo
at **−16.5 LUFS**, Apple's and AES's streaming target. Every saved song, preset and
session gets louder. That is the point, so this is a deliberate exception to
[ADR-006](adr-006-no-op-param-defaults.md): the change is to the calibration of the
whole instrument, and no stored value is reinterpreted. The shipped demos and
presets are then levelled into a band
([output-loudness](../features/output-loudness.md) REQ-demos-sit-at-the-streaming-target,
REQ-factory-presets-sit-in-a-band). With the limiter off a loud mix can clip, and
that is accepted.

## Alternatives considered

- **−14 LUFS (+11.5 dB)** — rejected: 30 of 50 demos would go past 0 dBTP, with
  up to 12 dB of limiting on the worst, and that is audible pumping on drum-led songs.
- **Raise `master.volume`'s default** — rejected: it is worth +1.9 dB at most, and
  songs and sessions carry their own value, so they would never see it.
- **Default the limiter's DRIVE up** — rejected: it acts only while the limiter is
  on, so a user who switches it off would get a 9 dB level drop.
- **Put the trim inside `masterLevel`** — rejected: the VOL knob's readout is
  computed from that law and would then show +9 dB at full, and the knob reads as
  "how far down from the calibrated level".
