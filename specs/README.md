# Specs — Spec-Driven Development for VAST G1-J8

This folder is the **architectural source of truth** for the synth. Specs are
written for both humans and AI agents to read, so an agent can act from a current,
authoritative description instead of re-deriving intent from stale code snapshots.

**Spec-Driven Development (SDD)**: the spec comes first and the code
is treated as a (re-generatable) consequence of it. In practice that means two
things in this repo:

1. **Document** the load-bearing architecture that already exists, so it stops
   living only in people's heads.
2. **Spec-first for new work** — write/review the spec for a new feature *before*
   generating the code that implements it.

> The package/repo is `vast-websynth` or `websynth`; the product is presented in-app as
> **VAST G1-J8**. Same thing.

## What a good spec contains

Every spec aims to cover, in roughly this order:

- **Background / the "why"** — the context behind the "what", so a reader (or
  agent) can reason ahead about the steps you'll need.
- **Requirements** — the technical design broken into discrete, testable pieces,
  not a vague one-liner. Written as `- **REQ-<slug>** (vN, optional) — body`, one
  shape everywhere, so the id is machine-readable.

  **An id is a slug that names the rule** — `REQ-reset-auto-start`,
  `REQ-cutoff-is-a-midi-note` — and **never a number** (ADR-021). A number was
  "the next free one", which is a counter two branches allocate from at the same
  time: the merge either conflicts, or succeeds and leaves one id covering two
  unrelated requirements. A slug collides only when two people write the same
  requirement, and it says what it means at the point of citation.

  **An id is permanent**, and unique across *all* specs — that repo-wide
  uniqueness is what lets a citation of one resolve on its own. Other specs and
  code comments cite it, so renaming one is a tree-wide change; its `(vN)` marker
  records when it landed. New requirements are appended, and there is no order for
  them to keep. `npm run spec:lint` enforces the grammar, uniqueness, and that no
  new number appears.

  **There are no numbered ids left.** Every spec was migrated, so
  `scripts/lib/req-legacy.mjs` — the table that recorded how high each spec's
  numbering had reached — is empty, and an empty table refuses *every* number
  rather than none. It is kept precisely for that: it is what makes the rule
  absolute instead of a convention, and it is where a number would have to be
  re-admitted deliberately if one ever had to be.
- **Technical design** — the public **contract/interface**, the **data shapes**,
  the **layer touchpoints** (what collaborates and in what order), and
  **persistence** (storage keys, file format, and what is *deliberately not*
  persisted).
- **Visual aids** — a diagram where it helps, plus a list of tools/libraries with
  **explicit version numbers**.
- **Scenarios** — what good looks like, what failure looks like, and the edge
  cases, written as **BDD/Gherkin** (see below).
- **Tests & verification** — which suites pin the behaviour and how to run them.

> This is the **feature** shape (the *what*). **Recipes** (`recipes/`) follow a
> leaner *playbook* shape — Background → Steps → Gotchas → Scenarios (BDD) → Tests,
> dropping Requirements / Technical-design / Visual-aids — so copy
> `recipes/_recipe-template.md`, not the feature template. **ADRs** (`decisions/`)
> use their own Context → Decision → Alternatives → Consequences shape
> (`decisions/_adr-template.md`).

## This repo is not a typical web app — concept mapping

The general SDD literature assumes a backend with a database and a REST API. This
codebase has **neither** (vanilla TypeScript, Web Audio, zero runtime
dependencies). So the usual spec ingredients map onto what *this* repo actually
has:

| General SDD concept   | VAST G1-J8 equivalent                                                              |
| --------------------- | --------------------------------------------------------------------------------- |
| Database schema       | The `ParamBus` registry (`ParamDef`) for scalars; `PatternStore` step grids       |
| API contract          | Module public interfaces — `ParamBus`, `Engine`, `Song`, `Arrangement`; and the AudioWorklet `port.postMessage` message contracts |
| Persistence / model   | The `SongFile` JSON schema + the `websynth.*` `localStorage` keys (the full list is [`storage-keys.md`](features/storage-keys.md)) + the IndexedDB clip store |
| System diagram        | The audio-graph topology (voices → FX buses → master)                             |

See [`architecture.md`](architecture.md) for the system-wide version of all four.

## Format rules

LLMs process tokenized text, so format affects accuracy *and* cost. Keep `specs/`
a **lean compiled instruction set, not a dumping ground** — every needless newline
and indent costs tokens and latency.

- **Markdown headers** for narrative / instructions.
- **Flat YAML** (in a fenced ```` ```yaml ```` block) for structured config and for
  any schema nested **more than ~3 levels deep** — YAML parses more reliably than
  JSON/XML for deep nesting. Prefer flat key paths over deep trees.
- Reference code **by symbol name** (`registerDefaults`, `Engine.subscribeParams`,
  `Song.apply`) and file path, **not** by line number — line numbers rot.
- **Specs are where the detail lives.** `CLAUDE.md` is a routing map (what to read
  when you touch a given area); the rows for one folder are in that folder's own
  `CLAUDE.md`, which the root lists and which loads only when an agent works there. It
  deliberately does **not** restate architecture. So a detail belongs in the governing spec, not in
  `CLAUDE.md` — and a spec should link to `architecture.md` for the system-wide
  contracts rather than re-deriving them.
- **One owner per fact; everyone else links, plus at most one line.** A fact
  written out in N specs drifts in N−1 of them. The chain order is `effects.md`'s,
  the song-version ladder `song-file.md`'s, the limits `untrusted-input.md`'s (and
  `limits.ts`), the lazy surfaces `lazy-load-failure.md`'s test tables.
- **A spec says what is true now.** Its REQ keeps the `(vN)` it landed in, and
  nothing else about versions.

### Not in a spec

`npm run spec:lint` errors on the first three; the rest are review calls.

| Not here | Where it goes instead |
| --- | --- |
| a changelog in the `version:` key | `CHANGELOG.md` and git; `version:` is an integer |
| a `## v3 fix — …` / `### v7 — …` section | the concern it changed, as present-tense rules |
| `(vN)` / "until v12" / "used to" inside a REQ | delete it; the REQ states the current rule |
| a post-mortem (what broke, how it was found) | an ADR if it records a choice with a rejected alternative; one "deliberate: don't …" sentence if it guards a local trap; otherwise nowhere |
| a list a test or code table already holds (`TRIGGERS`, `warmDeferred`, `TEMPO_LOCKS`, `DRUM_MODEL_LABELS`) | cite the table |
| a figure a script prints (bundle kB, headroom, MB, file counts) | cite the script |
| a pixel derivation | the guard it justifies, in one sentence |
| a re-description of what each test asserts | the pin line and the suite name |
| a rule rewritten shorter to fit the size budget | the rule in full; split the spec instead (below) |

### When a spec outgrows its budget

The budget counts a spec's **rules**: everything but its `## Scenarios` section, 40 kB
of LF text. The whole file has a 50 kB ceiling. Both are warnings, and the answer to
either is a **split, never a squeeze** ([ADR-032](decisions/adr-032-the-spec-budget-measures-normative-text.md)).
First take out what is "Not in a spec" (above). If it is still over:

1. **Find the seam**: a group of REQs that a reader needs without the rest. That is
   usually a `###` group with its own code (song-mode's file format became
   `song-file.md`; onboarding's badges became `info-badges.md`).
2. **Start the new spec** from `features/_feature-template.md`, `related:` both ways,
   with the moved code in its `source:`.
3. **Move the REQs verbatim**, slugs unchanged. Slugs are unique repo-wide, so a bare
   `REQ-<slug>` still resolves; `npm run spec:lint` lists every `x.md REQ-…` citation
   to repoint.
4. **Move their scenarios and `# pinned by:` lines** with them.
5. **Add it to the folder map** below, and to the row that names the old spec in the root
   `CLAUDE.md` or a folder's, when one does.

A spec whose rules genuinely belong in one read raises its own budget instead:
`budget: 46000  # <why>` in its metadata block, at most 50 000, with the reason on
the same line. The lint refuses one without a reason.

## BDD — scenarios in Gherkin

Behaviour is specified as `Scenario / Given / When / Then`. This forces
**State → Action → Outcome** thinking and removes guesswork about what "done"
means. Every scenario should name the **test that pins it**, so the spec stays
backed by a green check:

```gherkin
Scenario: Cutoff knob updates the live filter
  Given the audio engine is running
  When the user drags the CUTOFF knob to note 100
  Then bus.get('filter.cutoff') returns 100
  And every voice's ladder filter tracks the new cutoff
# pinned by: tests/state/params.test.ts, e2e/controls.spec.ts
```

A `# pinned by:` line may cover **the run of scenarios above it**, not only the one
it follows — that is the normal shape for a group of scenarios sharing a describe
block. So the rule is *every gherkin block carries at least one pin*, not every
scenario carries its own. A scenario that genuinely has no test says so in place,
in the same comment slot, and names the manual procedure instead of leaving the
slot empty (`# verified manually on device; jsdom cannot pin this` in
`features/transport.md`, or meter's `# not automated — a musical claim
(ADR-010)`), so a reader never assumes coverage that is not there.

## Spec lifecycle

Each spec carries a `status` in its metadata block:

- `draft` — being written / under review; not yet built.
- `active` — agreed and being implemented.
- `implemented` — shipped; the spec now documents what exists and is the source of
  truth for future changes.

For **new** features: write the spec as `draft`, get a human to catch logic flaws
*before* an agent generates code, then move it to `active`/`implemented`.

## Decisions (ADRs) — the "why" layer

Feature specs capture the **what** and recipes the **how**, but the *why* behind a
cross-cutting architectural choice — and crucially, **which alternatives were
rejected and the trade-off accepted** — lived only implicitly in prose. That's
what makes a deliberate constraint indistinguishable from an accident, and invites
someone to "fix" a thing that was chosen on purpose.

`decisions/` holds **Architecture Decision Records**: one short, immutable record
per decision, structured Context → Decision → Alternatives → Consequences. Copy
[`decisions/_adr-template.md`](decisions/_adr-template.md) to start one
(`adr-NNN-<slug>.md`, numbered contiguously); [`decisions/README.md`](decisions/README.md)
is the index. An ADR's `status` is its own
decision lifecycle — `proposed | accepted | superseded by adr-XXX | deprecated` —
**not** the `draft | active | implemented` of a feature spec. ADRs are
append-only: to change a decision, write a new ADR that supersedes the old one
rather than rewriting it. Each ADR's `related:` links to the specs it governs, and
[`architecture.md`](architecture.md) → "Key decisions" links back to the ADRs.

## Procedure by change type

**Spec-before-code**: a change that edits production code (`src/**`,
`public/worklets/**`) must create/update a spec in the *same* change — the SDD
hooks + CI enforce this (see "Enforcement & exemptions"). By kind of change:

**Feature / any behaviour change**
1. **Spec first** — create/update `specs/features/<name>.md` from
   `features/_feature-template.md` (`status: draft`): background, requirements
   (`REQ-<slug>`), contract, data shapes,
   BDD scenarios.
2. **Review** — a human reads the spec (plan-approval / PR). `status: active`.
3. **Implement** the code to satisfy the spec.
4. **Test** — add tests mapping to each Gherkin scenario.
5. **Reconcile** — `status: implemented`; the spec matches what shipped.

**Bug fix** — find the governing spec. If it's wrong/missing, fix the spec first;
if the code merely diverged from a correct spec, add a **regression scenario**
capturing the bug. Then implement the fix + a test mapping to that scenario.

**Refactor (no behaviour change)** — the spec is the invariant; keep its contract +
scenarios green. Only edit the spec if a public **contract** changes.

**Trivial** — typos, comments, formatting, pure renames, dep bumps, and
test/style/doc edits need no spec (see exemptions below).

The `/feature`, `/fix`, and `/spec` slash commands run these flows.

## Enforcement & exemptions

SDD is enforced by `scripts/sdd-guard.mjs`, wired as Claude Code hooks
(`.claude/settings.json`) and a CI check (`.github/workflows/sdd.yml`):

- **PreToolUse** blocks an `Edit`/`Write` to production code when no spec changed.
- **Stop** blocks finishing a turn whose diff changed production code without specs.
  Every working-tree change counts: staged, unstaged, untracked, and both sides
  of a rename (`tests/scripts/sdd-guard.test.ts`).
- **CI** fails a PR with the same rule (also catches non-Claude agents + direct
  commits).

**Exempt automatically** (no spec needed): everything outside `src/` /
`public/worklets/`, plus `*.md`, `*.css`, any path under a `styles/` directory,
`src/vendor/**`, and `src/state/demos/**` (demo songs are data drop-ins, not code
— see `recipes/add-a-demo-song.md`). The demos' two **metadata** files are exempt
for the same reason and must stay that way: `src/state/demo-notes.json`, the
hand-written blurbs ([demo-library](features/demo-library.md) REQ-demo-prose-lives-apart), and
`src/state/demos-index.json`, which `npm run clean:demos` generates — gating the
latter made `add-a-demo-song.md` unfollowable, since the one command that recipe
requires would trip the `Stop` hook on a change the allowlist already declares
spec-free.

**Explicit bypass** for a rare trivial *production* change: `touch .sdd-skip`
(a gitignored sentinel) locally, or put `[skip-sdd]` in a commit message / add the
`skip-sdd` PR label for CI.

The guard checks that a spec *changed*, not that it is *good* — spec quality is
the human review gate. `npm run spec:lint` (`scripts/spec-lint.mjs`; its header
comment is the full list) checks what can be checked mechanically:

- **Structure:** a metadata block, `id` matching the filename, a valid `status`,
  `# pinned by:` and `source:` paths that resolve, `related:` entries that name a
  spec, and every spec/ADR listed in this folder map and the `decisions/` index.
- **REQ ids** (`lib/spec-reqs.mjs`): well-formed and unique; a **new one is a
  slug, never a number**, and slugs are unique repo-wide (ADR-021).
- **Citations** (`lib/spec-xref.mjs`): every `x.md REQ-<id>`, bare `x REQ-<id>`
  or bare `REQ-<slug>` — in a spec, a root doc **or a code/test comment**, even
  split across a line break — resolves; every backticked code name in a spec or doc
  is still an identifier in the code. ADRs, past-tense lines and `## Open
  questions` are exempt from the code-name check. A citation of the *wrong but
  existing* REQ is invisible to it: review catches that.
- **Leanness** (`lib/spec-lean.mjs`, not ADRs): errors on version history in the
  metadata block, a `## vN …` section, or a `(vN)` inside a REQ body past its
  landing marker ("Not in a spec" above), and on a malformed `budget:`. A spec whose
  rules (scenarios excluded) pass 40 kB, or its own `budget:`, a file past 50 kB, or a
  REQ over 2.5 kB is a warning ("When a spec outgrows its budget" above, ADR-032).
- **Warnings, not errors:** a `Scenario:` with no trailing `#` note at all (a draft
  has scenarios before tests, but silence reads as a gap), the size budgets, and a
  non-integer `version`.

`tests/scripts/spec-{xref,reqs,lean}.test.ts` show each rule failing on the text it
exists to refuse. It runs in CI (PRs and pushes to `main`) and unconditionally as a
local `Stop` hook. Hooks can be disabled in `.claude/settings.json`, so CI is the
real cross-tool backstop.

## Folder map

```
specs/
  README.md            ← you are here (the method)
  architecture.md      ← system-wide source of truth (read this first)
  features/            ← one spec per feature
    _feature-template.md ·  copy this to start a new feature spec
    # — synth sound engine —
    oscillators.md     ·  osc1/osc2/sub + noise mixer (sound sources)
    oscillator-sync.md ·  hard + soft (every slave edge rounded) sync: a per-voice worklet pair, band-limited, built on first use
    custom-waves.md   ·  built-in and drawn shapes for OSC 1 / OSC 2, picked by family from the panel title
    wave-editor.md    ·  where a drawn wave is drawn: by hand, by harmonic, by formula
    cross-modulation.md · ring mod + linear FM, OSC 1 modulating OSC 2; native, disconnected while unused, FM reaches the sync pair
    ladder-filter.md   ·  the resonant ladder filter (canonical scalar example)
    filter-models.md   ·  the filter model table, categories, knob faces, switching + level match; the SCREAM DSP
    svf-filter.md      ·  the TPT state-variable core + SVF (LP/notch/HP) and DUAL (two SVFs, routed)
    rasp-filter.md     ·  RASP: a Korg35 Sallen-Key low-pass with clipping feedback + serial HPF
    acid-filter.md     ·  ACID: a coupled 4-pole diode ladder (303-style), ZDF-solved
    formant-filter.md  ·  FORMANT: four vowel band-passes, SHAPE as VOWEL, CUTOFF as SHIFT
    comb-filter.md     ·  COMB: a tuned feedback comb, CUTOFF as PITCH, RESO as feedback, SHAPE as damping
    key-tracking.md    ·  note number -> cutoff, in semitones (every filter model)
    envelopes.md       ·  amp + filter ADSR
    lfo.md             ·  the two LFOs + mod wheel
    mod-matrix.md      ·  many sources -> many destinations, summed in the audio graph
    voicing.md         ·  poly/mono, unison, glide, drift, pitch bend, single/multi trigger per envelope
    note-latch.md      ·  Latch: the last chord keeps sounding after the keys are let go (session state, Shift+H)
    live-trigger-timing.md · where a key, MIDI note or pad lands: one render burst ahead (cross-cutting)
    # — effects —
    effects.md         ·  the eq/dirt/wah/phaser/flanger/chorus/delay/reverb/duck insert chains (owns the order)
    chorus.md          ·  Juno-style stereo chorus (synth + sampler), MODE I / II / I+II
    flanger.md         ·  worklet flanger (synth + sampler), loaded on first use, in the Phaser slot
    delay-types.md     ·  the delay's TYPE (digital/ping pong/tape/BBD/space echo/reverse) + CHAR, all buses
    voice-render-cost.md ·  what an unused modulation source or silent source costs a voice: nothing
    dirt-types.md      ·  Dirt, the drive effect: TYPE distortion/overdrive/fuzz, synth + sampler, one voicing table
    equalizer.md       ·  per-lane drawable 8-band EQ + HP/LP, first in each chain
    compressor.md      ·  the FET/VCA worklet compressors (message contract)
    master-limiter.md  ·  lookahead true-peak limiter after the master volume, on by default at -1 dBTP (ADR-029, ADR-036)
    channel-strip.md   ·  each lane is LEVEL (before its effects) + MASTER (after); v11 upgrades older songs (ADR-033)
    output-loudness.md ·  the +9 dB output trim, BS.1770 measurement, the demo target and the preset band (ADR-034)
    sidechain-ducking.md · trigger-keyed ducker on synth/sampler, keyed by drum hits
    fx-group.md        ·  shared header FX-group UI (knobs hide while bypassed)
    fx-slot-picker.md  ·  effects sharing one panel (Phaser · Flanger · Chorus), chosen from a caret by the title
    knob-pager.md      ·  an FX rack panel shows four knobs and pages through the rest
    fx-patch-decoration.md · unpatched-cable scenery for an empty FX grid cell (dormant: six panels leave none)
    # — transport & sequencing —
    transport.md       ·  the look-ahead clock (start / stop / pause, seek, step router)
    meter.md           ·  time signatures + per-lane length/rate (polymeter, polyrhythm)
    transport-position.md · moving the playhead (seek, position ruler, Home/Shift+arrows)
    transport-window.md · the Song-panel transport row + its floating window (Play/Pause)
    transport-loop.md  ·  loop a range of bars (Loop button + two scrubber picks, bar-line wrap)
    arpeggiator.md     ·  held-note arp + transport ownership
    sequencer.md       ·  the 4-track, variable-length synth sequencer; legato / re-strike ties
    lane-fold.md       ·  the per-lane fold caret shared by the sequencer and motion
    scale-quantization.md ·  key/scale (+ one extra note) as a live pitch filter over every note source
    user-scales.md     ·  four scales the player makes and names (KEY tab editor, saved with the song)
    chord-tools.md     ·  diatonic chord writer (4 tracks) + live chord memory, ≤4-note voicings
    drum-machine.md    ·  8-track synth drums
    drum-kits.md       ·  factory kits, the player's saved kits and kit files, randomize, per-track reset
    sampler.md         ·  8-slot one-shot sampler
    sampler-step-locks.md ·  per-step sampler pitch + slice (equal slices of the slot's window)
    sampler-slot-drop.md ·  drop an audio file on a slot row to load it (the Load path, Undo on replace)
    step-settings.md   ·  per-step vel/gate/prob/ratchet/tie/micro/bend + hit math
    step-grid-editing.md ·  the shared grid gesture model (tap/paint/hold, Clear ▾)
    banks.md           ·  A–P banks (4..16 per machine), edit-vs-play bank
    pattern-undo.md    ·  per-machine step-grid undo + redo (buttons + scoped Ctrl+Z / Ctrl+Shift+Z)
    arrangement.md     ·  the four chain lanes
    motion-sequencer.md ·  XY param automation machine (anchors, slide/step) + four single-param lanes
    motion-panel.md    ·  the Motion tab: step pads (peek/snap/fine), lane headers, fold, the curve graph
    motion-lane-mute.md ·  one mute per motion lane (XY, A–D); a lane can mute another, never itself
    arrangement-rest.md ·  the always-empty "rest" chain slot
    performance.md     ·  live DJ FX (DJ filter/stutter/fill/drop/tape-stop)
    midi-clock-sync.md ·  master/slave transport sync over MIDI real-time (24 PPQN)
    webrtc-sync.md     ·  serverless WebRTC DataChannel WiFi sync (LAN, QR/paste pairing)
    sync-note-forwarding.md · a master's live keys play on its slaves (MIDI ch 1 + WiFi), opt-in
    xy-pad.md          ·  assignable momentary XY controller (spring-back)
    # — songs & persistence —
    song-mode.md       ·  the cross-cutting integration feature
    song-file.md       ·  the on-disk SongFile: version ladder, import validation, canonical form
    demo-library.md    ·  what a shipped demo is + the generated metadata behind the shelf + the library window
    rickroll-easter-egg.md ·  playing the "Never gonna give you up" hook offers the Rickroll demo (hidden on purpose)
    untrusted-input.md ·  the trust boundary: payload limits, ranges, consent (cross-cutting)
    song-authoring-dialect.md ·  compact input-only song format for AI agents (expanded on import)
    song-share-link.md ·  #song=/#songUrl= hash links + the export modal's Copy Link
    mcp-server.md      ·  zero-dep MCP server for song, sound and drum-kit authoring/validation (stdio + public HTTP)
    midi-file-reader.md ·  pure SMF parser + an arranger's analysis (grid, repeats, parts) for read_midi
    midi-import.md     ·  a .mid → a drafted song: the drafter (also MCP draft_midi), the review dialog, the Import/drop door
    project-export.md  ·  song + sampler audio in one .websynth.zip (zero-dep zip codec)
    workspace.md       ·  everything in this browser in one zip, and back: a raw copy of both stores that replaces
    session-autosave.md ·  working-session autosave + load-undo toast safety net
    unsaved-changes.md ·  a load over work in no saved song or file asks first; a saved session loads at once
    storage-failures.md ·  a refused localStorage write never stops the boot, and a refused save says so
    storage-keys.md    ·  every key the app stores (localStorage, sessionStorage, IndexedDB), in one inventory
    sample-persistence.md ·  sampler clips in IndexedDB, per session, so audio survives a reload
    presets.md         ·  sound snapshots (param-only)
    preset-authoring.md ·  AI preset/bank guide + validator + sparse→full expansion (MCP)
    drum-kit-authoring.md · AI drum-kit guide + strict check, for the MCP tools and the AI Prompt
    preset-share-link.md ·  #preset= sound links → the import wizard (Import and load) + the manager's Share link
    share-dialog.md    ·  the share window: a link as a QR, as text and as Copy link (lazy, shared QR renderer)
    param-catalogue.md ·  published param list (/params.json, /params.md) + format/version table
    param-holds.md     ·  one owner per automated param: Tape Stop, the XY Pad, motion, then the authored value
    param-reset-baseline.md ·  knob double-tap resets to the loaded preset/song value
    ai-prompt.md       ·  copyable prompt that has an AI generate a song, a sound or a drum kit
    paste-import.md    ·  paste song/preset JSON (AI reply) instead of importing a file
    # — audio I/O —
    audio-export.md    ·  WAV/MP3 capture of the master (phases, runs, tail bar)
    record-window.md   ·  floating record transport: pause, timer, save-or-discard
    sample-recorder.md ·  the sample studio: mic record (meter, count-in) + buffer editor
    metronome.md       ·  beat source + click for recording; follows the transport, runs free when stopped
    sample-chop.md     ·  chop a break into slices and spread them across the slots
    render-to-sampler.md ·  resample a seq bank into a sampler slot (bar-exact)
    time-stretch.md    ·  fit a clip to a bar or N sixteenths, pitch preserved (offline)
    scratch.md         ·  draw a turntable warp over a clip (offline, BPM-locked)
    vocoder.md         ·  vocode a clip with a voice sung against it, or a slot (offline channel vocoder)
    # — UI / UX —
    dropdown.md        ·  shared dropdown component (popover menu, scroll+focus to selection)
    panel-tabs.md      ·  in-title tab strip paging one faceplate panel (LFO 1 / LFO 2)
    segmented-group.md ·  the one segmented-row primitive: Segmented binds it to a param, every other row drives it
    section-title.md   ·  the white icon + title heading on the FX, MACHINES and EQUALIZER bars
    dialog.md          ·  shared confirm/prompt/alert dialog (replaces the native ones)
    failure-report.md  ·  the copyable diagnostic block behind a failed import's Copy button
    chooser-rows.md    ·  the described card buttons + LABEL: [control] rows the Export / Preset dialogs share
    toast.md           ·  transient bottom-center notification with one action (Undo)
    progress-bar.md    ·  shared determinate/indeterminate progress bar (export, offline download, workspace)
    status-line.md     ·  shared line under an action in a modal: what it does, is doing, and how it ended
    lazy-load-failure.md ·  what every deferred surface says when its import() rejects
    version-skew.md    ·  an old tab after a deploy: a failed load asks the server's version and offers Reload
    build-id.md        ·  __APP_VERSION__ (the release, compared) vs __APP_BUILD__ (2.22.1+7.c09145c, shown in About)
    floating-window.md ·  reusable non-modal draggable window (no backdrop/Escape + minimise, opt-in resize)
    resize-handle.md   ·  the shared resize grip (up / right / corner; live bounds, automatic reset)
    live-fx-window.md  ·  floating "LIVE FX" window: DJ controls reachable off the Song tab
    typography.md      ·  the type rule: serif is display, sans is content, mono is readouts
    ui-themes.md       ·  named looks (Dark/Light/Pastel/Vibrant/Classic/Jungle/Race/High contrast): every colour is a role token
    ui-scale.md        ·  device-scoped UI zoom (50–150%): viewport tag on touch, CSS zoom elsewhere; breakpoints are @container
    iconography.md     ·  the icon rule: a glyph that labels a control is inline SVG, never a font character
    control-labels.md  ·  the naming rule: a control's label describes it, never a brand; the hardware lives in prose
    css-cascade-layers.md ·  every stylesheet declares its @layer; import order never decides the cascade
    brand.md           ·  the VAST / G1-J8 / tagline block, shared by header + modals
    responsive-header.md ·  mobile hamburger menu + header cluster reflow
    responsive-machine-header.md ·  pattern panel control row: wrap + FX cluster
    responsive-synth-panels.md ·  4-knob panels: 2x2 desktop, single row on tablets
    knob-soft-ceiling.md ·  per-knob arc cap: stop drawing where the engine stops acting
    knob-arc-origin.md ·  the value arc starts where the knob does nothing: left, top or right
    knob-keyboard-access.md ·  every knob is a focusable slider: arrows, Page, Home/End, Delete
    knob-drag.md ·  the knob's pointer gestures: coarse/fine drag, a second finger = fine, no jumps
    wheel-steps.md ·  a scroll gesture moves a stepped value by notches, not per event
    touch-press.md ·  a tap acts on its own finger's release, so it lands while a chord is held
    mute-hold.md ·  a mute toggles on press; held past 500 ms it springs back on release
    machine-status.md  ·  on/muted/off LEDs in the tab bar + Song-tab title links
    input-control.md   ·  on-screen keyboard, computer-key shortcuts, the note funnel
    midi-input.md      ·  Web MIDI: notes, sustain pedal, channels (10 = sampler), CC11 expression, aftertouch per key, controller resets
    midi-program-change.md ·  a program change picks a playlist's row or a sound you taught it; Off by default
    keyboard-layout.md ·  QWERTY/AZERTY/QWERTZ/Dvorak note-key mapping + picker
    keyboard-range.md  ·  on-screen keyboard size: octaves follow its width, key height is bounded by key width
    testids.md         ·  the stable `data-testid` contract + full catalogue
    onboarding.md      ·  guided tour, help copy, About
    signal-flow-map.md ·  the zoomable signal-flow poster in About: zones, Prev/Next tour, Escape steps out
    info-badges.md     ·  per-control ⓘ badges, the header toggle, where a badge may show
    play-button-blink.md ·  Play LED states: beat blink, idle attract pulse, demo cue
    empty-play-hint.md ·  "nothing to play" modal on empty Play + persisted opt-out
    tempo-sync-help.md ·  BPM "sweet spots" + relationship help badges (click-to-snap)
    envelope-help-graph.md · the live ADSR graph under the AMP / FILTER ENV badges (A/D/R times, S a level)
    tempo-lock.md      ·  lock a rate/time knob to the grid, inside the knob's own footprint
    performance-mode.md ·  device-scoped audio-quality setting (buffer/voices/scope)
    start-placeholder.md ·  "VAST G1-J8, Loading…" in index.html while the start is still working
    runtime-performance.md ·  app-wide cost contract (boot budget, gesture-scoped listeners, automation≠edit)
    shared-helpers.md  ·  the reused code: src/utils/ + its import rule, smoothing vocabulary, shell regions, step-panel scaffold
    ios-audio.md       ·  iOS silent-switch unlock (media-backed context) + interruption re-arm
    audio-lifecycle.md ·  click-free start, foreground re-arm, screen-off dropout recovery
    media-session.md   ·  Android keep-alive: silent loop + MediaSession so the OS sees a player
    pwa-install.md     ·  installed-app experience: wake lock, fullscreen, file handling, offline SW
    debug-panel.md     ·  reusable About-modal Debug section (live runtime readouts)
    factory-reset.md   ·  About-modal "Restore to Factory Settings" (clear all local data + app caches, reload)
    play-offline.md    ·  About-modal "Play offline": save every app file on the device, kept current per release
    scope.md           ·  wave/spectrum live visualizer + mono/stereo split
    scope-spectrum.md  ·  the Spectrum view: log axis, peak hold, ticks, zones, hover readout
    scope-health.md    ·  the scope never stops painting: watchdog, context loss, idle sleep
    shortcut-dock.md   ·  the customisable strip of one-tap shortcuts at the scope row's right end
    widget-area.md     ·  the scope swapped for window contents on a dense unit grid
    playlist.md        ·  named, coloured setlists of songs and demos: the window, its shortcut and widget
    playlist-playback.md ·  playing a set: the bar-line handover, passes, Cut/Sweep/Fade, shuffle/repeat (ADR-037)
    vu-meter.md        ·  the EQ page's L/R level meter of the mix, under the dock
  recipes/             ← repeatable how-tos / playbooks
    _recipe-template.md       ·  copy this to start a new recipe
    add-a-parameter.md       ·  the 3-edit pattern for any new scalar param
    design-an-interaction.md ·  gesture inventory → precedent → wiring → undo
    add-an-effect.md         ·  a bypass-able insert effect on a bus
    add-an-audioworklet.md   ·  a new audio-thread DSP node + wrapper
    add-a-ui-component.md     ·  a hand-built DOM component
    add-a-panel.md            ·  a tab panel (StudioApi facade + TabContainer)
    add-a-modal-dialog.md     ·  a single-use Modal dialog (backdrop + Escape)
    add-a-floating-window.md  ·  a non-modal draggable window launcher
    add-a-transport-module.md ·  a clock-driven scheduler (onTick + absolute when)
    add-a-demo-song.md        ·  a drop-in demo SongFile (data only)
    add-a-drum-voice.md       ·  a new synthesised drum track
    add-a-factory-preset.md   ·  a built-in sound preset
    add-a-theme.md            ·  a named UI look (palette + faces), wired in four places
    add-a-tour-step.md        ·  a guided-tour / help step
    evolve-the-song-format.md ·  bump the SongFile version, stay back-compat
    write-a-test.md           ·  unit (Vitest) + E2E (Playwright) conventions
    verify-audio-by-ear.md    ·  render a take through the real graph, listen, measure
  decisions/           ← Architecture Decision Records (the "why")
    README.md                                 ·  the ADR index (number / title / status)
    _adr-template.md                          ·  copy this to start a new ADR
    adr-000-spec-driven-development.md        ·  why specs lead code (enforced)
    adr-001-parambus-over-redux.md            ·  one scalar bus, not a framework
    adr-002-audioworklet-compressor.md        ·  custom worklet over the native node
    adr-003-no-runtime-dependencies.md        ·  vanilla TS + the Web platform
    adr-004-patternstore-separate-from-parambus.md ·  grids aren't scalars
    adr-005-cutoff-as-midi-note.md            ·  semitone-additive modulation
    adr-006-no-op-param-defaults.md           ·  new params can't change old sounds
    adr-007-songfile-additive-versioning.md   ·  the song format only grows
    adr-008-components-self-wire-params.md     ·  effects self-wire (Effect.bind)
    adr-009-ui-depends-on-studio-api-facade.md ·  UI sees a narrow StudioApi facade
    adr-010-musical-stable-cheap-dsp.md        ·  DSP worklets: musical, stable, cheap
    adr-011-export-precision-and-default-sparse-serialization.md ·  compact export at the boundary
    adr-012-true-bypass-disconnects.md         ·  bypassed FX disconnect their processed path
    adr-013-authoring-dialect-input-only.md    ·  the authoring dialect is input-only
    adr-014-dont-make-me-think.md              ·  interaction design: six ordered UX laws
    adr-015-untrusted-input-is-bounded.md      ·  bound every payload; no listener wedges the clock
    adr-016-one-filter-worklet-model-per-block.md ·  filter models branch per block, not per node
    adr-017-modulation-in-graph.md             ·  modulation in the graph, automation on the bus
    adr-018-audio-graph-memory-is-committed-not-reclaimed.md
                                               ·  bypass gives back CPU, not memory
    adr-019-the-bar-is-a-tick-count.md         ·  meter is ticks, not a signature
    adr-020-remote-mcp-is-authless-and-read-only.md
                                               ·  the public MCP endpoint: no auth, no writes, no SDK
    adr-021-req-ids-are-slugs.md               ·  a REQ id names its rule, not its position
    adr-022-bank-count-is-the-array-length.md  ·  how many banks a machine has is the array's length
    adr-023-the-synth-channel-goes-stereo-on-demand.md  ·  per-voice width is spliced in on a gesture, and no channel count decides a level
    adr-024-a-sync-join-is-timed-by-its-first-pulse.md  ·  a slave's new position sounds on its first pulse; a following slave jumps, never restarts
    adr-025-the-bank-ceiling-is-sixteen-and-the-bar-wraps.md  ·  sixteen banks (A–P, SongFile v9); the bank bar wraps, never pages
    adr-026-oscillator-sync-is-a-per-voice-worklet-pair.md  ·  sync renders osc1 + osc2 in one worklet per voice, only while engaged
    adr-027-audioparam-automation-is-anchored.md  ·  continuous controls retarget, a cancel pins; never seed a ramp from .value
    adr-028-a-tie-never-re-strikes.md  ·  a tie continues its note; the old re-pluck is seq.tieMode Re-strike, not a version gate
    adr-029-the-master-limiter-is-on-by-default.md  ·  a 0 dBFS ceiling after the volume is an identity in range, so ON is no ADR-006 break
    adr-030-filter-models-own-their-state.md  ·  N filter models, disjoint state per model; a category is UI-only
    adr-031-a-custom-wave-is-native-until-it-must-move.md  ·  a still custom wave is a PeriodicWave; sync, morph and FM move it into the pair
    adr-032-the-spec-budget-measures-normative-text.md  ·  the size budget counts rules, not scenarios; over budget is a split, never a squeeze
    adr-033-a-lane-fader-sits-after-its-effects.md  ·  LEVEL in, MASTER out; the first value-transforming upgrade, allowed because it is exact
    adr-034-output-is-calibrated-to-streaming-loudness.md  ·  +9 dB before the limiter puts the median demo at -16.5 LUFS; an ADR-006 exception on purpose
    adr-035-swing-is-bipolar.md  ·  swing runs -1..1 and reads signed; v12 rescales older swing motion, exactly
    adr-036-the-master-limiter-holds-true-peak.md  ·  4x true-peak detection, -1 dBTP default; v13 moves a stored 0 to -1 (not exact)
    adr-037-a-playlist-lands-its-next-song-inside-the-step-router.md  ·  the next song applies synchronously in the clock's router, on the bar line, not from a timer
    adr-038-the-meters-read-the-output.md  ·  VU and Spectrum add the master gain in dB to what they tap, so 0 dB is the output's clip point
    adr-039-a-workspace-is-a-raw-snapshot-that-replaces.md  ·  a workspace copies the stores as they are, and importing one replaces instead of merging
    adr-040-one-owner-per-automated-param.md  ·  the bus keeps one return value per automated param and one order of who is heard
    adr-041-a-reverb-size-keeps-its-number-not-its-tail.md  ·  17 tail lengths instead of 5 shift saved songs a little, with no upgrade rung; the default is 0.94 s
    adr-042-a-longer-scale-list-rescales-its-motion.md  ·  v14 rescales older motion on scale.type, exactly, so motion can reach the user scales
```

> Coverage note: the feature set above documents the current system. New features
> get their own spec (copy `features/_feature-template.md`) as they're built — keep the folder lean,
> not exhaustive-for-its-own-sake. Smaller single-function extension points (a new
> `encode` format, a `buffer-dsp` op, an LFO destination) are noted inline in the
> relevant feature spec's "Open questions" rather than as separate recipes.

## Writing a new spec

1. For a feature, copy [`features/_feature-template.md`](features/_feature-template.md)
   to `features/<feature>.md`; for a repeatable how-to, copy
   [`recipes/_recipe-template.md`](recipes/_recipe-template.md) to `recipes/<recipe>.md`.
2. Fill the metadata block, then the sections top-to-bottom. Delete sections that
   genuinely don't apply (e.g. no worklet → drop the worklet-contract subsection).
3. Write scenarios in Gherkin and name the tests that pin them.
4. Keep it lean. If a section is empty, cut it rather than leaving a heading.
