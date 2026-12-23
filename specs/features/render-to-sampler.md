# Render a sequencer or drum bank to the sampler ("Import into sampler")

```yaml
id: render-to-sampler
status: implemented
version: 8
owner: core
related:
  - architecture
  - audio-export        # extends the recorder facility (frame tagging)
  - sampler
  - sequencer
  - drum-machine
  - arrangement
  - note-latch          # a render lets go of latched notes first
  - song-mode           # the LaneMixer
  - meter
  - onboarding
  - info-badges
source:
  - src/audio/recorder/bank-render.ts
  - src/audio/recorder/bank-render-prepare.ts
  - src/audio/recorder/node.ts
  - public/worklets/recorder.js
  - src/audio/engine.ts
  - src/ui/panels/seq-panel.ts
  - src/ui/panels/drum-panel.ts
  - src/ui/components/import-into-sampler.ts
  - src/ui/onboarding/help/machines.ts
  - src/ui/onboarding/info-badges.ts
```

## Background / Why

The synth is deliberately single-instance. To layer, the user *resamples*: render
the sequencer's current edit bank (one bar) through the live synth + FX and load
it into a sampler slot, which replays it while the synth plays something else. The
capture must be **exactly** one bar long and start **exactly** on the bar, or the
loop drifts against the grid.

Resampling a beat is the same workflow: render the drum machine's edit bank
through the drum chain and replay it from a slot, so the drum machine is free for
a new pattern. Both sources share one controller, one tap and one procedure; only
the tapped node, the forced preconditions and the slot name differ.

## Requirements

- **REQ-the-rendered-buffer-has-exact-length** — The buffer is exactly
  `round(barTicks × sixteenthDuration × sampleRate)` samples, with
  `sixteenthDuration` read from the `Clock` when the pass starts
  (REQ-one-bar-means-the-songs-bar). Swing and per-step `micro` do not change it:
  the clock's grid accumulator is never offset; only the *emitted* time moves.
- **REQ-the-buffer-starts-exactly-on-a-bar** — The first sample is a bar boundary.
  The recorder posts `currentFrame` with each chunk
  ([audio-export](audio-export.md) REQ-each-chunk-is-frame-tagged), and
  `startSample = round(step0Time × sampleRate) − firstCapturedFrame`. The node is
  armed *before* `clock.start(0)`, whose 50 ms pre-roll guarantees
  `firstCapturedFrame ≤ startSample`. The `0` is explicit, because a plain
  `start()` begins at the cue ([transport](transport.md)
  REQ-the-cue-is-where-start-begins).
- **REQ-a-two-pass-loop-bake** — The bank plays **twice**, and the **second** bar
  is kept, so bar 1's delay/reverb/release tail is baked into the loop's start and
  the sample wraps seamlessly. **Exactly two passes:** the clock's step limit
  ends the render ([transport](transport.md) REQ-a-step-limit-halts-before-the-step).
  It halts in place of step `RENDER_BARS × barTicks`, so no lane is handed the
  third pass's first step. The crop never reached that step, but every lane
  played it live, including the drums and sampler that keep monitoring.
- **REQ-a-render-has-a-source** (v8) — `render(source)` takes `'seq'` or `'drum'`.
  Every other rule here holds for both, with the source's own lane, bank, chain
  lane and tapped node in place of the sequencer's.
- **REQ-capture-is-synth-only-post-fx** — A dedicated second zero-output
  `RecorderNode` taps `synthPan`: downstream of the whole insert chain (duck
  included, [effects](effects.md) REQ-the-synth-chain-order) and of the shared
  stereo panner ([lfo](lfo.md) REQ-pan-sweeps-a-stereo-panner), pre-`preMaster`.
  So a rendered bank carries the live width. Drums and sampler are never captured
  and keep playing (monitoring).
- **REQ-a-drum-render-taps-the-drum-chain** (v8) — The `'drum'` source taps
  `drumOut`, a unity `GainNode` the Engine places after the drum insert chain:
  `drumFx` wires into it and it feeds the lane's MASTER fader. So the render is
  post the lane's LEVEL and every drum insert, and before the fader
  ([channel-strip](channel-strip.md) REQ-a-render-taps-before-the-master). The synth and the sampler are never
  captured and keep playing (monitoring).
- **REQ-one-tap-follows-the-source** (v8) — There is one render `RecorderNode`. The
  source's node connects to it in `prepare` and disconnects in the restore, so it
  never hears two sources summed, and outside a render nothing feeds it. One
  controller serves both sources, so `isRendering()` (which the seek, export,
  watchdog and transport guards read) covers a drum render with no new guard.
- **REQ-render-preconditions-are-forced-then-restored** — For the render the
  engine forces the source's machine enabled (`seq.on` / `drum.on`), its lane
  audible (mute/solo overridden at the `LaneMixer`) and **its chain lane
  disabled**, so pass 2 is the same bank (a disabled lane plays the edit bank).
  All three are restored from live state when the render ends, on success or
  failure. The other lanes are left as they are. Latched notes are let go of first, and
  stay so ([note-latch](note-latch.md) REQ-a-capture-starts-without-latched-notes).
- **REQ-a-render-is-refused-while-busy** — A render, of either source, is refused
  while another render or a `RecorderController` capture is in flight. The UI also
  disables it for an empty edit bank and in MIDI `slave` mode, since a slave does not own the clock.
  A **seek is refused while a render runs** ([transport-position](transport-position.md)
  REQ-seeking-is-refused-in-three-states), because the crop is frame arithmetic
  off `step === 0`. In the other direction, an export or manual take is refused
  mid-render ([audio-export](audio-export.md) REQ-a-capture-waits-for-a-bank-render).
- **REQ-an-outside-stop-aborts-the-render** (v6) — A transport stop the render did
  not issue (Esc, Panic, a Media Session pause, the space bar) discards the
  capture, rejects `render()` with *render interrupted*, and restores the
  preconditions. A stopped clock never reaches the step limit, so without this
  the render would never end.
- **REQ-play-in-the-tail-ends-the-render** — A transport start after the second bar
  was handed out ends the render at once, so the forced state is given back before
  the new run, whose lane then plays the chain slot of the bar it starts on. The clip is whole when the bar was fully captured, which is all but
  the last look-ahead; inside that, `render()` rejects.
- **REQ-the-slot-load-contract** — On success the buffer lands via
  `SamplerMachine.setBuffer(slot, buf)` + `PatternStore.setSampleName(slot, name)`,
  named `<source>-<bank letter>-<bpm>bpm` (`seq-A-120bpm`, `drum-B-96bpm`). The audio is then an ordinary clip: kept on
  the device ([sample-persistence](sample-persistence.md)), carried by a project
  `.zip` ([project-export](project-export.md)), and absent from a song `.json`,
  which stores only the name (and the seq bank, so it can be re-rendered).
- **REQ-anti-click-fades-on-the-render** — `RENDER_FADE_MS = 3` fades at both crop
  edges via `buffer-dsp`'s `fadeIn`/`fadeOut`. The length never changes.
- **REQ-the-sequencer-tab-hosts-import** — The Sequencer tab's "Import into
  sampler" section holds a slot dropdown (`S1…S8 — <name | empty>`, refreshed on
  sample-meta changes, `seq-import-slot`) and a Render button (`seq-import-render`)
  with a busy state. The transport is left stopped afterwards.
- **REQ-the-drums-tab-hosts-import** (v8) — The Drums tab carries the same
  section (`drum-import-slot`, `drum-import-render`), below its per-step edit row.
  Both are built by one builder, `buildImportRow`, so the two cannot drift. While
  either source renders, **both** Render buttons are disabled, and only the
  rendering source's reads *Rendering…*. A drum bank is empty when no cell of its
  edit bank is on.
- **REQ-the-render-button-carries-a-badge** (v2) — Topic `seq.render` on
  `seq-import-render`, and topic `drum.render` on `drum-import-render`
  ([info-badges](info-badges.md)
  REQ-info-badges-show-per-control-help/REQ-seq-render-has-a-help-badge). In user
  words each says: what it does; that it **plays the bar twice and keeps the second**
  (so it looks busy for ~2 bars); the derived slot name and the stopped transport;
  and both disabled reasons.
- **REQ-one-bar-means-the-songs-bar** (v4) — The render length and crop are
  `barTicks × sixteenthDuration()` ([meter](meter.md)
  REQ-bar-exact-capture-follows-bar-ticks), so a 7/8 bank yields a 7/8 loop.

## Technical design

### Contract / public interface

```yaml
bank-render.ts:  # src/audio/recorder/bank-render.ts
  BankSource: 'seq' | 'drum'
  bankCropRange(step0Time, sixteenthS, sampleRate, firstFrame, barTicks?):  # pure
    -> { start, end }        # bar-2 window; end - start === barSamples
  BankRenderController:
    render(source: BankSource): Promise<CapturedAudio>   # rejects on re-entry / missing frame tag / short capture / outside stop
    isRendering(): boolean
    renderingSource(): BankSource | null
    onState(fn(rendering: boolean)) -> unsubscribe
    constructor(clock, node: RecorderNode, prepare: (source) => (() => void), blocked?: () => boolean)
      # prepare = Engine closure: connect the source's tap + force the preconditions;
      #           returns the restore fn (disconnect + restore)
      # blocked = refuse while the song recorder captures
import-into-sampler.ts:  # src/ui/components/import-into-sampler.ts
  buildImportRow(engine, { source, isEmpty, onContentChange }) -> HTMLElement
    # the slot dropdown + Render button + status; testids <source>-import-slot / -render
RecorderNode.firstFrame: number | null   # see audio-export.md
constants: RENDER_BARS = 2, RENDER_TAIL_MS = 350, RENDER_FADE_MS = 3
```

### Layer touchpoints & ordering

```yaml
graph: synthPan | drumOut -> bankRender RecorderNode (zero-output sink), connected for one render only
       drumBus -> drumFx -> drumOut (unity) -> preMaster
engine: Engine.init() creates the node + controller after the transport modules;
  prepare() lives in Engine so LaneMixer / private state never leaks (ADR-008/009)
ui: seq-panel / drum-panel mount buildImportRow, which calls engine.bankRender.render(source),
  then setBuffer + setSampleName; exposed via StudioApi.bankRender
```

## Scenarios (BDD)

```gherkin
Scenario: Rendered buffer has the exact bar length
  Given a seq bank with active steps and BPM b
  When the user renders it into slot S1
  Then the slot's AudioBuffer length is exactly round(240 / b * sampleRate) samples
# pinned by: tests/audio/recorder/bank-render.test.ts, e2e/render-to-sampler.spec.ts

Scenario: Crop starts exactly at the second bar boundary
  Given capture began firstFrame samples into the context timeline
  When bankCropRange maps step0Time into the captured stream
  Then start = round(step0Time * sampleRate) - firstFrame + barSamples
# pinned by: tests/audio/recorder/bank-render.test.ts

Scenario: Swing does not change the render length
  Given transport.swing > 0
  When a bank is rendered
  Then the buffer length equals the unswung bar length
# pinned by: tests/audio/recorder/bank-render.test.ts (crop math is swing-blind)

Scenario: Forced state is restored after the render (edge)
  Given the seq lane is muted and its chain lane is enabled
  When a render completes (or fails)
  Then seq mute and the chain lane are back to their pre-render state
# pinned by: tests/audio/recorder/bank-render.test.ts (prepare/restore)

Scenario: Re-entry is refused (edge)
  Given a render is in flight
  When render() is called again
  Then it rejects and the in-flight render is unaffected
# pinned by: tests/audio/recorder/bank-render.test.ts

Scenario: The render does not play a third pass's first step (regression, REQ-a-two-pass-loop-bake)
  Given a lane registered before the render, as every machine is at boot
  When a bank is rendered
  Then the lane receives exactly the steps 0 .. 2 × barTicks − 1
  And the transport is left stopped
# Bug: the render stopped the clock from its own tick listener, the last one
# registered, so every lane had already scheduled step 2 × barTicks. The crop
# excluded it, but it sounded live in the render's tail. Same cause as the song
# export's (audio-export.md REQ-the-capture-keeps-a-tail).
# pinned by: tests/audio/recorder/bank-render.test.ts

Scenario: A stop from outside aborts the render (regression, REQ-an-outside-stop-aborts-the-render)
  Given a render is in flight
  When something else stops the transport before the second bar ends
  Then render() rejects, the forced state is restored, and a new render is accepted
# pinned by: tests/audio/recorder/bank-render.test.ts

Scenario: Play in a render's tail (REQ-play-in-the-tail-ends-the-render, regression #261)
  Given a render whose second bar has played and whose tail is being captured
  When the transport is started
  Then the render finishes at once with its whole bar and restores the state once,
    before the first step of the new run
# pinned by: tests/audio/recorder/bank-render.test.ts,
#            tests/audio/recorder/bank-render-prepare.test.ts

Scenario: A drum bank renders through the drum chain only (REQ-a-drum-render-taps-the-drum-chain)
  Given a drum bank with active cells, drums off and the drum lane muted
  When the user renders it from the Drums tab into slot S2
  Then slot 2 holds exactly one bar of audio named drum-<bank>-<bpm>bpm
  And drum.on and the drum mute are back to off and muted
# pinned by: e2e/render-to-sampler.spec.ts, tests/audio/recorder/bank-render-prepare.test.ts

Scenario: The tap hears only the source being rendered (REQ-one-tap-follows-the-source)
  Given no render is running
  Then neither synthPan nor drumOut is connected to the render node
  When a drum render starts
  Then drumOut is connected and synthPan is not
  And when it ends, drumOut is disconnected again
# pinned by: tests/audio/recorder/bank-render-prepare.test.ts

Scenario: One render at a time across both tabs (REQ-the-drums-tab-hosts-import)
  Given a sequencer render is running
  Then the Drums tab's Render button is disabled and does not read Rendering…
  And the Sequencer tab's reads Rendering…
# pinned by: tests/ui/import-into-sampler.test.ts

Scenario: Import lands in the chosen slot with a derived name
  Given the user picked slot S3
  When the render completes
  Then sampler slot 3 holds the buffer and its name is seq-<bank>-<bpm>bpm
# pinned by: e2e/render-to-sampler.spec.ts

Scenario: The Render button explains itself (REQ-the-render-button-carries-a-badge)
  Given the info badges are on and the Sequencer tab is open
  When the user clicks the badge on the Render button
  Then the modal says what the import does and why the bar plays twice
# pinned by: tests/ui/help-content.test.ts (both topics' copy), e2e/onboarding.spec.ts
```

## Tests & verification

- Unit: `tests/audio/recorder/bank-render.test.ts`, `bank-render-prepare.test.ts`,
  `tests/ui/import-into-sampler.test.ts`, `tests/ui/help-content.test.ts`
  — `npm test`. E2E: `e2e/render-to-sampler.spec.ts` (real graph; exact sample
  count via `window.__synth`).
- By ear: a drum render of a bank with the drum reverb on loops without a seam
  and sounds like the bank played live.

## Open questions / future

- **Micro-timed edge cells can be clipped.** A first cell nudged early (or a last
  nudged late, [step-settings](step-settings.md) REQ-a-step-carries-a-micro-offset)
  falls outside the crop. Following them would make the length depend on content,
  which REQ-the-rendered-buffer-has-exact-length forbids. Nudge interior cells.
- **Rendering the sampler's own bank** would need the slot being written to be
  excluded from the bank it plays, or a render can sample itself.
