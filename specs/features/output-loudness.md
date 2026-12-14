# Output loudness

```yaml
id: output-loudness
status: implemented
version: 1
owner: core
related:
  - architecture
  - channel-strip
  - master-limiter
  - presets
  - preset-authoring
  - demo-library
  - ../decisions/adr-034-output-is-calibrated-to-streaming-loudness
  - ../decisions/adr-010-musical-stable-cheap-dsp
source:
  - src/state/master-level.ts         # masterLevel, masterGain, OUTPUT_TRIM_DB
  - src/audio/lifecycle.ts            # every master fade reads masterGain
  - src/state/factory-presets.ts      # each sound's mixer.level
  - src/state/demos/                  # each demo's master.volume and lane masters
  - scripts/loudness-survey.mjs       # the measurement
  - scripts/audio-metrics.mjs         # BS.1770 loudness and true peak
```

How loud the instrument plays, how that is measured, and the band the shipped
sounds and songs are held to.

## Background / Why

The app was gain-staged before it had a limiter, so it left a lot of headroom. A
survey measured the 50 demos at a median of −25.5 LUFS. Their peak-to-loudness
ratio was 15 dB, so drum transients set the peaks. Factory preset chords measured a
median of −30 LUFS and spread over 31 dB. Next to any other tab, where streaming
services play at −14 LUFS (Spotify, YouTube) or −16 (Apple Music, AES), everything
sounded too quiet. The master limiter is now on by default
([master-limiter](master-limiter.md)), so the headroom can be spent:
[ADR-034](../decisions/adr-034-output-is-calibrated-to-streaming-loudness.md).

## Requirements

- **REQ-the-output-is-trimmed-for-streaming-loudness** — The master stage applies a
  fixed `OUTPUT_TRIM_DB` (+9 dB). It sits after the scope's analyser and before the
  limiter, inside `masterGain(volume, expression)`, which every fade and retarget of
  the master reads. The VOL knob's own law (`masterLevel`) and its readout stay
  what they were: 0 dB at full means "the calibrated level", not a digital unity.
- **REQ-loudness-is-measured-not-judged** — Levels are BS.1770-4 / EBU R128
  measurements (integrated LUFS, momentary and short-term maximum, true peak),
  taken from renders through the real graph by `npm run survey:loudness` with the
  limiter **off**. That way a take shows what the limiter would have to catch.
  Numbers decide whether a sound or song is in its band. Ears decide whether it
  sounds right (ADR-010).
- **REQ-demos-sit-at-the-streaming-target** — A demo measures −16.5 ± 1.5 LUFS
  integrated, set with its `master.volume`. With the limiter off, its true peak is
  at or under −1 dBTP. A demo whose transients make both impossible is
  **peak-bound**, and takes one of two ways out:
  - it holds the peak ceiling and sits at most 1 dB under the band; or
  - it plays at the target and leaves its peaks to the limiter, which is on by
    default, provided they are **sparse** (a few hot notes, not a hot sound) and
    the limiter takes no more than about 4 dB off them. Each such demo is
    approved by ear in a loudness-matched A/B, the limited take against the
    unlimited mix at the same loudness (ADR-010).

  Every peak-bound demo is named under "Peak-bound demos" below.
- **REQ-factory-presets-sit-in-a-band** — Played as the survey's four-note chord,
  every factory preset's short-term maximum lies within ± 3 dB of the bank median,
  and that median is within 3 dB of the demos' median short-term maximum. A sound
  that decays is judged on its momentary maximum. `mixer.level` sets each sound's
  place ([channel-strip](channel-strip.md)
  REQ-the-synth-level-belongs-to-the-sound). It sits before the sound's effects,
  so for a sound with only linear effects it is a pure volume move. A sound
  through Dirt is the exception: Dirt normalizes its curve, so its output barely
  follows its input, and turning LEVEL down mostly cleans the sound up. Such a
  sound is levelled with Dirt's own MIX and DRIVE as well as LEVEL, and that
  retune is approved by ear against the previous release (ADR-010).
- **REQ-the-limiter-off-may-clip** — With the master limiter off, the trim can carry
  a peak past 0 dBFS, and that is accepted. The factory presets, and every demo
  but the listed peak-bound ones, are held to the peak ceiling above so that they
  don't. A peak-bound demo clips by a few dB with the limiter off. A user's own
  loud mix is clipped only if they switch the limiter off.

## Technical design

### Contract / public interface

```yaml
OUTPUT_TRIM_DB: 9
masterLevel(volume, expression): number     # the knob law: volume² · expression²
masterGain(volume, expression): number      # masterLevel · 10^(OUTPUT_TRIM_DB / 20)
outputOffsetDb(volume, expression): number  # masterGain in dB, floored at -100: what the meters add
```

### Peak-bound demos

Measured in Chromium with `npm run survey:loudness`; the median demo is −16.6 LUFS.

| Way out | Demos |
|---|---|
| Hold the ceiling, sit under the band (−18.1 to −18.4 LUFS) | Luftballons, Gankogui, Spazio, Radio Ga Ga |
| At the target, peaks left to the limiter (0.7–3.8 dB off them) | Bunk, Playing Ground, 1982, Titulaer, Blue Monday, Tosti |

### Layer touchpoints & ordering

`preMaster → … → analyser → master[masterGain] → masterLimit → destination`. The
scope and the VU meter read the analyser, before the trim, and add `masterGain` in
dB (`outputOffsetDb`) to what they print, so their dB read the output
([vu-meter](vu-meter.md) REQ-the-meter-reads-the-output, ADR-038).

## Scenarios (BDD)

```gherkin
Scenario: The trim rides every master move (REQ-the-output-is-trimmed-for-streaming-loudness)
  Given master.volume 0.8 and expression 1
  Then masterGain is 0.64 · 10^(9/20)
  And the VOL readout for 0.8 is still -3.9dB
# pinned by: tests/state/master-level.test.ts

Scenario: The demos sit at the target (REQ-demos-sit-at-the-streaming-target)
  When every demo is rendered with the limiter off
  Then each measures -16.5 ± 1.5 LUFS-I and at most -1 dBTP, or is listed as peak-bound
  And a peak-bound demo, rendered with the limiter on, measures -16.5 ± 1.5 LUFS-I
  And its loudness-matched A/B against the unlimited mix was approved by ear
# pinned by: npm run survey:loudness (bench/loudness-chromium.md), Blink and Gecko

Scenario: The factory presets sit in a band (REQ-factory-presets-sit-in-a-band)
  When every factory preset is rendered as the four-note chord
  Then each short-term maximum is within 3 dB of the bank median
# pinned by: npm run survey:loudness (bench/loudness-chromium.md), and by ear
```

## Tests & verification

- Unit: `tests/state/master-level.test.ts` — `npm test`
- Measurement: `npm run survey:loudness` (`--browser firefox` too, run alone; it is
  long and memory-hungry), report in `bench/loudness-<engine>.md`. Gecko agrees
  with Blink on the bank (median difference 0.1 dB over the 70 preset takes), but
  its single takes of a decaying sound swing by up to 12 dB from run to run, so
  judge a Gecko outlier on repeated takes before acting on it.
- By ear (ADR-010): demos and presets A/B'd against the previous release
