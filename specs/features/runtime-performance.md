# Runtime performance

```yaml
id: runtime-performance
status: implemented
version: 16
owner: core
related:
  - architecture
  - performance-mode
  - voice-render-cost    # the same idea for the voice graph
  - ladder-filter
  - effects
  - motion-sequencer
  - session-autosave
  - step-settings
  - song-mode
  - transport            # REQ-visibility-gating-is-for-pixels-not-sound — the worker-timer guarantee it generalises
  - oscillators          # REQ-immutable-artefacts-are-shared — the PWM duty bank, the worked example
  - lazy-load-failure    # REQ-boot-cost-matches-the-request — what a deferred surface says when its load fails
  - scratch              # REQ-no-work-for-offscreen-dom — a hidden tab counts as off screen
source:
  - src/state/params.ts
  - src/state/song.ts
  - src/state/demos-index.json
  - src/audio/effects/reverb.ts
  - src/audio/effects/dirt.ts
  - src/dsp/drive-curve.ts
  - src/audio/oscillator.ts                 # REQ-immutable-artefacts-are-shared — the PWM duty bank, per-entry
  - src/audio/transport/drum-machine.ts
  - src/audio/transport/motion-machine.ts
  - src/audio/transport/motion-curve.ts
  - src/audio/transport/performance.ts
  - src/audio/transport/tick-timer.ts        # the worker-backed wakeup REQ-visibility-gating-is-for-pixels-not-sound mandates
  - src/ui/components/knob.ts
  - src/ui/components/step-settings.ts
  - src/ui/components/strip.ts             # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/eq-graph.ts          # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/floating-window.ts   # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/resize-handle.ts     # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/scratch-graph.ts     # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/playhead-ruler.ts    # REQ-a-drag-follows-only-its-own-pointer
  - src/ui/components/pointer-drag.ts      # REQ-a-drag-follows-only-its-own-pointer — is the drag still live?
  - src/ui/panels/step-panel-scaffold.ts
  - src/ui/components/visibility-gate.ts   # VisibilityGate: a hidden panel does no playhead work
  - src/ui/shell/pattern-row.ts             # REQ-no-work-for-offscreen-dom — one gate per machine tab
  - src/ui/shell/header.ts                  # REQ-boot-cost-matches-the-request — the preset manager loads on click
  - src/main.ts                             # REQ-the-start-is-one-chunk — what it imports is the start
  - src/boot/warm.ts                        # REQ-boot-cost-matches-the-request — the idle warms
  - scripts/lib/boot-chunk.mjs              # REQ-the-start-is-one-chunk
  - scripts/check-bundle.mjs                # the gate
  - src/ui/panels/deferred-panel.ts         # REQ-a-hidden-panel-is-built-after-boot
  - src/ui/onboarding/index.ts              # REQ-boot-cost-matches-the-request — the synchronous facade
  - src/ui/onboarding/onboarding-impl.ts    # REQ-boot-cost-matches-the-request — the lazy body behind it
  - src/ui/components/about-button.ts       # REQ-boot-cost-matches-the-request — eager factory, lazy modal body
  - src/state/debug-sources.ts              # REQ-boot-cost-matches-the-request — late-bound rows, so the
                                            #         boot never imports the modal
  - src/ui/styles/modal.module.css          # REQ-no-viewport-scaled-compositing-on-hot-surfaces — the shared .backdrop
  - src/ui/styles/tour.module.css           # REQ-no-viewport-scaled-compositing-on-hot-surfaces — the tour's centred steps
  - scripts/clean-demos.ts
  - public/worklets/ladder-filter.js
```

The app-wide **cost contract**: the rules every feature obeys so the synth boots fast
and keeps the main thread out of the audio callback's way. Distinct from
[`performance-mode.md`](performance-mode.md), which is the user-facing quality *setting*
(how much cost the device opts into), and from [`performance.md`](performance.md), the
live DJ-FX module — three unrelated things sharing a word.

## Background / Why

This is a single-threaded audio app: the transport scheduler, every UI repaint and
every param write share one main thread with the `AudioContext`'s control path, and a
main-thread stall shows up as an audible glitch. Individual features were each locally
reasonable, but the costs compounded — boot parsed 835 kB of demo JSON and generated
2.65 M reverb-IR samples before the first frame; the motion sequencer's 60 fps writes
re-armed the autosave debounce so hard it **never fired**; nine stray `window`
pointer-move handlers ran on every mouse move anywhere on the page.

Each of those is an instance of a rule that was never written down. This spec writes
them down once, so the per-feature specs can reference it instead of restating it, and
so a reviewer has something concrete to hold a new feature against.

## Requirements

- **REQ-boot-cost-matches-the-request** — **Boot cost is proportional to what
  the user asked for.** Nothing whose size scales with *content* may be
  downloaded, parsed or generated eagerly at boot when the user will use at most
  one of it, and **a surface reached only by a deliberate click is loaded by that
  click** (`import()` at its trigger). Applies to bundle payload and to
  synchronous CPU alike. The rule is about *reachability, not size*: a small
  module on a click path is fine to defer, and the engine and the controls that
  can be on screen at boot are not deferrable at all. A panel behind a tab is
  (REQ-a-hidden-panel-is-built-after-boot).

  **This REQ does not list the deferred surfaces.** Each one's own spec names its
  trigger (e.g. [flanger](flanger.md) REQ-the-flanger-loads-on-first-use,
  [delay-types](delay-types.md) REQ-the-other-types-load-on-first-use,
  [webrtc-sync](webrtc-sync.md) REQ-the-wifi-transport-loads-at-pairing), and the
  catalogue is code: `tests/ui/lazy-load-failure.test.ts`'s `TRIGGERS` / `EXEMPT`
  tables ([lazy-load-failure](lazy-load-failure.md)) and `boot/warm.ts`'s
  `warmDeferred` list. A new deferred surface adds itself there, not here, and is
  built the way REQ-a-deferred-surface-keeps-its-edges says.

  **The gate is `npm run build` + `npm run check:bundle`:** the JavaScript
  `dist/index.html` loads stays under 540 kB, and `scripts/check-bundle.mjs` (which
  prints the headroom) fails past it, naming the largest sources from the sourcemaps
  (`--why` lists them on a pass too). CI's `build` job runs both.

- **REQ-the-start-is-one-chunk** — **Everything the start needs is in one chunk**:
  every module `src/main.ts` reaches over static imports. `bootChunkGroup`
  (`scripts/lib/boot-chunk.mjs`) says so to the bundler. Left to itself, rolldown puts
  a module the start shares with lazy code in a file of its own unless a heuristic
  merges it back, so one more lazy panel took the start from 30 files to 65. A lazy
  chunk may therefore import anything the start holds, at no cost to either.
  `check:bundle` fails when the page loads more scripts than the entry and this chunk.

- **REQ-a-hidden-panel-is-built-after-boot** — **The Drums, Sampler and Motion panels
  are built after the page is up**, since none of these tabs can be in front at boot
  (`deferPanel`, `ui/panels/deferred-panel.ts`):
  - It is built **once, in idle time right after boot**, one panel per idle turn. Not
    on the first tap: building a panel takes long enough to hold up a frame, and by
    then the transport may be running. A tab opened sooner builds it at once.
  - Nothing may depend on a hidden panel existing. A panel reads the present state when
    it is built, and what one does while hidden is done for it until then: its lane's
    edit bank keeps following the song
    ([banks](banks.md) REQ-follow-tracks-the-play-bank), and Delete falls through. What
    reaches a panel from outside builds it first (`DeferredPanel.build`): a drum-kit file
    dropped early ([drum-kits](drum-kits.md) REQ-every-door-knows-a-kit-file).
  - A failed idle load is silent; the showing that needs the panel reports it, with
    Retry ([lazy-load-failure](lazy-load-failure.md)).

- **REQ-a-deferred-surface-keeps-its-edges** — **A deferral holds only if no edge
  pulls the body back into the boot set**, and the patterns that keep it so:
  - **A synchronous facade over a lazy body** is the pattern wherever callers
    already hold the surface at boot (`Onboarding`, `WifiSyncTransport`): commands
    start the load internally, readers answer from facade-held state, and the
    facade **memoizes its import promise** when resolving it constructs state (two
    triggers must not build two bodies). Plain on-demand modals may re-`import()`.
  - **A button factory lives apart from the body it opens**, or importing the
    factory eagerly pulls the body back in (`about-button.ts` / `about-modal.ts`;
    the boot's own setters live in `state/debug-sources.ts` for the same
    reason). Every edge to the body has to go.
  - **Deferring makes a load fallible, and the trigger pays for it**: a trigger is
    not finished until it handles the rejection
    ([lazy-load-failure](lazy-load-failure.md)). A *warm* swallows its error,
    because it is not a gesture; a deferred surface reachable offline is warmed on
    idle ([pwa-install](pwa-install.md) REQ-deferred-chunks-are-warmed-on-idle).
  - **A warm names the deferred chunk itself**, never a module the boot chunk already
    holds: an `import()` of one fetches nothing and the build warns
    `INEFFECTIVE_DYNAMIC_IMPORT`. When the boot chunk holds the module and only part of
    it is deferred, the warm calls that module's own loader (`warmKnobSlide`,
    [knob-pager](knob-pager.md) REQ-a-page-turn-slides).

- **REQ-a-deferred-body-shares-no-boot-module** — **A boot read lives apart from the
  body.** What boot asks of a deferred module goes in a tiny module the body re-exports
  (`song-link-hash.ts`, `empty-play-pref.ts`), since a module both sides import lands
  whole in the boot chunk.

- **REQ-immutable-artefacts-are-shared** — **Expensive immutable artefacts are
  shared, not rebuilt per instance.** An artefact that is a pure function of its
  inputs and immutable in use (an `AudioBuffer` handed to a `ConvolverNode`, a
  `WaveShaperNode` curve) is cached by those inputs and shared across every
  consumer. The three FX chains share one IR bank.

  **Sharing is half the rule; the other half is *when***. Where such artefacts
  form a **bank** — a set indexed by a discrete control — the entry is built **on
  first use of that index**, never the bank on first use of any index. `reverb.ts`'s
  `irFor` is the reference: five IR durations exist, and only the size actually
  selected is ever generated.

  A bank built eagerly charges every patch for the whole index space, scaled by
  a control's *resolution* rather than by what the player touched (the PWM duty
  bank, [`oscillators.md`](oscillators.md) REQ-a-wave-bank-entry-is-built-on-first-use).
  The cost is **native** memory, which no JS heap snapshot shows — a tab's total
  memory is the only place it appears — and a bank built wholly on a mid-session
  gesture escapes both REQ-boot-cost-matches-the-request and
  REQ-no-allocation-in-a-hot-loop, which is why it has its own rule.

  **Building lazily is the whole of the rule — nothing is released again.** Once a
  shared artefact exists it is kept for the session, because reacquiring it is
  synchronous main-thread work: a `ConvolverNode` kernel costs 7.7–42 ms to
  rebuild, which is an audible glitch if it lands on a user gesture mid-song.
  [ADR-018](../decisions/adr-018-audio-graph-memory-is-committed-not-reclaimed.md)
  records that trade — a bypassed effect gives back its CPU
  ([ADR-012](../decisions/adr-012-true-bypass-disconnects.md), after one bounded
  drain — [effects](effects.md) REQ-a-bypassed-effect-drains-before-disconnect),
  not its memory — and the measurement rule beside it: isolated micro-benchmarks,
  never working-set deltas on the running app.

- **REQ-global-listeners-live-only-for-a-gesture** — **Global input listeners
  exist only for the duration of a gesture.** A component MUST NOT hold a
  `window`/`document` `pointermove` listener at rest. Attach on `pointerdown`,
  detach on `pointerup`/`pointercancel` and in `destroy()`.
  `Knob.onPointerDown`/`detachDragListeners` is the reference implementation;
  see [`add-a-ui-component.md`](../recipes/add-a-ui-component.md). Low-frequency
  global listeners (`keydown`, `click`, `visibilitychange`, `resize`) are
  exempt.

- **REQ-a-drag-follows-only-its-own-pointer** (v13) — **A drag listens to the
  pointer that started it and no other.** A `window` listener attached for a
  gesture (REQ-global-listeners-live-only-for-a-gesture) hears every pointer on
  the page, so the control records the starting `pointerId`. It ignores
  `pointermove`, `pointerup` and `pointercancel` from any other pointer, and a
  further `pointerdown` while the stroke is live (on a `Knob` that finger makes
  the drag fine, and moves nothing: [knob-drag](knob-drag.md)
  REQ-a-second-finger-makes-the-drag-fine). This applies to `Knob`,
  `Strip`, the EQ graph, the step-settings slider, a floating window's title bar,
  the resize grip, the scratch graph and the playhead ruler. Without the filter, on a
  touch screen, a second finger playing the keyboard or holding another knob
  either drove the first knob to its own Y or ended the first finger's drag when
  it lifted. A control knows a stroke is still live because the starting
  pointer still holds pointer capture on it. If a new pointer arrives and the
  old one has lost capture, its `pointerup` was lost (an OS gesture, an app
  switch with no `pointercancel`), and the new pointer takes the control over.
  Without that check, a single lost `pointerup` would leave the control
  ignoring every later touch. A *tap* has the same rule from the other side:
  [touch-press](touch-press.md) REQ-a-tap-lands-while-other-fingers-hold.

- **REQ-no-work-for-offscreen-dom** — **No work for DOM that is not on screen.**
  `TabContainer` hides inactive panels with a class, so they stay live and
  subscribed. Any per-tick or per-bar repaint MUST be gated on visibility
  (`TabContainer.isVisible` via the panel's `VisibilityGate`) and MUST re-sync
  once on reveal, so a revealed panel shows the current state immediately rather
  than a stale one. The rule governs **repaints only** — see
  REQ-visibility-gating-is-for-pixels-not-sound for the loops it must never be
  applied to.

  A **folded** section, or a tab that is not showing, counts as off screen. The
  sample studio's scratch graph ([scratch](scratch.md)
  REQ-the-preview-lane-remaps-cached-peaks) re-derives its source peaks from the
  selection, which a crop drag would otherwise pay for on every pointermove with
  another tab showing; it is gated on the Scratch tab being active and re-synced
  when the tab is picked.

- **REQ-automation-is-not-an-edit** — **Automation is not an edit.** A param
  write made by the machine (motion-sequencer automation, a Tape Stop pitch
  ramp), or by a gesture that always goes back (the XY Pad), MUST fire the
  per-param listeners — knobs and the XY pad still track it — but MUST NOT reach
  `ParamBus.onChange`. That signal means "the user changed the sound", and it
  drives the autosave debounce and the preset dirty marker. Such a writer is a
  holder ([param-holds](param-holds.md) REQ-a-hold-is-not-an-edit).

- **REQ-no-allocation-in-a-hot-loop** — **No allocation in a per-frame or
  per-sample loop.** Loops that run at frame rate (`MotionMachine.frame`) or
  sample rate (worklet `process`) allocate nothing per iteration: hoist derived
  values out, cache pure derivations keyed by the state that produces them, and
  invalidate from the store's existing change streams.

  Where a helper's natural signature is to *return* a small record, the frame path gets
  a **fill-a-caller's-holder twin** beside it rather than a rewrite of the shared one:
  `motionAxesFor` → `motionAxesInto`, `valueAt` → `valueAtInto`, `XyPadStore.get` →
  `readAssignInto`. The returning form stays the default for every non-hot caller,
  because a shared mutable holder is a real aliasing hazard and worth paying an
  allocation to avoid **everywhere it is not measured to matter**. This is the same
  pattern `motionAxesMatch` already established as the non-allocating twin of
  `motionAxesFor`.

  The bar is the *loop*, not the object count. Frame and sample loops are held to zero
  because they are unbounded in time — the cost is per-iteration forever. A per-tick
  path (a 16th note, ~8 Hz) is **not** covered: `stepHits` allocates its sub-hit records
  per active lane per tick and is deliberately left alone, because the API change would
  push a shared mutable buffer through the one piece of hit math the sequencer, drum
  machine and sampler are required to agree on.

- **REQ-layout-reads-precede-writes** — (v11) **A loop that measures and
  positions many elements does all of its reading before any of its writing.**

  Layout is invalidated lazily: a style write marks it dirty, and the next
  `getBoundingClientRect()` / `offsetWidth` / `clientHeight` forces the engine to
  recompute it *synchronously* before it can answer. So a loop shaped
  `read a; write a; read b; write b; …` pays **one forced reflow per
  iteration**, where `read all; write all` pays one for the whole loop. The two
  loops produce identical output — this is purely about the order.

  The instance that motivated it is `InfoBadges.position()`, which repositions
  **86** badges against their anchors from a capturing `scroll` listener. The
  interleaved form cost **0.330 ms per frame**; split, **0.135 ms** — 2.4×,
  measured in real Chromium over 11 paired reps (t=23). Against a 16.7 ms frame
  that is 2.0% → 0.8%, and it scales with the badge count and with how slow the
  device is.

  **jsdom cannot see this**, having no layout engine — which is why the unit
  test asserts the *order* of reads and writes rather than a duration, and why
  the cost was measured in a real browser instead. A test for this needs at
  least two elements: with one, interleaved and split are the same sequence.

  The related rule for a **drag** is *measure once per gesture, not once per
  move*: a rect that cannot change during the stroke is read on `pointerdown`
  and reused (`eq-graph.ts`, `step-settings.ts`, `resize-handle.ts` all say so
  in as many words). Same principle, different cadence.

- **REQ-dom-writes-are-guarded-on-what-is-rendered** — **DOM writes are guarded
  on the rendered representation.** A repaint driven by a continuous value
  compares what it is about to *write* (a rounded angle, a formatted string)
  against the last written value and skips the unchanged ones — guarding each
  write independently so the DOM never lags the latest value. `Scope.mirrorPeak`
  and `StepButton.setViz` are the reference implementations.

- **REQ-a-worklet-optimisation-is-bit-exact** — **A worklet optimisation is
  bit-exact or it is a sound change.** Rewrites of per-sample DSP for speed MUST
  produce identical output for identical input (same operands, same order) and
  be pinned by an equivalence test. Anything that alters the output is a sound
  change and needs its own spec + ADR-010 justification.

  "Identical output" is judged **at the output**, not at every intermediate: an
  identity that is exact in real arithmetic but rounds differently in the last
  double bit is bit-exact here if no sample rounds differently once stored as
  float32. A double's last bit is ~2e-16 relative and a float32 ULP is ~6e-8, so
  there are eight orders of margin — but that is an argument for *checking*
  against the frozen vectors, never for assuming.

  **And it MUST be measured in situ.** A microbenchmark of the operation
  alone is not evidence, because in isolation the call is the critical path
  while in the real loop it overlaps with the surrounding work. Measured against
  the whole `process()`, in a **paired** A/B (interleaved reps, judged on the
  consistency of the sign, not on a difference of minima), because this machine's
  run-to-run spread routinely exceeds the effect.

  Three worked examples, all from the same afternoon, all of which a
  microbenchmark got wrong:

  | change | isolated | in situ | verdict |
  | --- | --- | --- | --- |
  | ladder filter: hoist the `shape` scan under `model === 1` | 176 ns/scan ⇒ 0.05% of a core | — | below the floor; **not worth the edit** |
  | ladder filter: `pow(2,x)` → `exp(x·ln2)` | 4.8× faster | **8/15 reps, t=0.3** | a coin flip; **discarded** |
  | compressor: `pow(10,y)` → `exp(y·k)` and `log10` → `log` | said `log10` was *faster* | **11/11 reps, t=34, 61% of the processor** | **taken** |

  GROWL's per-sample path is heavy (four saturators in a recurrence), so its
  *single* cheaper call hides in the shadow of work already in flight; replacing the
  whole pow-and-exp chain with one table read (ladder-filter.md
  REQ-the-cutoff-coefficient-is-a-table) does not hide. The compressor's
  is light, so the same call really is the critical path there. That difference
  is invisible from outside the loop, which is the whole reason for the rule.

- **REQ-visibility-gating-is-for-pixels-not-sound** — **Visibility gating is for
  pixels, not for sound**. A loop that only *draws* SHOULD stop while the
  document is hidden (`Scope` is the reference: it pauses its redraw on
  `visibilitychange`). A loop that changes **what is heard** MUST NOT — and
  therefore MUST NOT be driven by `requestAnimationFrame` alone, because
  browsers suspend rAF entirely for a hidden document. Such a loop drives itself
  from the worker-backed `TickTimer` (`audio/transport/tick-timer.ts`) while
  `document.hidden`, at the same rate it uses when visible; rAF may drive it
  only while visible, for the vsync alignment the knobs get for free. This is
  the same guarantee [`transport.md`](transport.md) REQ-the-wakeup-timer-is-off-the-main-thread gives the clock,
  generalised: the transport survived backgrounding while the motion sequencer —
  the one machine on a bare rAF loop — froze mid-sweep and left its params stuck
  until the tab came back. Deactivating on hide is doubly wrong for an
  automation loop: it would also have to decide what to do with the values it
  wrote, and restoring them is an audible jump. Gesture-scoped ramps (Tape Stop,
  the XY pad's spring-back) are exempt — they last well under a second with the
  user watching.

  A draw-only loop SHOULD also stop arming frames while what it would draw cannot
  change, and wake on whatever would change it: a live `requestAnimationFrame`
  chain is a main-thread frame every vsync even when each one repaints the same
  pixels, and every such frame restyles any running CSS animation, composited or
  not. `Scope` is the reference again ([scope-health](scope-health.md)
  REQ-a-scope-with-nothing-to-show-sleeps).

  A draw-only loop MAY hold a **low-frequency, visibility-gated watchdog** that
  proves it is still painting and restarts it if not — `Scope` is again the reference
  ([scope-health](scope-health.md) REQ-a-watchdog-restarts-a-stalled-loop). "Stop while hidden" is a rule about doing *work*,
  not about forgetting how to come back: a supervisor that returns on its first line
  while `document.hidden` does no work either, and stopping without one is how that
  panel twice ended up dead for the life of the page. The watchdog must be
  low-frequency (~1 Hz), allocate nothing, read no layout, and die with its component.

- **REQ-no-viewport-scaled-compositing-on-hot-surfaces** — **No compositing
  effect whose cost scales with the viewport may sit on a persistent overlay**.
  A `backdrop-filter` on a full-screen, long-lived element makes the
  compositor re-render the whole viewport every frame for as long as it is
  mounted. Unlike every other rule here, that cost is **independent of what the
  overlay contains and of whether anything beneath it changed** — so it cannot
  be gated away by REQ-no-work-for-offscreen-dom's visibility rule or reduced by
  making the overlay's own contents cheaper.

  Measured on the shared modal backdrop, with a demo playing: **60 → 34 fps** under GPU
  compositing (103 of 138 frames over the 24 ms budget) and **60 → 4.5 fps** under
  software rasterization. A bare `<div>` carrying only
  `position: fixed; inset: 0; backdrop-filter: blur(2px)`, with no modal code loaded at
  all, reproduces it exactly; disabling every CSS animation and stopping the transport
  do not help. One declaration in `modal.module.css` was inherited by every `Modal`
  (confirms, preset manager, export, record-sound, WiFi pair), the About and AI-prompt
  modals and the start screen, with a second copy on the tour's centred steps — so the
  whole instrument ran at a third of its frame rate whenever any dialog was open, which
  is when the Debug panel's own cost gates (see [`debug-panel.md`](debug-panel.md)
  REQ-debug-refreshes-while-expanded/REQ-debug-refresh-is-tiered-by-row-cost) were being carefully paid for elsewhere in the same modal.

  The dim alone (`rgba(8, 6, 3, 0.82)`) is what separates the card from the faceplate;
  a 2 px blur behind 82 % opacity was buying almost no visible difference for that
  price. An overlay that genuinely needs one must be small, or transient and
  gesture-scoped — not the full viewport for as long as a dialog is open.

## Technical design

### Contract / public interface

```ts
// state/params.ts — REQ-automation-is-not-an-edit. Per-param listeners still fire; onChange does not.
ParamBus.withoutChangeSignal(fn: () => void): void

// ui/panels/step-panel-scaffold.ts — REQ-no-work-for-offscreen-dom. One per machine panel.
class VisibilityGate {
  readonly shown: boolean;
  set(visible: boolean): void;     // driven by TabContainer.onViewChange
  whenShown(fn: () => void): () => void;  // re-sync hook, fires on hidden -> shown
}
```

`withoutChangeSignal` re-entrantly brackets the existing `suppressChange` counter that
`ParamBus.restore`/`resetDefaults` already use for bulk applies — the same idea ("this
is not a user edit"), now reachable by the audio layer. Callers on a per-frame path
pass a **pre-bound** closure rather than an inline arrow (REQ-no-allocation-in-a-hot-loop).

### Layer touchpoints & ordering

| Rule | Enforced at |
|---|---|
| REQ-boot-cost-matches-the-request | `state/song.ts` (`?url` demo glob + build-time index), `audio/effects/reverb.ts`, `ui/onboarding/index.ts` (facade → `onboarding-impl.ts`), `ui/components/about-button.ts` (→ `about-modal.ts`), `state/debug-sources.ts`, `boot/warm.ts` (idle warms); the rejection report is `lazy-load-failure.md` |
| REQ-the-start-is-one-chunk | `scripts/lib/boot-chunk.mjs` (used by `vite.config.ts`), `scripts/check-bundle.mjs` |
| REQ-a-hidden-panel-is-built-after-boot | `ui/panels/deferred-panel.ts`, `ui/shell/pattern-row.ts`; `ui/onboarding/info-badges.ts` pins a late panel's badges |
| REQ-immutable-artefacts-are-shared | `audio/effects/reverb.ts` (IR bank), `audio/effects/dirt.ts` + `audio/transport/drum-machine.ts` (drive curves), `audio/oscillator.ts` (the PWM duty bank — per entry, v5) |
| REQ-global-listeners-live-only-for-a-gesture | `ui/components/step-settings.ts`, `knob.ts`, `strip.ts`, `floating-window.ts` |
| REQ-no-work-for-offscreen-dom | `ui/panels/step-panel-scaffold.ts` (`wirePlayhead`), the four machine panels, `ui/shell/pattern-row.ts` |
| REQ-automation-is-not-an-edit | `state/params.ts`, `state/param-holds.ts`, `audio/transport/motion-machine.ts`, `audio/transport/performance.ts`, `ui/components/xy-pad.ts` |
| REQ-no-allocation-in-a-hot-loop | `audio/transport/motion-machine.ts`, `audio/transport/motion-curve.ts` (`valueAtInto`), `state/xy-effective.ts` (`motionAxesInto`/`motionAxesMatch`), `state/xy-pad.ts` (`readAssignInto`) |
| REQ-dom-writes-are-guarded-on-what-is-rendered | `ui/components/knob.ts` |
| REQ-a-worklet-optimisation-is-bit-exact | `public/worklets/*.js` |
| REQ-visibility-gating-is-for-pixels-not-sound | `audio/transport/motion-machine.ts` (worker timer while hidden), `ui/components/scope.ts` (pauses while hidden, + a visible-only 1 Hz liveness watchdog) |
| REQ-no-viewport-scaled-compositing-on-hot-surfaces | `ui/styles/modal.module.css` (`.backdrop`), `ui/styles/tour.module.css` (`.centered`) — pinned repo-wide by `tests/ui/overlay-cost.test.ts` |

The `VisibilityGate` is created by each panel builder and returned on its
`MachinePanel`; `buildPatternRow` wires every gate from one `tabs.onViewChange`, which
already fires on both tab switches and folds. A deferred panel's gate is its host's
until it is built. The others are built *before* the
`TabContainer` exists, so the gate starts `shown` and is corrected on the first view
change — a panel can never be stuck dark.

## Scenarios (BDD)

```gherkin
Scenario: automation does not starve the session autosave
  Given the motion sequencer is enabled in slide mode with anchors
  And the transport is playing
  When the motion machine writes its params every frame
  Then ParamBus.onChange does not fire for those writes
  And the autosave debounce elapses and the session is written
  And the header preset selector stays clean (no dirty marker)
# pinned by: tests/state/session-autosave.test.ts, tests/audio/transport/motion-machine.test.ts

Scenario: a slider holds no global listener at rest
  Given the per-step settings editor is mounted
  When no pointer gesture is in progress
  Then no pointermove listener is registered on window by it
  And a pointerdown on the slider track attaches one, released on pointerup
# pinned by: tests/ui/step-settings.test.ts

Scenario: a hidden panel does no per-tick repaint
  Given the Drum Machine tab is not the active tab
  And the transport is playing
  Then the drum grid's playhead highlight is not updated on each tick
  When the Drum Machine tab is revealed
  Then the playhead shows the current step immediately
# pinned by: tests/ui/step-panel-scaffold.test.ts, e2e/patterns.spec.ts

Scenario: the Sampler panel is built in idle time after boot (REQ-a-hidden-panel-is-built-after-boot)
  Given a page that has just started, on the Arpeggiator tab
  When the browser is idle
  Then the Sampler panel is built once, hidden, and opening its tab shows it at once
# pinned by: tests/ui/deferred-panel.test.ts

Scenario: a tab opened before its panel is built (REQ-a-hidden-panel-is-built-after-boot)
  Given the Sampler panel is not built yet
  When the player opens the Sampler tab
  Then the panel is built at once, and the idle build does not make a second one
  And if its code will not load, a toast says so and Retry builds it
# pinned by: tests/ui/deferred-panel.test.ts

Scenario: the song moves on before the panel is there (REQ-a-hidden-panel-is-built-after-boot)
  Given the Sampler panel is not built yet and its lane is chained A,B
  When the arrangement moves to bank B
  Then the sampler's edit bank is B, as its bank bar would have made it
# pinned by: tests/ui/step-panel-scaffold.test.ts

Scenario: lazy code shares modules with the start (REQ-the-start-is-one-chunk)
  Given a lazy panel that imports knobs, switches and the pattern store
  When the app is built
  Then dist/index.html loads two scripts, and the shared modules are in the second
# pinned by: tests/scripts/boot-chunk.test.ts, npm run check:bundle (CI build job)

Scenario: the reverb IR bank is shared and lazily built
  Given three FX chains each own a Reverb
  When the engine is constructed
  Then only the default IR duration has been generated, once, for all three
  When a reverb size is selected for the first time
  Then that IR is generated once and reused by every reverb thereafter
# pinned by: tests/audio/effects/reverb.test.ts

Scenario: a bank of artefacts is built per entry, not whole (REQ-immutable-artefacts-are-shared, v5, regression)
  Given no pulse width has been used yet
  When one width is selected
  Then exactly one PeriodicWave is built, not the whole duty bank
  # 128 entries x ~670 KB of native memory is ~86 MB, invisible to a heap snapshot
# pinned by: tests/audio/oscillator-pwm.test.ts

Scenario: an audio-affecting loop survives a hidden document (REQ-visibility-gating-is-for-pixels-not-sound, regression)
  Given the motion sequencer is enabled with anchors and the transport is playing
  When the document becomes hidden and rAF stops being delivered
  Then the loop is driven by the worker-backed timer at the same perf-tier fps
  And the automated params keep moving
  And no baseline is restored (nothing is deactivated)
  When the document becomes visible again
  Then the timer stops and rAF drives the loop again
# pinned by: tests/audio/transport/motion-machine.test.ts, e2e/motion.spec.ts

Scenario: the onboarding facade answers before its body is loaded
  Given a fresh page where nothing has started the tour or the badges
  When the header reads isInfoBadgesActive() and shouldAutoLaunch()
  Then both answer synchronously
  And no onboarding-impl module has been imported
# pinned by: tests/ui/onboarding-facade.test.ts

Scenario: two badge triggers share one lazily-loaded body
  Given the onboarding body has not loaded yet
  When the ⓘ button and the ? key both toggle the badges before it resolves
  Then exactly one InfoBadges instance is constructed
  And every onInfoBadgesChange subscriber sees each resulting state
# pinned by: tests/ui/onboarding-facade.test.ts

Scenario: opening About twice while the body loads builds one modal
  Given the About modal body has not loaded yet
  When the button is clicked twice before the import resolves
  Then one backdrop is created and appended
# pinned by: tests/ui/about.test.ts

Scenario: a deferred surface whose import rejects reports instead of doing nothing (v6, REQ-boot-cost-matches-the-request)
  Given a trigger whose import() rejects (offline, chunk never cached)
  When the user activates it
  Then a toast names the surface and offers Retry
  And a memoizing trigger has dropped its cached rejection, so Retry can succeed
# pinned by: tests/ui/lazy-load-failure.test.ts
#            (behaviour spec'd in full at lazy-load-failure.md)

Scenario: a second finger does not steal a drag (v13, REQ-a-drag-follows-only-its-own-pointer, regression)
  Given one finger dragging a knob, strip, EQ band, step-settings slider, window, resize grip
        or scratch point
  When a second finger moves elsewhere on the page and then lifts
  Then the control's value follows only the first finger, and its drag is still live
  And if the first finger's pointerup was lost (its capture gone), the next touch drives the control
# pinned by: tests/ui/knob.test.ts, tests/ui/strip.test.ts, tests/ui/eq-graph.test.ts,
#            tests/ui/step-settings.test.ts, tests/ui/floating-window.test.ts,
#            tests/ui/resize-handle.test.ts, tests/ui/scratch-graph.test.ts

Scenario: an open dialog does not cost the app its frame rate (REQ-no-viewport-scaled-compositing-on-hot-surfaces, regression)
  Given the transport is playing
  When the About modal — or any other Modal, the tour's centred step, or the
    start screen — is open over the faceplate
  Then no overlay in the app declares a backdrop-filter
  And the app holds its frame rate for as long as the overlay is mounted
# pinned by: tests/ui/overlay-cost.test.ts

Scenario: a worklet speed rewrite changes no samples
  Given a block of noisy input and a swept cutoff
  When it is processed by the optimised recurrence
  Then every output sample is bit-identical to the reference recurrence
# pinned by: tests/audio/ladder-filter-worklet.test.ts
```

## Tests & verification

- Unit: `tests/state/session-autosave.test.ts`, `tests/audio/ladder-filter-worklet.test.ts`,
  `tests/audio/effects/reverb.test.ts`, `tests/ui/step-settings.test.ts`,
  `tests/audio/transport/motion-machine.test.ts` (REQ-visibility-gating-is-for-pixels-not-sound's driver swap),
  `tests/ui/onboarding-facade.test.ts` + `tests/ui/about.test.ts` (REQ-boot-cost-matches-the-request's lazy
  surfaces), `tests/ui/overlay-cost.test.ts` (REQ-no-viewport-scaled-compositing-on-hot-surfaces's drift pin) — `npm test`
- E2E: `e2e/session.spec.ts`, `e2e/motion.spec.ts`, `e2e/patterns.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`
- Audio-thread cost: `npm run bench:perf` (`scripts/perf-bench.mjs`). Twelve fixed
  scenarios (idle, held notes, all synth FX, the heavy per-voice path, three demos — the
  third the first with motion on, so the motion frame loop is measured —
  the weak tier, the window resizing across the layout breakpoints), each repeated, read from Blink's `webaudio` trace: load per
  render callback (mean, p95, max), the worst 128-frame block against its budget,
  plus main-thread busy %, style recalcs, and main-thread frames and displayed
  frames per second from the same trace (never a rAF counter in the page, which
  would itself be the idle frame it measures). `--name` saves a run under
  `bench/`, `--compare a b` diffs two, and `--set id=value` writes a param under every
  scenario's own (one filter model's cost: `--only "8 voices" --set filter.model=2`). No web API reports render load, which is
  why this goes through tracing; compare runs from one machine.
- Boot payload: `npm run build && npm run check:bundle` prints what the start loads
  and its headroom; `-- --why` lists its 40 largest sources, which is where a hunt
  starts.
- Profiling: a DevTools Performance trace of boot (REQ-boot-cost-matches-the-request/REQ-immutable-artefacts-are-shared) and a 10 s trace of a
  motion-heavy demo playing (REQ-automation-is-not-an-edit/REQ-no-allocation-in-a-hot-loop/REQ-dom-writes-are-guarded-on-what-is-rendered — watch the GC sawtooth).
- REQ-no-viewport-scaled-compositing-on-hot-surfaces is a *frame-rate* rule that its unit test can only pin by proxy (the absence
  of the declaration). To measure it for real, sample `requestAnimationFrame` deltas
  over a few seconds with a demo playing, first with nothing open and then with a
  dialog open, and compare the count of frames over 24 ms. Run it **headed** —
  headless Chromium rasterizes on the CPU and overstates any compositing cost by
  roughly an order of magnitude.
