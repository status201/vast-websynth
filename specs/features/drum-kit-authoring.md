# Drum-kit authoring (guide, checks, MCP tools and AI Prompt)

```yaml
id: drum-kit-authoring
status: implemented
version: 1
owner: core
related:
  - drum-kits               # what a kit is, its file, its name rules
  - drum-machine            # the voices and the track channel the guide describes
  - preset-authoring        # the same for a sound; the severity rule lives there
  - ai-prompt               # the Kits window's prompt
  - mcp-server              # the three tools
  - equalizer
  - delay-types
source:
  - src/state/authoring-guide.ts             # buildKitGuide, buildKitPrompt
  - src/state/drum-kit-file.ts               # validateKitsPayload
  - src/state/drum-kits.ts                   # isKitParam, ownKitName
  - scripts/mcp/tools.mjs                    # get_kit_format, validate_kit, save_kit
  - scripts/mcp/song-core-entry.ts
  - src/ui/components/ai-prompt-kinds.ts     # the kit row of the AI Prompt table
  - src/ui/components/kit-manager-modal.ts   # the AI Prompt row
  - src/ui/panels/drum-kit-picker.ts         # its opener
```

## Background / Why

A [drum kit](drum-kits.md) has a file and a published schema, so an AI can write one.
The schema says which numbers are allowed and nothing about what they do: that model 0
is a 55 Hz sine falling from six times that, that 0.1 of DRIVE is already a lot, or that
TONE is a low-pass that is open at 1. An AI that has to guess those writes a valid file
that sounds wrong, and it cannot hear that.

So a kit gets what a song and a sound have: one guide, generated from the live
registry, read by an MCP client and by anyone who copies the AI Prompt.

## Requirements

- **REQ-kit-guide-is-generated** — `buildKitGuide(bus, origin?)` in the pure
  `authoring-guide.ts`, built like the preset guide
  ([preset-authoring](preset-authoring.md) REQ-preset-guide-is-generated): OUTPUT RULES,
  a QUICKSTART kit that is valid as written, the file shape, the tracks and their
  voices, SOUND DESIGN NOTES, and the PARAMS table narrowed to `isKitParam`.
  What two guides both say is one note in the source (the EQ bands, the delay types, the
  two gains of a lane), so it cannot differ between them.

- **REQ-every-drum-voice-has-a-note** — The guide describes every voice in
  `DRUM_MODEL_LABELS` by what it is made of and its pitch at `tune` 0, from one table
  keyed by the labels. A model added without a note fails the docs test. It says that a
  voice is chosen per track by `model`, whose default is the track's own number, and
  that a pattern plays a **track**: a kit that moves the kick off track 0 breaks every
  song it is used in.

- **REQ-the-kit-guide-says-what-the-channel-does** — The guide gives the track's
  channel in order (voice, DRIVE, TONE, VOL, PAN) and what a number means there:
  - DRIVE saturates hard from low values and lifts a drum's tail: measured through the
    engine, 0.1 on a default kick adds 8 dB and takes the part above -20 dB from 103 to
    177 ms. So a driven drum wants less VOL and a shorter DECAY.
  - TONE is a low-pass, open at 1, given as a few corner frequencies that a test holds to
    its curve.
  - DECAY is the time to silence, about three times what is heard, and `tune` moves the
    noise voices' filters too.

  Then the drum effects in chain order, each gated by its `.on` flag, and CHOKE. The
  reverb's SIZE is given as its five tail lengths, held to the effect's by a test.

- **REQ-a-kit-is-checked-strictly-for-its-author** — `validateKitsPayload(value, bus,
  { semantics })` is the one check of a kit file. With `'error'`, the default, an
  unknown id, a value out of range and a fractional choice refuse the file, as an author
  needs ([preset-authoring](preset-authoring.md)
  REQ-semantic-severity-is-the-callers-choice). The app's import, `parseKitsPayload`,
  asks for `'warning'` and is otherwise the same. A param that is no kit param is left
  out with a warning in both.

- **REQ-mcp-serves-kit-tools** — Three MCP tools, after the preset tools
  ([mcp-server](mcp-server.md) REQ-three-kit-tools): `get_kit_format`, `validate_kit`
  and `save_kit`. There is **no expand tool**: the app fills a kit's missing params with
  their defaults each time it is picked ([drum-kits](drum-kits.md)
  REQ-picking-a-saved-kit-can-be-undone), so a sparse kit sounds the same everywhere
  and the short file is the finished one.

- **REQ-the-kits-window-has-an-ai-prompt** — The Kits window has an **AI Prompt…** row.
  It closes the window and opens the AI Prompt's `kit` kind
  ([ai-prompt](ai-prompt.md) REQ-the-sound-window-is-the-short-version). The reply comes
  back through the usual import review, so nothing is stored or heard before the player
  says so.

- **REQ-a-kit-takes-no-factory-name** — The guide tells an author not to use a factory
  kit's name or `Custom`. One that does is still accepted under the numbered name the
  import gives it ([drum-kits](drum-kits.md)
  REQ-a-saved-kit-never-takes-a-factory-name), and `validate_kit` returns the names the
  kits will have.

## Technical design

### Contract / public interface

```yaml
authoring-guide.ts:
  buildKitGuide: '(bus: ParamBus, origin?: string) => string'
  buildKitPrompt: '(bus: ParamBus, brief?: string) => string'      # intro + DRUM KIT REQUEST + the guide
drum-kit-file.ts:
  validateKitsPayload: '(value: unknown, bus?: ParamBus, opts?: { semantics?: "error" | "warning" }) => KitsParse'
  parseKitsPayload: '(text: string, bus?: ParamBus) => KitsParse'  # JSON, then the check with "warning"
drum-kits.ts:
  ownKitName: '(raw: string, alsoTaken?: ReadonlySet<string>) => string'  # here, not in the store, so no storage code reaches the MCP bundle
```

### Layer touchpoints & ordering

- `drum-kit-file.ts` and what it imports stay free of `localStorage` and the DOM: the
  MCP server's Node bundle carries them ([mcp-server](mcp-server.md)
  REQ-song-core-entry-exports-only-pure-code).
- The guide text is reached only from the lazy AI Prompt window, so it adds nothing to
  the boot bundle.
- The voice pitches and TONE corners are written out in the guide: they belong to
  `audio/`, which `state/` may not import (`specs/architecture.md`
  REQ-imports-point-down).

### Persistence

None of its own. `save_kit` writes a kit file in the server's working directory.

## Scenarios (BDD)

```gherkin
Scenario: The guide is a complete kit lesson (REQ-kit-guide-is-generated)
  When buildKitGuide(bus) is generated
  Then its QUICKSTART passes validateKitsPayload with no errors and no warnings
  And its PARAMS table lists every kit param and nothing else
  And every parameter id it quotes exists
# pinned by: tests/state/authoring-docs.test.ts

Scenario: Every voice is described (REQ-every-drum-voice-has-a-note)
  When buildKitGuide(bus) is generated
  Then every label in DRUM_MODEL_LABELS has a note of its own beside its index
# pinned by: tests/state/authoring-docs.test.ts

Scenario: The guide's TONE figures follow the curve (REQ-the-kit-guide-says-what-the-channel-does)
  When buildKitGuide(bus) is generated
  Then each TONE corner it names is what the tone curve gives for that value
# pinned by: tests/state/authoring-docs.test.ts

Scenario: The guide's reverb sizes are the effect's (REQ-the-kit-guide-says-what-the-channel-does)
  When buildKitGuide(bus) is generated
  Then each reverb tail it names is the one the effect plays at that size
# pinned by: tests/state/authoring-docs.test.ts

Scenario: A file with a factory name and its numbered twin keeps both (regression, REQ-a-kit-takes-no-factory-name)
  Given a kit file with "808" and "808 2"
  When it is checked
  Then "808" becomes "808 3" and "808 2" keeps its name, with no warning
# pinned by: tests/state/drum-kit-file.test.ts

Scenario: An invented param refuses an authored kit, and only warns on import (REQ-a-kit-is-checked-strictly-for-its-author)
  Given a kit with "drum.t0.snap" and "drum.t0.decay" 9
  When it is checked for its author
  Then it is refused, naming both
  When the same file is imported in the app
  Then it loads, with both as warnings
# pinned by: tests/state/drum-kit-file.test.ts

Scenario: An agent writes, checks and saves a kit (REQ-mcp-serves-kit-tools)
  When get_kit_format, validate_kit and save_kit are called in turn
  Then the guide cites the schema on the published site
  And validate_kit returns the names the kits will have
  And save_kit writes <name>.kits.websynth.json, which the app's import reads without a warning
# pinned by: tests/mcp/tools.test.ts

Scenario: A mute in a kit is left out and said so (edge, REQ-a-kit-is-checked-strictly-for-its-author)
  When validate_kit receives a kit with "drum.t0.mute"
  Then ok is true, a warning names it, and save_kit writes the file without it
# pinned by: tests/mcp/tools.test.ts

Scenario: A kit with a factory name gets a number (edge, REQ-a-kit-takes-no-factory-name)
  When validate_kit receives a kit named "808"
  Then ok is true and the name it returns is "808 2"
# pinned by: tests/mcp/tools.test.ts

Scenario: An AI's kit goes from the Kits window to the KIT menu (REQ-the-kits-window-has-an-ai-prompt)
  Given the Kits window is open
  When AI Prompt is chosen and a kit in a fenced reply is pasted and confirmed
  Then the AI Prompt window closes and the import review lists that kit
  And after Import it is in the KIT menu, and the drums still sound as before
# pinned by: e2e/drum-kit.spec.ts, tests/ui/kit-manager-modal.test.ts (the row closes the window first)
```

## Tests & verification

- Unit: `tests/state/authoring-docs.test.ts`, `tests/state/drum-kit-file.test.ts`,
  `tests/mcp/tools.test.ts`, `tests/mcp/http.test.ts`, `tests/mcp/integration.test.ts`,
  `tests/ui/ai-prompt.test.ts`, `tests/ui/kit-manager-modal.test.ts`
- E2E: `e2e/drum-kit.spec.ts`
- By ear (ADR-010): kits written by an AI from this guide, against the brief it got. A
  valid file says nothing about the sound.

## Open questions / future

- A share link for a kit. Until then an agent on the public server gives the player the
  JSON to paste.
