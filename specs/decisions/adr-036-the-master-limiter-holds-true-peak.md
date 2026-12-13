# ADR-036 — The master limiter holds true peak, at −1 dBTP by default

```yaml
id: adr-036-the-master-limiter-holds-true-peak
status: accepted
date: 2026-12-13
deciders: core
related:
  - ../features/master-limiter
  - ../features/song-file
  - ../features/output-loudness
  - adr-029-the-master-limiter-is-on-by-default
  - adr-007-songfile-additive-versioning
  - adr-010-musical-stable-cheap-dsp
  - adr-034-output-is-calibrated-to-streaming-loudness
```

## Context / Forces

[ADR-029](adr-029-the-master-limiter-is-on-by-default.md) put a limiter on the master
by default, with a 0 dBFS ceiling on **sample** peaks. Once the output was calibrated
to streaming loudness ([ADR-034](adr-034-output-is-calibrated-to-streaming-loudness.md)),
six demos left their peaks to it. A waveform rebuilt between the samples (by a DAC,
or by a lossy decoder) overshoots the samples.

Issue #205 measured this. Every demo was rendered with the limiter off, at −12 dB so
the take could not clip, and then run offline through each candidate. Under today's
limiter, 7 of 50 demos peaked above 0 dBTP, up to +1.04 dBTP (1982). The app's own
192 kbps MP3 export of the hottest demos then decoded to full-scale samples.
Streaming services ask a master to stay at or under −1 dBTP.

A lower *sample-peak* ceiling is free, but it does not reach −1 dBTP. At −1 dBFS
the overshoot stays above the ceiling (13 demos stayed over −1 dBTP, and 1982 was
still at +0.04 dBTP). It also limits demos whose samples sit between −1 and 0 dBFS,
for no true-peak gain.

Every song saved since the limiter landed stores `fx.master.limit.ceiling: 0`,
because a song saves every param. A new default alone would therefore reach only
older songs and new sessions.

## Decision

**The limiter detects on a 4× oversampled signal, its CEILING is in dBTP, and the
default ceiling is −1 dBTP** ([master-limiter](../features/master-limiter.md)
REQ-peaks-are-detected-between-samples, REQ-the-default-ceiling-is-minus-one-dbtp).

- Only detection is oversampled. A 12-tap-per-phase polyphase FIR, with the BS.1770
  meter's own taps, finds the three points between each pair of samples. The gain
  is computed and applied at the base rate.
- The delay line and the hold grow by `2·TP_HALF − 1` samples, so every sample the
  interpolator draws on is gained for the over. The output's 4× true peak then
  holds the ceiling to 0.000 dB on every test signal and every demo.
- A quiet block skips the interpolator, under a bound that makes the skip exact
  (REQ-quiet-blocks-skip-the-interpolator).

Song format **v13** moves a stored ceiling of exactly 0 to −1 on load
(`upgradeLimiterCeiling`, [song-file](../features/song-file.md)
REQ-song-file-v13-lowers-the-limiter-ceiling). It runs at every door, as v11 and
v12 do, and it is pure, idempotent, and leaves a file it has nothing to move as it
was.

**It is the first value-transforming rung that is not exact.** The song-format
recipe allows only exact moves, and otherwise asks for a new param. The owner chose
this one after hearing it, because the alternative left every recent song without
the headroom the decision is for. ADR-029 is amended rather than replaced: the
limiter is still on by default, after the volume, and still an identity on audio in
range. "In range" now means a true peak at or under −1 dBTP.

## Alternatives considered

- **A −1 dBFS sample-peak ceiling (no new DSP)** — rejected. It leaves 13 demos over
  −1 dBTP, and it touches 7 more demos than true peak at 0 does.
- **True peak at a 0 dBTP default** — rejected. It is the closest to ADR-029,
  because it touches no demo that today's limiter leaves bit-exact. But the MP3
  export adds up to +0.75 dB (Titulaer), and the decode then clips. Of the
  candidates measured, only −1 dBTP stayed under 0 dBTP through the encode.
- **Change the default only, and leave stored ceilings alone** — rejected by the
  owner. Every song saved since November 2026 would keep 0 dBTP.
- **Oversample the gain as well as the detector** — not needed. The gain is a ramp
  across 1.5 ms, so applying it at the base rate adds nothing audible, and
  oversampling the audio path would cost several times more.
- **An IIR (half-band) interpolator** — rejected. A detector does not care about
  phase, but the FIR has no feedback, so it cannot go unstable. It also uses the
  meter's own taps, so the limiter and the meter cannot disagree.

## Consequences

- **Good:** the output and its export hold −1 dBTP on their defaults. In the A/B
  research every demo landed at −1.00 dBTP, and the hottest stayed under 0 dBTP
  through a 192 kbps MP3 round trip. The owner judged the result in loudness-matched
  blind A/B pairs and chose it.
- **Trade-off:** 8 of 50 demos are no longer bit-exact through the limiter. Their
  largest reduction is 0.65 dB, and the peak-bound demos lose at most 0.29 dB of
  integrated loudness.
- **Trade-off:** a saved song that reached 0 dBFS now meets a ceiling about 1 dB
  lower. That is the inexact move above, made on purpose. A motion lane on the
  ceiling keeps its stored values, so its top now reaches 0 dBTP, not 0 dBFS.
- **Trade-off:** the latency grows from 72 to 83 samples (1.73 ms at 48 kHz). The
  DSP costs up to about 0.9% of a block while limiting (it was 0.36%), and about
  the same as before at rest.
- **Trade-off:** like any 12-tap 4× meter, the detector reads a tone near a quarter
  of the sample rate up to about 0.1 dB high. Such a tone within 0.1 dB of the
  ceiling is reduced by that much.
- An older build refuses a v13 file as newer instead of reading its ceiling as a
  sample peak.
