# Decisions — Architecture Decision Records

`decisions/` records the **why** behind cross-cutting architectural choices — and,
crucially, *which alternatives were rejected and the trade-off accepted* — so a
deliberate constraint isn't mistaken for an accident. Each ADR is one short,
immutable record structured **Context → Decision → Alternatives → Consequences**
(see [`../README.md`](../README.md) → "Decisions (ADRs)").

ADRs are **append-only**: to change a decision, write a *new* ADR that supersedes
the old one rather than rewriting it. An ADR's `status` is its own lifecycle —
`proposed | accepted | superseded by adr-XXX | deprecated` — not the
`draft | active | implemented` of a feature spec.

## Index

| ADR | Title | Status |
| --- | ----- | ------ |
| [000](adr-000-spec-driven-development.md) | Spec-Driven Development as the working method | accepted |
| [001](adr-001-parambus-over-redux.md) | `ParamBus` over a state framework (Redux/Zustand) | accepted |
| [002](adr-002-audioworklet-compressor.md) | A custom AudioWorklet compressor over the native node | accepted |
| [003](adr-003-no-runtime-dependencies.md) | Zero runtime dependencies (vanilla TS + the Web platform) | accepted |
| [004](adr-004-patternstore-separate-from-parambus.md) | `PatternStore` separate from `ParamBus` | accepted |
| [005](adr-005-cutoff-as-midi-note.md) | Filter cutoff as a MIDI note number, not Hz | accepted |
| [006](adr-006-no-op-param-defaults.md) | No-op defaults for new parameters | accepted |
| [007](adr-007-songfile-additive-versioning.md) | `SongFile` additive versioning | accepted |
| [008](adr-008-components-self-wire-params.md) | Components self-wire their params; Engine coordinates | accepted |
| [009](adr-009-ui-depends-on-studio-api-facade.md) | The UI depends on a `StudioApi` facade, not the concrete Engine | accepted |
| [010](adr-010-musical-stable-cheap-dsp.md) | DSP worklets favour *musical, stable, cheap* over physical accuracy | accepted |
| [011](adr-011-export-precision-and-default-sparse-serialization.md) | Export precision & default-sparse serialization | accepted |
| [012](adr-012-true-bypass-disconnects.md) | Bypassed effects disconnect their processed path (true bypass) | accepted |
| [013](adr-013-authoring-dialect-input-only.md) | The song authoring dialect is input-only (never persisted/exported) | accepted |
| [014](adr-014-dont-make-me-think.md) | Interaction design follows *"Don't Make Me Think"* (six ordered laws) | accepted |
| [015](adr-015-untrusted-input-is-bounded.md) | Every untrusted payload is bounded; no subscriber can wedge the clock | accepted |
| [016](adr-016-one-filter-worklet-model-per-block.md) | One filter worklet, the model selected per block (not a node swap) | accepted |
| [017](adr-017-modulation-in-graph.md) | Modulation lives in the audio graph; automation lives on the bus | accepted |
| [018](adr-018-audio-graph-memory-is-committed-not-reclaimed.md) | Audio-graph memory is committed for the session, not reclaimed on bypass | accepted |
| [019](adr-019-the-bar-is-a-tick-count.md) | The bar is a tick count, not a time signature | accepted |
| [020](adr-020-remote-mcp-is-authless-and-read-only.md) | The public MCP endpoint is authless, read-only, and hand-rolled | accepted |
| [021](adr-021-req-ids-are-slugs.md) | A REQ id is a slug, not a number | accepted |
| [022](adr-022-bank-count-is-the-array-length.md) | A machine's bank count is its array length, not a stored field | accepted |
| [023](adr-023-the-synth-channel-goes-stereo-on-demand.md) | The synth channel goes stereo on demand, and its level never depends on that | accepted |
| [024](adr-024-a-sync-join-is-timed-by-its-first-pulse.md) | A sync join is timed by its first pulse, and a following slave jumps in place | accepted |
| [025](adr-025-the-bank-ceiling-is-sixteen-and-the-bar-wraps.md) | The bank ceiling is sixteen, and the bank bar wraps rather than pages | accepted |
| [026](adr-026-oscillator-sync-is-a-per-voice-worklet-pair.md) | Oscillator sync is a per-voice worklet that renders osc1 + osc2, and only while engaged | accepted |
| [027](adr-027-audioparam-automation-is-anchored.md) | AudioParam automation is anchored: a continuous control retargets, and a cancel pins | accepted |
| [028](adr-028-a-tie-never-re-strikes.md) | A tie never re-strikes; the old sound is a song setting, not a version gate | accepted |
| [029](adr-029-the-master-limiter-is-on-by-default.md) | The master limiter is on by default, at a 0 dBFS ceiling after the volume | accepted (its ceiling superseded by ADR-036) |
| [030](adr-030-filter-models-own-their-state.md) | Filter models own their state, and categories exist only in the UI | accepted |
| [031](adr-031-a-custom-wave-is-native-until-it-must-move.md) | A custom wave plays on the native oscillator until it must move | accepted |
| [032](adr-032-the-spec-budget-measures-normative-text.md) | The spec budget measures normative text, and over budget is a split | accepted |
| [033](adr-033-a-lane-fader-sits-after-its-effects.md) | A lane's fader sits after its effects, and older songs are upgraded to keep their sound | accepted |
| [034](adr-034-output-is-calibrated-to-streaming-loudness.md) | The output is calibrated to streaming loudness, with a fixed trim before the limiter | accepted |
| [035](adr-035-swing-is-bipolar.md) | Swing is bipolar, and older motion on it is rescaled to keep its swing | accepted |
| [036](adr-036-the-master-limiter-holds-true-peak.md) | The master limiter holds true peak, at −1 dBTP by default | accepted |
| [037](adr-037-a-playlist-lands-its-next-song-inside-the-step-router.md) | A playlist lands its next song inside the step router | accepted |
| [038](adr-038-the-meters-read-the-output.md) | The meters read the output level, not the pre-volume mix | accepted |
| [039](adr-039-a-workspace-is-a-raw-snapshot-that-replaces.md) | A workspace is a raw snapshot of the stores, and importing one replaces | accepted |
| [040](adr-040-one-owner-per-automated-param.md) | One owner per automated param, and one value to return to | accepted |
| [041](adr-041-a-reverb-size-keeps-its-number-not-its-tail.md) | A stored reverb size keeps its number, not its tail | accepted |
| [042](adr-042-a-longer-scale-list-rescales-its-motion.md) | A longer scale list rescales its motion, so motion can reach the new scales | accepted |

New ADRs copy [`_adr-template.md`](_adr-template.md) to `adr-NNN-<slug>.md`, numbered
contiguously. Keep this index and the folder map in [`../README.md`](../README.md) in
sync when adding one.
