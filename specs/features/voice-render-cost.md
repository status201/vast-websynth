# Voice render cost

```yaml
id: voice-render-cost
status: implemented
version: 2
owner: core
related:
  - runtime-performance  # the app-wide cost contract this extends to the voice graph
  - lfo                  # the widest modulation source
  - voicing              # drift and pitch bend; an idle voice is unplugged whole
  - step-settings        # the per-note bend
  - oscillators          # the SUB and noise levels
  - oscillator-sync      # every pitch source still reaches every pitch target
  - ../decisions/adr-012-true-bypass-disconnects
  - ../decisions/adr-027-audioparam-automation-is-anchored
source:
  - src/audio/edges.ts
  - src/audio/frequency-line.ts
  - src/audio/oscillator.ts
  - src/audio/lfo.ts
  - src/audio/polyphony.ts
  - src/audio/engine.ts
  - src/audio/voice.ts
  - src/audio/effects/eq.ts
  - src/audio/effects/dirt.ts
  - src/audio/effects/reverb.ts
  - src/audio/transport/drum-machine.ts
  - src/audio/transport/sampler-machine.ts
```

What a control at rest costs on the audio thread: nothing. These are rules about which
connections and automation events exist, not about sound. They began with the synth voice
and hold for the channels and effects too.

## Background / Why

Chrome has two ways to render an `OscillatorNode`. While `frequency` and `detune` are
plain values it reads the wave table in one vectorised pass, about 1.2 µs per 128-frame
block. Otherwise it computes a pitch for every sample, about 4 µs. A voice has three
oscillators, so this is the largest native cost of a chord.

Two things select the slow pass, and either one is enough:

- **Any connection into the param**, even from a source at 0.
- **A finished `setTargetAtTime`.** Chrome keeps the last event of a param's timeline
  forever. A `setValueAtTime` in the past counts as a plain value there, but an approach
  counts as still running.

So removing one of the two measures as no gain at all. Measured in Chrome with 8 held
voices, doing both and unplugging the unused LFO outputs, the SUB and the noise took
the render time of a block down by about a third.

## Requirements

- **REQ-an-unused-modulation-source-is-not-connected** — A modulation source reaches its
  params only while it can be non-zero: an LFO output while its destination is selected
  with a depth above 0, the pitch wheel while it is off centre, analogue drift while its
  amount is above 0, a voice's note bend from its first bent note until the voice goes
  idle. It connects before its gain rises and disconnects after its gain has reached 0
  (ADR-012), so neither step can be heard.
- **REQ-a-finished-pitch-glide-is-pinned** — Every approach on an oscillator's frequency
  or detune is followed by a `setValueAtTime` at its target, `LANDED_TAUS` (12) time
  constants later, when the curve is within 0.001% of the move. The next write cancels
  it, anchored (ADR-027).
- **REQ-a-settled-filter-or-panner-is-pinned** — Chrome's stereo panner and biquad have
  the same two passes, and the panner's slow one takes a sine and a cosine per sample: 8
  drum channels cost 65 µs a block after their first knob write and 37 µs when it is
  pinned. So a control that is the **only writer** of such a param moves it with
  `glideTo`: the same approach as `rampTo`, ending on a plain value. A write of the value
  it already heads for schedules nothing. These are the EQ's bands, width and corners, the
  drum and sampler channels' tone, resonance and pan, Dirt's tone and the reverb's damping.
  A param with a second writer (the DJ filter, the drains) keeps `rampTo`.
- **REQ-a-silent-source-is-not-rendered** — The sub-oscillator and the noise are connected
  to the voice's mix only while their level is above 0. OSC 1 and OSC 2 stay connected at
  level 0, because FM and ring mod read them before their level.
- **REQ-an-unrendered-oscillator-schedules-nothing** — A native oscillator that is cut
  off (the sub at level 0, or OSC 1/2 under the sync pair) records its pitch instead of
  writing it, and takes the curve over when it is connected again. A timeline that is
  never rendered is never cleaned up, so it would grow by an event per note.

## Technical design

### Contract / public interface

```ts
// src/audio/edges.ts
class Edges {                // connect at once; disconnect after `delayMs`
  constructor(connect: () => void, disconnect: () => void, delayMs?: number);
  set(on: boolean): void;
}
class ModFeed {              // one source node into summing AudioParams, through Edges
  constructor(source: AudioNode, delayMs?: number);
  add(params: readonly AudioParam[]): void;   // a voice's targets, at boot
  set(on: boolean): void;
}
// src/audio/lfo.ts
LFO.drive(dest: LfoDest, params: readonly AudioParam[]): void;
// src/audio/frequency-line.ts
FrequencyLine.park(): void;             // record only
FrequencyLine.unpark(now: number): void;
glideTo(param: AudioParam, value: number, ctx: BaseAudioContext, timeConstant: number): void;
```

## Scenarios (BDD)

```gherkin
Scenario: An LFO reaches a param only while it drives it (REQ-an-unused-modulation-source-is-not-connected)
  Given an LFO whose pitch output has a voice's pitch targets
  When its destination is off, or its depth is 0
  Then the pitch output is connected to none of them
  And selecting pitch with a depth above 0 connects it to every one
  And deselecting it disconnects them once the depth has faded to 0
# pinned by: tests/audio/lfo.test.ts

Scenario: Drift reaches the voices only while it is on (REQ-an-unused-modulation-source-is-not-connected)
  Given a pool of voices at drift 0
  Then the drift source is connected to no pitch target
  And raising drift connects it to every one
# pinned by: tests/audio/engine-sync.test.ts

Scenario: A finished glide ends on a plain value (REQ-a-finished-pitch-glide-is-pinned)
  Given an oscillator gliding to a new pitch
  Then its last scheduled event is a setValueAtTime at that pitch, after the glide
# pinned by: tests/audio/oscillator-glide.test.ts

Scenario: A settled control is a plain value (REQ-a-settled-filter-or-panner-is-pinned)
  Given a param moved with glideTo
  Then its last scheduled event is a setValueAtTime at the target, after the glide
  And writing the same target again schedules nothing
# pinned by: tests/audio/oscillator-glide.test.ts

Scenario: The sub is off the mix at level 0 (REQ-a-silent-source-is-not-rendered)
  Given a new voice
  Then its sub-oscillator and its noise are not connected to the mix
  And raising the SUB level connects the sub before its gain rises
# pinned by: tests/audio/voice.test.ts

Scenario: A parked oscillator records its pitch (REQ-an-unrendered-oscillator-schedules-nothing)
  Given a parked frequency line
  When it is set to a new pitch
  Then nothing is scheduled on the param
  And unparking it lands on that pitch
# pinned by: tests/audio/oscillator-glide.test.ts
```

## Tests & verification

- Unit: the files named above, with `npm test`.
- Cost: `npm run bench:perf` (`--nodes` ranks the node types).
- Sound: `npm run bench:audio` in Chromium and Firefox, against the previous build:
  vibrato switched on under a held note, a pitch-wheel move, a bent step, a glide and SUB
  raised from 0.
