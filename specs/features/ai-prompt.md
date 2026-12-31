# AI Prompt (generate a song, a sound or a drum kit with AI)

```yaml
id: ai-prompt
status: implemented
version: 10
owner: ui
related:
  - song-mode
  - song-authoring-dialect
  - paste-import
  - architecture
  - webrtc-sync
  - mcp-server
  - presets
  - preset-authoring
  - drum-kit-authoring
source:
  - src/state/authoring-guide.ts          # the guides + buildSongPrompt / buildPresetPrompt / buildKitPrompt (pure, no song.ts)
  - src/ui/components/ai-prompt.ts        # createAiPromptOpener (the open/close lifecycle) + createAiPromptButton
  - src/ui/components/ai-prompt-modal.ts  # buildModal — the modal body, loaded on click
  - src/ui/components/ai-prompt-kinds.ts  # what differs between the song, sound and kit windows
  - src/ui/clipboard.ts                   # copyText / flashCopied (shared clipboard util)
  - src/ui/styles/modal.module.css        # .aiText / .aiBrief / .aiActions
  - src/ui/panels/song-panel.ts           # mounts the ✨ AI Prompt button in the io row
  - src/ui/shell/header.ts                # the sound window's opener, handed to the preset manager
  - src/ui/panels/drum-kit-picker.ts      # the kit window's opener, handed to the kit manager
  - public/schema/websynth-song-author.schema.json  # author-dialect schema (cited by the prompt)
  - public/llms.txt                       # discovery pointer for crawling agents
```

## Background / Why

A song file (`.websynth.json`) is a large, structured JSON document. The **✨ AI
Prompt** button in the Song panel hands the user a ready-to-copy prompt that
describes the format precisely enough for any AI agent to author a valid song,
which the user then imports via Song → Import. The prompt is generated **live**
from `ParamBus` + the structural constants so it can never drift from
`registerDefaults()`.

The first version embedded an entire demo song (minified) as a worked example,
which dominated the textarea, and pointed AIs at a relative schema path that only
resolves inside the app. Version 2 kept the prompt short, let the user state
their creative brief inline, and emitted an absolute, host-resolved schema URL.

Version 4 closes the loop. Agents answer in chat and essentially never offer a
download, so "import the JSON it returns via Song → Import" meant saving the
reply to a file first. The modal now ends with a third step that takes the reply
directly — the shared paste fragment from
[paste-import.md](paste-import.md) (REQ-one-paste-fragment-two-placements), the same one behind the Song row's
Paste button.

Version 3 makes the **compact authoring dialect** (see
[song-authoring-dialect.md](song-authoring-dialect.md)) the recommended output:
only the strongest LLMs reliably emit the full canonical grids, while the dialect
is ~40 lines. The prompt-building logic moved to the pure
`src/state/authoring-guide.ts` (importing only `params.ts`/`patterns.ts`, never
`song.ts`) so the MCP server's Node bundle can serve the same guide.

A **sound** gets the same window from the Presets manager
([presets](presets.md) REQ-one-door-for-saving) with the sound guide in the prompt, and
a **drum kit** from the Kits window with the kit guide
([drum-kit-authoring](drum-kit-authoring.md)). It is one window with three sets of
wording, not three windows.

## Requirements

- **REQ-the-modal-leads-with-a-brief-field** — The modal has an editable
  **"Describe your song"** field at the top, seeded only as `placeholder` text
  (a Rockit-style example). Its value is injected into a `SONG REQUEST` section
  at the top of the copyable prompt, updating **live** as the user types.

- **REQ-an-empty-brief-shows-a-placeholder** — When the brief is
  empty/whitespace, `SONG REQUEST` shows a bracketed placeholder line (e.g.
  `[Describe the song you want — …]`) — **not** the example text. Copying
  without typing must never inject the example.

- **REQ-the-prompt-cites-absolute-schema-urls** — The prompt cites **both**
  published JSON Schemas as **absolute** URLs:
  `<origin>/schema/websynth-song-author.schema.json` (author dialect) and
  `<origin>/schema/websynth-song.schema.json` (canonical), where `<origin>` is
  the live `window.location.origin`. Resolution lives in `authoring-guide.ts`
  and is guarded so the module stays safe to import outside a browser (falls
  back to the bare path); `buildAuthoringGuide` also accepts an explicit
  `origin` for non-browser callers (the MCP server).

- **REQ-the-prompt-teaches-the-dialect** — The prompt teaches the **authoring
  dialect as the recommended output**: a complete QUICKSTART example (valid,
  importable) plus the compact format reference lead the prompt; the canonical
  full form (TOP-LEVEL SHAPE, cell types, and the `…`-elided **EXAMPLE SHAPE**
  skeleton) is demoted to an appendix. The prompt text must **not** reference
  the modal's example buttons.

- **REQ-the-params-table-is-generated** — The PARAMS table (one line per
  `ParamBus` id with range/default/value map) and the NOTES/tips section are
  generated live and kept as the format reference; the modal's **Copy Example
  JSON** / **Download Example** buttons still return the full built-in "Mordor"
  demo. The NOTES include a tip that `drum.t{i}.model` swaps a track's voice
  (models 8–12 = conga/bongo/cowbell/ clave/shaker — a percussion section;
  drum-machine.md REQ-a-drum-tracks-algorithm-is-selectable).

- **REQ-the-prompt-card-is-height-capped** — The modal card composes the base
  `.card` (height-capped to `86vh`, internally scrollable) **with** the
  `.cardWide` width variant — the same composition the reusable `Modal` helper
  uses. So on small/short viewports the card fits the screen and scrolls
  internally; the title and every action (incl. Close) stay reachable. On phones
  the prompt/brief textareas are shortened so the actions come into reach with
  little scrolling.

- **REQ-output-rules-guard-weaker-agents** — The OUTPUT RULES are anti-give-up
  guardrails for weaker agents: respond with exactly ONE JSON object and no
  prose; NEVER truncate or emit placeholders; never bail out or summarize.
  They reassure without capping: a full arrangement fits one reply because
  **length lives in the chains** (a bar costs one chain letter), and when output
  is genuinely tight the fallback is to keep the form and reuse banks, never to
  shorten the song. The removed "a complete song is under ~80 lines — this is a
  short task" did stop agents giving up, and it also taught them that a good song
  is a small one: generated songs came back as one bank looping four bars.

- **REQ-the-guide-sets-the-ambition** — (v9) A **SONG CRAFT** section follows the
  QUICKSTART, which it names as the *smallest valid file, there for the syntax*.
  It asks for a finished track rather than a demo loop and says how this format
  gets there: **form** (intro, build, contrast, return, ending), with length fitted
  to the style and the brief and given a concrete scale (a 3-minute song at 120
  BPM in 4/4 is 90 bars) rather than a size limit; **one timeline** (every chain
  the same length, since each loops on its own, with "." for bars a machine sits
  out); **the banks** spent on variations, fills and contrasting sections;
  **layers** (tracks 2–4, the sampler, motion lanes chained per section); and
  **feel**. It closes on the counterweight — more is better only when it is more
  music, not more of the same bar — and shows the form as a worked 64-bar chain.

- **REQ-the-guide-teaches-the-key** — (v9) A **KEY** block documents
  `scale.root`, `scale.type`, `scale.extra` and `chord.voicing` for an author,
  with the facts that decide whether to set them
  ([scale-quantization](scale-quantization.md)): the key is a live filter that
  snaps every played note — the author's own included — so it must be the key the
  notes are in; it applies after a chain transpose, which is what keeps a
  transposed progression diatonic; an outside note the song means (a blue note) is
  what `scale.extra` admits; chromatic (0) is the default and the right choice
  for chromatic material; and chord memory is staging for the player's keyboard
  and the arp, never for the sequencer, and needs poly. For a scale the list lacks it
  teaches the four [user scales](user-scales.md): one number of notes each,
  `scaleNames`, and how a motion lane picks a scale.

- **REQ-the-guide-teaches-the-mix** — Every guide carries one **mix** note
  ([channel-strip](channel-strip.md), [master-limiter](master-limiter.md)),
  because the PARAMS table shows a lane's two gains as two unrelated ranges: each
  lane has a **LEVEL before its effects** (`mixer.level` in dB, which a sound
  carries; `drum.level` and `sampler.level`) and a **MASTER after them**
  (`seq.master`, `drum.master`, `sampler.master`); balance the song on the MASTERs,
  and use a LEVEL for how hard a lane drives its own effects (a sound's own
  or a kit's own loudness, in the preset and kit guides); and loudness is the limiter's `drive`, not a
  pile of gains. The song guide also says that `master.volume` is the player's,
  and the preset guide that only `mixer.level` of these is a sound's.

- **REQ-llms-txt-introduces-the-app** — `public/llms.txt` gives crawling agents
  the app intro, both format names + schema URLs, the grid dimensions and drum
  track names, and points at the in-app AI Prompt for the live PARAMS table
  (which is bus-generated and would drift if duplicated). It also names the
  **hosted MCP endpoint** ([mcp-server](mcp-server.md) REQ-streamable-http-is-one-message-per-post) rather than
  describing the server as repo-only: an agent reaching `llms.txt` under its own
  steam is exactly the reader who can act on a connector URL, and telling it to
  clone a repo instead was the wrong answer the moment the endpoint went up.

- **REQ-the-prompt-modal-is-a-numbered-round-trip** — (v4) The modal is a
  **numbered three-step round trip**: *1 · Describe your song* (the brief), *2 ·
  Copy this prompt into any AI agent* (the prompt + its Copy/example actions),
  *3 · Paste the reply here* — the embedded `buildPasteImport` fragment, wired
  to the same `onSong`/`onPresets` routes the Song panel gives its own Paste
  button. A successful load **closes the modal** (`onDone`) so the user sees
  what landed; a rejected one leaves the modal and the pasted text alone
  ([paste-import](paste-import.md) REQ-a-refused-load-leaves-the-text). The
  Close button moves below the fragment, staying the card's last child.

- **REQ-the-modal-offers-the-connector** — (v6) **The modal offers the
  connector; the prompt text does not.** Above step 1 the card names the hosted
  MCP endpoint (`<origin>/mcp` — resolved like
  REQ-the-prompt-cites-absolute-schema-urls's schema URLs, so a fork points at
  itself) with a Copy button, as the shorter route for an agent that supports
  MCP connectors: it validates and fixes directly instead of round-tripping
  through this modal.

  **The generated prompt is deliberately unchanged**, and that is the load-bearing
  half of this requirement:
  - `buildAuthoringGuide` is what the MCP server's `get_song_format` returns
    ([mcp-server](mcp-server.md) REQ-five-song-tools). A connector pitch there would be read by
    an agent *already connected* — an advert for the tool it is holding.
  - `buildSongPrompt` reaches an agent that by construction has no such
    connector, so the line would cost context on every paste to describe a
    capability the reader lacks, and invites a weaker model to try fetching the
    URL (`GET` answers `405` — [mcp-server](mcp-server.md) REQ-no-sse-every-response-is-one-json-body).
  - It is the same principle REQ-the-prompt-teaches-the-dialect already states for the example buttons: the
    prompt text carries the *format*, never the app's UI.

  The URL is **plain text, never an anchor.** The endpoint answers `POST` only,
  so a click would show a `405` JSON body and read as a broken link.

- **REQ-the-modal-body-loads-on-click** — **The modal body loads on click**
  ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request). `ai-prompt.ts` keeps the button and the
  open/close lifecycle; `ai-prompt-modal.ts` (`buildModal`, with the guide and the
  paste fragment it imports) is fetched on the first click through `loadSurface`,
  so a part that will not load is one report
  ([lazy-load-failure](lazy-load-failure.md)).
  It is **not** warmed on idle: the round trip needs an AI, so offline the modal
  has nothing to offer.

- **REQ-one-window-serves-songs-and-sounds** — The AI Prompt window comes in three
  kinds, `song`, `sound` and `kit`, built by one `buildModal` and one open/close
  lifecycle. What differs is data: the `AI_PROMPTS` table, one entry per kind,
  and `buildModal` never branches on the kind. Each is the numbered round trip
  (REQ-the-prompt-modal-is-a-numbered-round-trip) and takes **any** payload
  back: a preset, a bank or a drum-kit file opens its import review, a song loads as a
  song, from any window. Each window keeps its typed brief while the page is open.

- **REQ-the-sound-window-is-the-short-version** — The sound window has only the
  three steps. It has no example buttons (the guide's QUICKSTART is a complete
  preset, and Export preset sits one window away) and no connector aside: that
  aside promises a round trip without copy-paste, which an agent can keep for a
  song by answering with a share link, and a sound has no share link. Its prompt
  (`buildPresetPrompt`) is the intro, a `SOUND REQUEST` section that follows
  REQ-the-modal-leads-with-a-brief-field and
  REQ-an-empty-brief-shows-a-placeholder, and the sound guide
  ([preset-authoring](preset-authoring.md) REQ-preset-guide-is-generated).

  The drum-kit window is the same, for the same reasons: `buildKitPrompt` is the intro,
  a `DRUM KIT REQUEST` section and the kit guide
  ([drum-kit-authoring](drum-kit-authoring.md) REQ-kit-guide-is-generated).

## Technical design

### Contract / public interface

- `buildAuthoringGuide(bus: ParamBus, origin?: string): string` — pure format
  guide (OUTPUT RULES → QUICKSTART → SONG CRAFT → author format → KEY → NOTES → PARAMS → canonical
  appendix), in `src/state/authoring-guide.ts`. `origin` defaults to
  `window.location.origin` when available, else `''`.
- `buildSongPrompt(bus: ParamBus, brief?: string): string` — pure prompt builder:
  intro + `SONG REQUEST` (the brief, or a bracketed placeholder) + the guide.
  Lives in `authoring-guide.ts`, and that is the only place it is exported from.
- `buildPresetPrompt(bus: ParamBus, brief?: string): string` — the same for a
  sound: intro + `SOUND REQUEST` + `buildPresetGuide`. `buildKitPrompt` is the one for a
  drum kit.
- `createAiPromptOpener(kind: AiPromptKind, bus: ParamBus, routes: AiPromptRoutes): () => void`
  — the lazily-built window of one kind, and the function that opens it (reuses
  the `Modal` classes + Escape/backdrop close). Created once per place that offers
  it, so the window and its brief outlive a close.
- `createAiPromptButton(bus: ParamBus, routes: AiPromptRoutes): HTMLButtonElement`
  — the Song panel's `✨ AI Prompt` button over the `song` opener. `AiPromptRoutes` is
  `Pick<PasteImportOptions, 'onSong' | 'onPresets' | 'onKits'>` (v4, REQ-the-prompt-modal-is-a-numbered-round-trip).
- `aiPromptRoutes(bridge: UiBridge): AiPromptRoutes` — the routes for a window opened
  outside the Song panel, each looked up on the bridge when it is used, since the panels
  assign them after the openers are made.

Modal wiring: an editable brief `<textarea>` (`.aiBrief`) sits above the read-only
prompt `<textarea>` (`.aiText`); an `input` listener rebuilds the prompt value via
the kind's `buildPrompt(bus, brief.value)`. **Copy Prompt** copies the live prompt value
(so the brief is always included). **Copy Example JSON** / **Download Example** use
`Song.toJSON` / `Song.download` of `DEMO_SONGS['Mordor']`.

The ad-hoc card must carry both classes —
`card.className = ${Modal.cardClass} ${Modal.cardWideClass}` — so it inherits the
base `.card` cap/scroll (REQ-the-prompt-card-is-height-capped); `.cardWide` wins on width by source order.

### Prompt shape (sections, in order)

```
intro line (VAST G1-J8)
SONG REQUEST          <- brief or bracketed placeholder (REQ-the-modal-leads-with-a-brief-field/REQ-an-empty-brief-shows-a-placeholder)
OUTPUT RULES          <- anti-give-up guardrails + both absolute schema URLs (REQ-the-prompt-cites-absolute-schema-urls/REQ-output-rules-guard-weaker-agents)
QUICKSTART            <- a complete, valid author-dialect song (REQ-the-prompt-teaches-the-dialect)
SONG CRAFT            <- the ambition: form, one timeline, banks, layers, feel (REQ-the-guide-sets-the-ambition)
COMPACT AUTHOR FORMAT <- the recommended dialect, field-by-field (REQ-the-prompt-teaches-the-dialect)
KEY                   <- scale.root / scale.type / scale.extra / chord.voicing (REQ-the-guide-teaches-the-key)
NOTES                 <- musical tips (REQ-the-params-table-is-generated)
PARAMS                <- live bus.ids()/bus.def() dump (REQ-the-params-table-is-generated)
APPENDIX (canonical)  <- TOP-LEVEL SHAPE, cell types, EXAMPLE SHAPE skeleton with … (REQ-the-prompt-teaches-the-dialect)
```

Everything from OUTPUT RULES down is `buildAuthoringGuide`; `buildSongPrompt`
prepends the intro + SONG REQUEST.

### Layer touchpoints & ordering

- `src/state/authoring-guide.ts` — the prompt/guide text. Imports
  `DRUM_TRACK_LABELS` (state/params) and `SEQ_LENGTH`/`MIN_BANK_COUNT`/`MAX_BANK_COUNT`/`BANK_LABELS`/
  `DRUM_TRACK_COUNT`/`SAMPLER_SLOT_COUNT` (state/patterns). It must **never**
  import `song.ts` (whose `import.meta.glob` demo registration would poison the
  MCP server's Node bundle — same constraint as `song-author.ts`).
- `src/ui/components/ai-prompt-kinds.ts` — the `AI_PROMPTS` table. Imports the two
  prompt builders, plus `Song`/`DEMO_SONGS` (state/song) for the song's example
  buttons. Only the lazy modal imports it.
- `src/ui/components/ai-prompt-modal.ts` — the modal body. The clipboard helpers
  `copyText` / `flashCopied` are imported
  from the shared `src/ui/clipboard.ts` (extracted verbatim so the WiFi pair
  modal can reuse them — see [webrtc-sync.md](webrtc-sync.md)).
- `src/ui/styles/modal.module.css` — `.aiBrief` (small editable textarea) + a small
  label, matching `.aiText` tokens.
- `src/ui/panels/song-panel.ts` — appends `createAiPromptButton(bus, pasteRoutes)`
  to the io row, passing the *same* routes object its Paste button uses.
- `src/ui/shell/header.ts` — creates the `sound` opener over `aiPromptRoutes(bridge)` and
  hands it to the preset manager, whose AI Prompt row closes the manager before opening
  it. `src/ui/panels/drum-kit-picker.ts` does the same with the `kit` opener and the Kits
  window.
- `src/ui/components/paste-import.ts` — the embedded step 3 (v4).

### Persistence

None. The brief is transient in-DOM; it is deliberately **not** persisted and never
enters `ParamBus`, presets, or songs.

## Scenarios (BDD)

```gherkin
Scenario: Absolute, host-resolved schema links (both formats)
  Given the app is served from an origin
  When buildSongPrompt(bus) is generated
  Then it cites "<origin>/schema/websynth-song-author.schema.json" as an absolute URL
  And it cites "<origin>/schema/websynth-song.schema.json" as an absolute URL
# pinned by: tests/ui/ai-prompt.test.ts (buildSongPrompt — both schemas absolute)

Scenario: The dialect leads, with anti-give-up guardrails
  When buildSongPrompt(bus) is generated
  Then the QUICKSTART example uses format "websynth-song-author"
  And the OUTPUT RULES say to respond with exactly ONE JSON object
  And they forbid truncation/placeholder output
  And the author-dialect sections appear before the canonical appendix
# pinned by: tests/ui/ai-prompt.test.ts (buildSongPrompt — dialect first, anti-give-up guardrails)

Scenario: The guards keep an agent going without capping the song (v9, REQ-output-rules-guard-weaker-agents)
  When buildSongPrompt(bus) is generated
  Then the OUTPUT RULES still forbid bailing out and truncating
  And they name no line budget ("under ~80 lines" is gone)
  And their fallback for a tight output keeps the form and reuses banks
# pinned by: tests/ui/ai-prompt.test.ts (the guards keep an agent going without capping the song)

Scenario: SONG CRAFT asks for a finished track (v9, REQ-the-guide-sets-the-ambition)
  When buildSongPrompt(bus) is generated
  Then a SONG CRAFT section follows the QUICKSTART and calls it the smallest valid file
  And it covers form, one timeline, the banks, layers and feel, and says shorter is not better by default
  And its worked chains are each 64 bars long
# pinned by: tests/ui/ai-prompt.test.ts (SONG CRAFT asks for a finished track)

Scenario: The KEY block names the key params and what they act on (v9, REQ-the-guide-teaches-the-key)
  When buildSongPrompt(bus) is generated
  Then a KEY block names "scale.root", "scale.type", "scale.extra" and "chord.voicing"
  And it says the key snaps the author's own notes, after a chain transpose
  And it says chord memory never touches the sequencer
  And its user scale example is a valid song whose notes are the ones it names
# pinned by: tests/ui/ai-prompt.test.ts (the KEY block)

Scenario: A creative brief is injected into SONG REQUEST
  Given a brief "in the style of Rockit, 12-bar loop with breaks"
  When buildSongPrompt(bus, brief) is generated
  Then the brief text appears under the SONG REQUEST heading
# pinned by: tests/ui/ai-prompt.test.ts (buildSongPrompt — a brief is injected)

Scenario: An empty brief yields a placeholder, not the example
  When buildSongPrompt(bus, "") is generated
  Then SONG REQUEST shows a bracketed "[Describe …]" placeholder
  And it does not contain the Rockit example text
# pinned by: tests/ui/ai-prompt.test.ts (buildSongPrompt — bracketed placeholder, not the example)

Scenario: The prompt no longer embeds a full song
  When buildSongPrompt(bus) is generated
  Then it contains the EXAMPLE SHAPE skeleton marker with "…"
  And it is far shorter than Song.toJSON(DEMO_SONGS['Mordor'])
# pinned by: tests/ui/ai-prompt.test.ts (buildSongPrompt — an illustrative skeleton, not a full song)

Scenario: The reply pastes back in the same modal (REQ-the-prompt-modal-is-a-numbered-round-trip)
  When the AI Prompt modal is opened
  Then it holds the paste fragment labelled "3 · Paste the reply here"
  And the Close button is the card's last child
# pinned by: tests/ui/ai-prompt.test.ts, e2e/paste-import.spec.ts

Scenario: Modal stays usable on a small screen
  When the AI Prompt modal is opened
  Then its dialog card carries both the base "card" and "cardWide" classes
  And so it is height-capped and scrolls internally (Close stays reachable)
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: The modal offers the connector as the shorter route (v6, REQ-the-modal-offers-the-connector)
  When the AI Prompt modal is opened
  Then it shows <origin>/mcp with a Copy URL button, above step 1
  And that URL is plain text, never an anchor — the endpoint answers POST only
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: Both guides teach the channel strip (regression, REQ-the-guide-teaches-the-mix)
  When buildAuthoringGuide(bus) and buildPresetGuide(bus) are generated
  Then each says a lane's LEVEL sits before its effects and its MASTER after them
  And the song guide names all six lane gains, the preset guide only "mixer.level"
# pinned by: tests/state/authoring-docs.test.ts

Scenario: The prompt text never mentions the connector (v6, REQ-the-modal-offers-the-connector)
  When buildSongPrompt or buildAuthoringGuide is generated
  Then neither mentions MCP or a connector
  And so get_song_format cannot advertise the tool its own caller is holding,
      and a pasted prompt costs no context describing a capability its reader lacks
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: The sound prompt asks for a sound (REQ-the-sound-window-is-the-short-version)
  When buildPresetPrompt(bus, brief) is generated
  Then the brief appears under SOUND REQUEST, or a bracketed placeholder when it is blank
  And the prompt teaches the websynth-preset format and lists only a sound's parameters
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: The sound window is the same round trip, without the extras (REQ-the-sound-window-is-the-short-version)
  When the sound window is opened
  Then it has the three numbered steps and the paste fragment
  And it has no example buttons and no connector aside
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: The drum-kit prompt asks for a drum kit (REQ-the-sound-window-is-the-short-version)
  When buildKitPrompt(bus, brief) is generated
  Then the brief appears under DRUM KIT REQUEST, or a bracketed placeholder when it is blank
  And the prompt teaches the websynth-drum-kits format and lists only a kit's parameters
  And the kit window has the three steps, no example buttons and no connector aside
# pinned by: tests/ui/ai-prompt.test.ts

Scenario: An AI's sound goes from the Presets window to the Preset menu (REQ-one-window-serves-songs-and-sounds)
  Given the Presets window is open
  When AI Prompt is chosen and a preset in a fenced reply is pasted and confirmed
  Then the AI Prompt window closes and the import review lists that sound
  And after Import it is in the Preset menu
# pinned by: e2e/paste-import.spec.ts, tests/ui/preset-manager-modal.test.ts (the row closes the manager first)

Scenario: A song pasted into the sound window still loads (edge, REQ-one-window-serves-songs-and-sounds)
  Given the sound window is open
  When a song is pasted and confirmed
  Then the song loads and the window closes
# pinned by: e2e/paste-import.spec.ts
```

## Tests & verification

- Unit: `tests/ui/ai-prompt.test.ts`, `tests/state/authoring-docs.test.ts` (the
  guide's generated notes) — `npm test`
- Typecheck: `npm run typecheck`
- Manual: dev server → Song panel → ✨ AI Prompt — type in the brief and watch the
  `SONG REQUEST` section update; confirm the schema line is a full `http(s)://…`
  URL; confirm the example buttons still return the full demo.

## Open questions / future

- Optionally let the brief seed from the current loaded song's name/mood. Not
  built: the brief is the player's own words, and pre-filling it guesses at what
  they want next.
- A one-click "open in <AI tool>" deep link. Not built: it would name one
  vendor's product on a control ([control-labels](control-labels.md)) and depend
  on a URL format that vendor can change.
