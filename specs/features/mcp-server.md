# MCP server (song authoring & validation, local stdio + public HTTP)

```yaml
id: mcp-server
status: implemented
version: 11
owner: tooling
related:
  - song-authoring-dialect
  - preset-authoring
  - drum-kit-authoring
  - param-catalogue
  - song-share-link
  - ai-prompt
  - untrusted-input
  - midi-file-reader
  - midi-import         # draft_midi is the app's own drafter
  - pwa-install
  - ../decisions/adr-003-no-runtime-dependencies
  - ../decisions/adr-013-authoring-dialect-input-only
  - ../decisions/adr-015-untrusted-input-is-bounded
  - ../decisions/adr-020-remote-mcp-is-authless-and-read-only
source:
  - scripts/mcp/websynth-mcp.mjs      # local entry: stdio framing (REQ-stdio-is-newline-delimited-json-rpc)
  - scripts/mcp/websynth-mcp-http.mjs # local entry: HTTP, self-building (REQ-streamable-http-is-one-message-per-post)
  - scripts/mcp/app.js                # deployed entry: HTTP, prebuilt bundle only (REQ-the-request-path-is-not-matched)
  - scripts/mcp/core.mjs              # shared: staleness check + child-process self-build
  - scripts/mcp/http.mjs              # Streamable HTTP transport + bounds (REQ-the-http-transport-is-stateless/REQ-the-public-endpoint-is-bounded-not-authenticated)
  - scripts/mcp/rpc.mjs               # pure JSON-RPC 2.0 / MCP dispatch (both transports)
  - scripts/mcp/tools.mjs             # makeTools(core) — the song, preset and kit tools
  - scripts/mcp/song-core-entry.ts    # the pure song core the lib bundle re-exports
  - scripts/mcp/vite.lib.config.ts    # ES lib build → scripts/mcp/dist/song-core.mjs
  - src/state/limits.ts               # MAX_MCP_* — the bounds, per untrusted-input REQ-the-limits-are-one-module
  - .mcp.json                         # repo-root registration for Claude Code
```

`scripts/mcp/**` and `.mcp.json` are **not** SDD-gated paths — `sdd-guard.mjs`
watches `src/**` and `public/worklets/**` — but this spec is their source of
truth anyway: treat a change to any of them as a change to this spec. That
matters more here than the exemption suggests, because `http.mjs` is the trust
boundary of a public endpoint (REQ-the-public-endpoint-is-bounded-not-authenticated) and nothing automated will stop an edit
to it landing without one.

## Background / Why

AI agents that can call tools do far better with a **feedback loop** than with
one-shot generation: fetch the format, emit a song, validate it, fix the
errors, save the file. The MCP server exposes exactly that loop over the
Model Context Protocol — v2 exposes it for **sounds** as well as songs
([preset-authoring](preset-authoring.md)), because a preset is the other half
of what this synth stores and it was the half an agent could not write. It is **hand-rolled and zero-dependency** (ADR-003):
plain JSON-RPC 2.0, no SDK. The app's
song core (`src/**`) can't run under plain Node (extensionless TS imports), so
the server builds a small **Vite lib bundle** of the *pure* song subtree on
first run and imports that.

**v8 publishes it.** Everything above was reachable only by someone who had
cloned the repo and run `npm install` — which is backwards for tools that serve
the *published* guides, the *published* parameter catalogue and validators for a
*published* document format. There is now a second transport (Streamable HTTP)
behind `https://vast.status201.com/mcp`, addable with
`claude mcp add --transport http websynth https://vast.status201.com/mcp` or as a
Claude.ai custom connector. It is **authless and read-only**, and
[ADR-020](../decisions/adr-020-remote-mcp-is-authless-and-read-only.md) owns why
those two go together. `createDispatcher` was already transport-agnostic, so the
protocol half was reused unchanged; what is new is framing, bounds and the
question of which tools a stranger may call.

## Requirements

- **REQ-two-transports-one-dispatcher** — (v8) **Two transports, one
  dispatcher.** `createDispatcher` (`rpc.mjs`) maps a parsed JSON-RPC message to
  a response object and knows nothing about framing; both transports are thin
  shells around it, and REQ-initialize-echoes-the-protocol-version's protocol
  behaviour is therefore identical on each. A transport chooses only two things:
  how a message arrives, and which tool profile it serves
  (REQ-the-remote-profile-is-read-only).

- **REQ-stdio-is-newline-delimited-json-rpc** — **stdio** (local):
  newline-delimited JSON-RPC 2.0, one JSON object per line, per the MCP spec.
  `stdout` carries **protocol frames only**; every log/diagnostic goes to
  `stderr` — including anything Vite would print during the self-build, which
  cannot reach the protocol stream at all: the build child's `stdout` *and*
  `stderr` are both piped into the server's `stderr` (`logLevel: 'silent'` and
  the process-wide `console` redirect remain as belt-and-braces). When stdin
  closes, every request already read is still answered, and the server exits
  only once `stdout` has drained. This is the
  profile `.mcp.json` registers (REQ-mcp-json-registers-the-server) and it keeps
  **all fifteen** tools.

- **REQ-streamable-http-is-one-message-per-post** — **Streamable HTTP**
  (remote): one JSON-RPC message per `POST`, one JSON response per request, no
  SSE and no session (REQ-the-http-transport-is-stateless). Logs go to
  `stdout`/`stderr` freely — there is no protocol stream to poison, which is the
  one rule that does *not* carry over from
  REQ-stdio-is-newline-delimited-json-rpc. It serves the read-only
  **twelve**-tool profile (REQ-the-remote-profile-is-read-only) and is bounded by
  REQ-the-public-endpoint-is-bounded-not-authenticated.

- **REQ-initialize-echoes-the-protocol-version** — `initialize` echoes the
  client's `protocolVersion` when the server knows it, else answers
  `"2025-06-18"`; capabilities are `{tools: {}}`. `notifications/initialized`
  (and all notifications) get no response; `ping` returns `{}`; unknown methods
  get `-32601`; a malformed line gets `-32700`.

- **REQ-local-entries-self-build-the-core** — The **local** entries self-build
  `scripts/mcp/dist/song-core.mjs` when the bundle is missing or older than any
  file under `scripts/mcp/song-core-entry.ts`, `src/state/**` or `src/utils/**`.
  A clean checkout therefore needs only `npm install` before registering the
  server. The build runs in a **child process** (`node
  node_modules/vite/bin/vite.js build --config …`), never in the server itself:
  Vite bundles with rolldown, whose native binding the OS locks for the lifetime
  of the process that loaded it. In a server that outlives the client's session,
  an in-process build pins `node_modules` for hours and the user's next `npm ci`
  fails with `EPERM` on a file no tool names. Nothing long-lived here may load a
  native module. A missing `vite` binary fails fast, naming `npm install`.
  The check and the build live in `core.mjs` as `loadCore({selfBuild})`, shared
  by both local entries. **The deployed entry passes `selfBuild: false`** and
  *throws* on a missing bundle instead of building one: production has no
  `node_modules` to build from, and a server that shells out to a bundler on an
  unauthenticated request would be a far worse thing than a server that refuses
  to start.

- **REQ-song-core-entry-exports-only-pure-code** — `song-core-entry.ts`
  re-exports only the **pure** core: `validateSongFile`,
  `isAuthorSong`/`expandAuthorSong`, `compactSongForExport`,
  `buildAuthoringGuide`, `ParamBus`/`registerDefaults`, plus the preset
  half — `validatePresetPayload`, `expandPresetParams`, `defaultPatchParams`,
  `buildPresetGuide`, `buildPresetFile`/`buildBankFile`,
  `presetFilename`/`bankFilename`, and the kit half — `buildKitGuide`,
  `validateKitsPayload`, `buildKitsFile`, `kitsFilename`. It must never (transitively) import
  `src/state/song.ts` — its `import.meta.glob` demo registration doesn't bundle
  for Node. `src/state/preset.ts` is likewise never pulled in (it opens
  `localStorage`); only its `Snapshot` **type** is used, which erases.

- **REQ-five-song-tools** — Five song tools, all built by `makeTools(core)` with
  the core **injected** (unit-testable without the bundle):
  - `get_song_format` — the live authoring guide
    (`new ParamBus()` + `registerDefaults` + `buildAuthoringGuide(bus, baseUrl)`).
  - `validate_song` — `{ok, errors[]}` for either format. A validation failure
    is a **successful** call (`isError: false`) so the model reads the errors
    and fixes the song rather than treating the call as crashed.
  - `expand_song` — author dialect → canonical compact JSON, at the lowest
    version that holds the content (song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits). The tool
    **description names no version** — a literal there is model-visible and drifts
    on every format bump, which it did (it advertised "v3" through v4, v5 and v6).
  - `save_song` — validate (either format), write
    `<safe-name>.websynth.json` (canonical compact), return the absolute path.
  - `make_share_link` — canonical compact JSON → `node:zlib.deflateRawSync` →
    base64url → `<base>/#song=…` (the wire format of song-share-link.md). Given a
    `preset` instead (exactly one of the two), the sparse sound file →
    `<base>/#preset=…` (preset-share-link.md REQ-an-agent-can-share-a-sound);
    base URL from `$WEBSYNTH_BASE_URL`, default the published site (REQ-base-url-defaults-to-the-published-site).

- **REQ-four-preset-tools** — (v2) Four **preset** tools, same shape and same "a
  failed validation is a successful call" rule (see
  [preset-authoring](preset-authoring.md)), listed after the song five:
  - `get_preset_format` — `buildPresetGuide(bus, baseUrl)`.
  - `validate_preset` — `{ok, kind, name, presets[], errors[], warnings[]}`
    against the live registry (invented ids and out-of-range values are errors).
  - `expand_preset` — sparse → the **complete** preset/bank file the app exports.
  - `save_preset` — validate + expand + write `<name>.preset.websynth.json` or
    `<name>.bank.websynth.json` (chosen by the payload's own format), returning
    the absolute path. `dir` defaults to the server working directory, like
    `save_song`.
  All preset tools and `get_song_format` share **one** `ParamBus` +
  `registerDefaults` per process — the registry is read-only here.

- **REQ-three-kit-tools** — (v11) Three **drum-kit** tools, listed last, with the same
  rules as the preset four ([drum-kit-authoring](drum-kit-authoring.md)
  REQ-mcp-serves-kit-tools says why there is no fourth):
  - `get_kit_format` — `buildKitGuide(bus, baseUrl)`.
  - `validate_kit` — `{ok, name, kits[], errors[], warnings[]}` against the live
    registry. `kits` are the names the app will give them.
  - `save_kit` — validate + write `<name>.kits.websynth.json`, returning the absolute
    path. It takes `dir` like the other two writers.

- **REQ-an-mcp-write-stays-in-the-working-directory** — (v4) **A write stays
  inside the working directory.** `save_song`, `save_preset` and `save_kit` sanitize
  the *filename* (`safeName`) **and** contain the `dir` argument: `resolve(cwd,
  dir)` must remain under `cwd` or the call fails without writing
  (`isAbsolute(relative(cwd, target))` is what catches another Windows drive
  letter, where `relative` returns an absolute path rather than `..`). `dir` is
  already documented as "the server working directory", so containment is the
  contract — it just wasn't enforced, and `mkdirSync(…, {recursive:true})` would
  happily create the path on the way out. The caller is a model, and a model
  summarising a hostile song file is a prompt-injection route to an arbitrary
  file write ([untrusted-input](untrusted-input.md)
  REQ-mcp-writes-stay-in-the-working-directory).

- **REQ-get-params-is-shared-by-both-halves** — (v5) One **shared** tool ahead
  of both halves: `get_params` returns `buildParamCatalog(bus)` as JSON
  ([param-catalogue](param-catalogue.md) REQ-mcp-serves-the-catalogue). The two
  `get_*_format` tools serve *prose* — an agent that wants a range to compute
  against had to parse a comment out of the PARAMS table, and `taper`, `curve`
  and `unit` were not in that text at all. It shares the same per-process bus as
  the rest.

- **REQ-base-url-defaults-to-the-published-site** — (v5) `baseUrl` defaults to
  the **published site**, not `http://localhost:5173`. Every schema URL the
  guides cite is built from it, so the old default handed the model dead links
  unless a dev server happened to be running — the one thing a *published*
  schema must not do. `$WEBSYNTH_BASE_URL` still overrides, which is how a local
  dev server or a fork's host is pointed at.

- **REQ-tool-input-errors-are-json-rpc-errors** — Tool *input* errors (unknown
  tool, missing argument) are JSON-RPC errors; tool *runtime* failures return
  `isError: true` with the message in `content` (per MCP). Unparseable `song`
  JSON strings count as validation results (`{ok:false, errors:[…]}`), not
  crashes.

- **REQ-mcp-json-registers-the-server** — `.mcp.json` at the repo root registers
  the server for Claude Code (`node scripts/mcp/websynth-mcp.mjs`); the README
  documents wiring for other MCP clients. `scripts/mcp/dist/` is gitignored.

- **REQ-a-valid-song-can-still-be-wrong** — (v6) **A song that validates can
  still be wrong, and the agent is told.** `validate_song` returns `{ok,
  errors[], warnings[]}` and `save_song` adds `warnings[]` to its success
  payload, carrying [untrusted-input](untrusted-input.md)
  REQ-an-unresolvable-target-warns's unresolvable automation targets. This
  closes the authoring loop's one silent hole: an `xy` or `motionTracks` target
  naming a parameter that does not exist used to come back `{ok:true,
  errors:[]}` and then move nothing at play time, which an agent has no way to
  discover — it cannot hear the result. `expand_song` keeps returning the song
  **text alone** (its output is parsed, so a wrapper object would be a breaking
  change); its description points at `validate_song` for warnings. Warnings
  never set `ok:false` — [untrusted-input](untrusted-input.md)
  REQ-an-unresolvable-target-warns owns why.

- **REQ-the-http-transport-is-stateless** — (v8) **The HTTP transport is
  Streamable HTTP, stateless.** `createRequestListener({dispatch, version,
  origins, limits})` returns a `(req, res)` handler — no socket needed to test
  it. The contract:

  | Request | Response |
  | --- | --- |
  | `POST` + `content-type: application/json`, body one JSON-RPC message | `200 application/json`, the JSON-RPC response |
  | `POST` where `dispatch` returns `null` (a notification) | `202`, empty body |
  | `POST` with an unparseable body | `400` + JSON-RPC `-32700` |
  | `POST` with any other content type | `415` |
  | body over `MAX_MCP_REQUEST_BYTES` | `413`, socket destroyed **mid-stream** |
  | over `MAX_MCP_REQUESTS_PER_MINUTE` for that IP | `429` + `Retry-After` |
  | `Origin` present and not allowlisted | `403` |
  | `GET` / `DELETE` on the MCP path | `405` + `Allow: POST` |
  | `OPTIONS` | `204` + CORS preflight headers |
  | `GET /healthz` | `200 {"ok":true,"version":"…"}` |
  | any other method | `405` + `Allow: POST` |

  There is deliberately **no `404`**. REQ-the-request-path-is-not-matched means the path is not routed on, so
  the server has no notion of a path being "wrong" — every non-`POST` is
  answered by method, not by location.

- **REQ-no-mcp-session-id-is-issued** — **No session.** No `Mcp-Session-Id` is
  ever issued. There is no per-connection state to key one on: the single
  lazily-created `ParamBus` inside `makeTools` is read-only and shared per
  process. The MCP spec permits the omission, and it means no session table to
  bound and no eviction policy.

- **REQ-no-sse-every-response-is-one-json-body** — **No SSE.** Every response is
  a single JSON body, so nothing depends on a reverse proxy declining to buffer.
  `GET` answering `405` is the spec's sanctioned way to say "this server offers
  no server-initiated stream", and it doubles as the reason the service worker
  can never cache this path ([pwa-install](pwa-install.md)
  REQ-service-worker-is-registered — a 405 is not a cacheable 200).

- **REQ-an-absent-origin-is-allowed** — **`Origin` absent is allowed; `Origin`
  present must match.** Claude calls server-side and sends none, so requiring
  the header would break the only client that matters. When a browser *does*
  send one it must be in the allowlist (the published site, plus loopback for
  the MCP Inspector), else `403`. That is the spec's DNS-rebinding defence, and
  it is a browser-only concern by construction.

- **REQ-the-protocol-version-header-is-ignored** — **`MCP-Protocol-Version` is
  ignored.** Not read and discarded — never consulted. `rpc.mjs` behaves
  identically at every revision it knows and `initialize` already negotiates
  (REQ-initialize-echoes-the-protocol-version), so there is nothing the header
  could change; validating it would only give a client newer than this file a
  way to be refused for no reason.

- **REQ-the-request-path-is-not-matched** — **The path is not matched.** Any
  path accepts the `POST` (`/healthz` excepted), because the same process is
  reached at `/mcp` behind the production proxy, at `/` on the origin server,
  and at whatever a developer types locally. Hard-matching `/mcp` would make the
  deployment topology a code constant. Nor is the path parsed as a URL: it is
  only compared, as text before any `?`, with `/healthz`, so a request target
  that is no valid URL path (`//`, which the proxy makes of `/mcp/`) is
  answered like any other and can never throw out of the listener.

- **REQ-the-remote-profile-is-read-only** — (v8) **The remote profile is
  read-only, and named.** `makeTools(core, {allowWrites})` defaults
  `allowWrites` to **`true`**, so the stdio profile and every existing test are
  untouched. The HTTP entries pass `false`, which omits exactly `save_song`,
  `save_preset` and `save_kit` and leaves these twelve, in this order: `get_params`,
  `get_song_format`, `validate_song`, `expand_song`, `make_share_link`,
  `read_midi` and `draft_midi` (both without their `path` argument —
  REQ-read-midi-reads-a-file-for-an-arranger), `get_preset_format`,
  `validate_preset`, `expand_preset`, `get_kit_format`, `validate_kit`.

  This is not defensive trimming. The write tools are *meaningless* remotely:
  REQ-an-mcp-write-stays-in-the-working-directory contains a write to the server's working directory, and on a shared
  public host that is not a directory any caller can retrieve a file from. It
  would be a disk-filling vector in exchange for an artifact nobody collects.
  `make_share_link` is the remote answer to "give me the result" — it returns a
  URL that loads the song, which a stranger can actually open.
  ADR-020 owns the reasoning, including why read-only is what makes authless
  defensible.

- **REQ-read-midi-reads-a-file-for-an-arranger** — (v9) **`read_midi` reads a
  Standard MIDI File and returns the arranger's summary** of
  [midi-file-reader](midi-file-reader.md): `parseMidiFile` then `analyzeMidi`,
  as JSON. It sits after `make_share_link` in the song half. Arguments: exactly
  one of `base64` (the file's bytes) or `path`, plus `fromBar`, `toBar` and
  `channels` passed through to the analysis window.
  - **`path` exists only on the local profile** — the same `allowWrites` switch
    as REQ-the-remote-profile-is-read-only, because both mean "this server shares
    a disk with its caller". On the remote profile the property is absent from
    the schema, and a `path` argument is refused like any other bad argument.
    Locally it may point anywhere (a `.mid` usually sits in Downloads, not the
    repo): it is a **read**, its size is checked with `stat` against
    `MAX_MIDI_FILE_BYTES` before a byte is read, and nothing of a file that is
    not a MIDI file reaches the reply — the parse fails on its first four bytes
    and the error names the expected `MThd`, never what was found.
  - `base64` is decoded and its length checked against the same cap. Remotely the
    request body cap (REQ-the-public-endpoint-is-bounded-not-authenticated) is
    hit first; a MIDI file is tens of kilobytes.
  - A bad argument (neither or both of `path`/`base64`, `path` remotely) and a
    file that does not parse are both **successful** calls returning `{ok:false,
    errors}`, the rule `validate_song` follows; a `path` that cannot be read is a
    runtime failure (`isError`), like an unwritable save.

- **REQ-draft-midi-drafts-a-song** — (v10) **`draft_midi` drafts a song from a
  Standard MIDI File** with the app's own drafter: `parseMidiFile`, then
  `draftMidiSong` ([midi-import](midi-import.md)). It returns `{ok, song, report,
  warnings}`, where `song` is a `websynth-song-author` file and `report` is the
  drafter's account of what was dropped, cut short or approximated. It sits after
  `read_midi`, and takes its file the same way: `base64`, or `path` on the local
  profile only, under the same bounds and error rules
  (REQ-read-midi-reads-a-file-for-an-arranger).
  - `channels` (1-16) and `drums` choose the parts. Left out, they default to
    `defaultMidiParts`, the same parts the app's review starts with.
  - `name` defaults to the file name without its extension, or `MIDI draft` for
    `base64`. The drafter cleans and caps it like every name
    ([untrusted-input](untrusted-input.md) REQ-names-are-capped). `channels` holds
    at most sixteen entries.
  - A selection that leaves nothing to play (no melodic channel with notes, and no
    playable drum) is `{ok:false, errors}`, not an empty song.
  - The draft carries **no sound**: its `patch` is empty, so its `params` hold
    only what the drafter decides (transport, lane rates, drum models, voicing,
    and the tempo track's motion settings).
    The agent adds the sound, which is the half of the job the drafter cannot do,
    then validates, saves or shares the song with the other tools.

- **REQ-the-public-endpoint-is-bounded-not-authenticated** — (v8) **The public
  endpoint is bounded, not authenticated.** There is no auth (ADR-020); the
  bounds are the whole defence, and they live in `src/state/limits.ts` like
  every other bound in this repo ([untrusted-input](untrusted-input.md)
  REQ-the-limits-are-one-module/REQ-the-public-endpoint-is-bounded):
  `MAX_MCP_REQUEST_BYTES`, `MAX_MCP_REQUESTS_PER_MINUTE`, `MAX_MCP_RATE_KEYS`,
  `MAX_MCP_REQUEST_MS`. Three rules make them real:
  - The body cap is enforced **while reading**, against a running byte count, so
    an oversized upload dies in transit rather than after being buffered — the
    same rule `compression.ts` and `zip.ts` obey for the same reason.
  - **The rate limiter is itself bounded.** Its fixed-window map holds at most
    `MAX_MCP_RATE_KEYS` entries and evicts; an unbounded IP-keyed map on a public
    endpoint is a memory-exhaustion vector, which is precisely the class of bug
    ADR-015 exists to catch. The limiter must not become the leak.
  - The client IP is the **first** `X-Forwarded-For` hop, falling back to
    `socket.remoteAddress`. That is only trustworthy because the deployed nginx
    *overwrites* the header rather than appending
    (`proxy_set_header X-Forwarded-For $remote_addr`) — a fact the code cannot
    enforce, so it is written down beside the directive in `DEPLOYMENT.md`.

  A rejected request is an **HTTP status**, not a JSON-RPC error — the one
  exception being the `-32700` parse-error body, which the protocol requires.

## Technical design

### Contract / public interface

```yaml
rpc.mjs:
  createDispatcher: '({name, version, tools}) => async (msg) => response | null'
  # tools: [{name, description, inputSchema, handler(args) => Promise<{content, isError?}>}]
tools.mjs:
  makeTools: '(core, {baseUrl?, cwd?, allowWrites?}?) => Tool[]'   # allowWrites defaults true (REQ-the-remote-profile-is-read-only)
core.mjs:
  loadCore: '({selfBuild}?) => Promise<Core>'   # selfBuild:false throws on a missing bundle (REQ-local-entries-self-build-the-core)
http.mjs:
  createRequestListener: '({dispatch, version, origins?, limits?}) => (req, res) => void'
song-core-entry.ts: 're-exports the pure core (REQ-song-core-entry-exports-only-pure-code) + the MAX_MCP_* limits'
websynth-mcp.mjs:      'stdio loop: readline → JSON.parse → dispatch → stdout line'
websynth-mcp-http.mjs: 'local HTTP entry (self-building)'
app.js:                'deployed HTTP entry (prebuilt bundle only)'
```

### Layer touchpoints & ordering

```yaml
stdio (local):   websynth-mcp.mjs -> loadCore({selfBuild:true})       # REQ-stdio-is-newline-delimited-json-rpc, REQ-local-entries-self-build-the-core
                 -> makeTools(core, {cwd})                            # 15 tools
                 -> createDispatcher -> readline loop
http  (local):   websynth-mcp-http.mjs -> loadCore({selfBuild:true})  # REQ-streamable-http-is-one-message-per-post
                 -> makeTools(core, {allowWrites:false})              # 12 tools, REQ-the-remote-profile-is-read-only
                 -> createDispatcher -> createRequestListener -> :8787
http  (public):  app.js -> loadCore({selfBuild:false})                # REQ-local-entries-self-build-the-core, throws if absent
                 -> makeTools(core, {allowWrites:false})
                 -> createDispatcher -> createRequestListener
                 -> Passenger -> nginx `location ^~ /mcp`             # DEPLOYMENT.md
```

`rpc.mjs`/`tools.mjs` never touch a transport themselves, so they stay pure for
unit tests, and `http.mjs` takes `dispatch` as an argument for the same reason.
Order matters in one direction only: the bounds (REQ-the-public-endpoint-is-bounded-not-authenticated) are applied **before**
the body is read, and the body is parsed before `dispatch` is ever called.

### Persistence

`scripts/mcp/dist/song-core.mjs` (gitignored build artifact) and the
`save_song` output file. Nothing else — and the HTTP transport writes neither
(REQ-the-remote-profile-is-read-only), so the deployed server touches no disk at all after boot.

## Scenarios (BDD)

```gherkin
Scenario: Initialize handshake
  Given the server is running over stdio
  When the client sends initialize with protocolVersion "2025-06-18"
  Then the response echoes "2025-06-18", capabilities {tools:{}}, and serverInfo
# pinned by: tests/mcp/integration.test.ts (over real stdio), tests/mcp/rpc.test.ts

Scenario: Validation failure is a successful tools/call
  When tools/call validate_song receives a song with a bad note
  Then the response has isError absent/false
  And its text payload is {"ok":false,"errors":[…]} naming the bad field
# pinned by: tests/mcp/tools.test.ts, tests/mcp/integration.test.ts

Scenario: expand_song returns canonical compact JSON
  When tools/call expand_song receives a valid author-dialect song
  Then the text payload parses as format "websynth-song", version 3
       (that song uses no post-v3 field — see song-authoring-dialect.md REQ-the-emitted-version-is-the-lowest-that-fits;
        this is the expansion's floor, not the canonical version)
  And it passes validate_song
# pinned by: tests/mcp/tools.test.ts (expand_song)

Scenario: A preset with an invented parameter id fails validation (v2)
  When tools/call validate_preset receives params naming "osc1.shape"
  Then isError is absent/false
  And the payload is {"ok":false,"errors":[…]} naming that id
# pinned by: tests/mcp/tools.test.ts, tests/mcp/integration.test.ts

Scenario: save_preset picks the extension from the payload (v2)
  When tools/call save_preset receives a websynth-preset-bank payload
  Then the written path ends in .bank.websynth.json
  And its params are expanded to the complete patch
# pinned by: tests/mcp/tools.test.ts (save_preset)

Scenario: The kit tools check, name and write a drum kit (v11, REQ-three-kit-tools)
  When tools/call validate_kit receives a kit with an invented parameter id
  Then isError is absent/false and the payload is {"ok":false,"errors":[…]} naming that id
  And a valid kit saved with save_kit lands in <name>.kits.websynth.json
# pinned by: tests/mcp/tools.test.ts

Scenario: A save cannot escape the working directory (v4)
  Given save_song, save_preset or save_kit called with dir '../..' or an absolute path
  Then the call fails and no file or directory is created
  And dir 'sub/dir' still writes normally
# pinned by: tests/mcp/tools.test.ts

Scenario: A dead automation target comes back as a warning (v6, REQ-a-valid-song-can-still-be-wrong)
  Given a song whose xy.x is "filter.cuttoff" and whose motionTracks names "not.a.param"
  When validate_song runs
  Then ok is true and errors is empty
  And warnings names both ids, so the agent can fix a lane it cannot hear
# pinned by: tests/mcp/tools.test.ts

Scenario: read_midi summarises a file passed as base64 (v9, REQ-read-midi-reads-a-file-for-an-arranger)
  When tools/call read_midi receives a small SMF as base64
  Then the payload is the analysis: ok true, bpm, meter, channels, grid and a bar listing
  And a file that is not MIDI returns ok false with isError absent, naming MThd and nothing of the bytes
# pinned by: tests/mcp/tools.test.ts

Scenario: path is local-only (v9, REQ-read-midi-reads-a-file-for-an-arranger)
  Given the local profile, read_midi with a path to a .mid outside the working directory reads it
  And an over-size file at that path is refused before it is read
  Given the remote profile, read_midi's schema has no path, and a path argument returns ok false
  And neither or both of path/base64 returns ok false
# pinned by: tests/mcp/tools.test.ts

Scenario: draft_midi drafts a song an agent can finish (v10, REQ-draft-midi-drafts-a-song)
  When tools/call draft_midi receives a small SMF as base64
  Then the payload is ok true with a websynth-song-author song and a report
  And the song's params hold no sound, and expandAuthorSong accepts it
  And channels, drums and name choose the parts and the name; a path names the song after the file
  And bad arguments, a selection with nothing to play and a file that is not MIDI return ok false, never isError
  And over real stdio the built core drafts too
# pinned by: tests/mcp/tools.test.ts, tests/mcp/integration.test.ts

Scenario: Unknown method
  When the client sends method "resources/list"
  Then the response error code is -32601
# pinned by: tests/mcp/rpc.test.ts, tests/mcp/integration.test.ts

Scenario: The same handshake works over HTTP (v8, REQ-two-transports-one-dispatcher/REQ-the-http-transport-is-stateless)
  Given the HTTP transport is serving
  When a client POSTs initialize, then tools/list, then tools/call validate_song
  Then each answers 200 application/json with the same JSON-RPC payload stdio gives
  And no Mcp-Session-Id header is ever set
# pinned by: tests/mcp/http.test.ts

Scenario: A notification over HTTP is accepted, not answered (v8, REQ-the-http-transport-is-stateless)
  When a client POSTs notifications/initialized
  Then the response is 202 with an empty body
# pinned by: tests/mcp/http.test.ts

Scenario: The remote profile has no write tools (v8, REQ-the-remote-profile-is-read-only)
  When tools/list runs against the HTTP transport
  Then it lists exactly the twelve read-only tools, in REQ-the-remote-profile-is-read-only's order
  And save_song, save_preset and save_kit are absent
  And tools/call save_song answers -32602 (unknown tool), never a write
# pinned by: tests/mcp/http.test.ts, tests/mcp/tools.test.ts

Scenario: The local profile is unchanged by the remote one (v8, REQ-the-remote-profile-is-read-only)
  When makeTools is called with no allowWrites option
  Then it returns all fifteen tools in the original order
# pinned by: tests/mcp/tools.test.ts, tests/mcp/integration.test.ts

Scenario: An oversized body dies in transit (v8, REQ-the-public-endpoint-is-bounded-not-authenticated)
  Given a POST whose body exceeds MAX_MCP_REQUEST_BYTES
  Then the response is 413
  And the request was refused while streaming — the whole body is never buffered
# pinned by: tests/mcp/http.test.ts

Scenario: A flood is rate-limited per IP (v8, REQ-the-public-endpoint-is-bounded-not-authenticated)
  Given MAX_MCP_REQUESTS_PER_MINUTE requests from one X-Forwarded-For address
  When one more arrives from that address
  Then it answers 429 with Retry-After
  And a request from a different address still answers 200
# pinned by: tests/mcp/http.test.ts

Scenario: The rate limiter cannot itself be made to leak (v8, REQ-the-public-endpoint-is-bounded-not-authenticated)
  Given requests from more distinct addresses than MAX_MCP_RATE_KEYS
  Then the limiter's tracked-key count never exceeds MAX_MCP_RATE_KEYS
# pinned by: tests/mcp/http.test.ts

Scenario: Claude's own request has no Origin, and is allowed (v8, REQ-an-absent-origin-is-allowed)
  When a POST arrives with no Origin header at all
  Then it answers 200
  But a POST with Origin "https://evil.example" answers 403
# pinned by: tests/mcp/http.test.ts

Scenario: GET offers no stream, so nothing can cache it (v8, REQ-no-sse-every-response-is-one-json-body)
  When a client GETs the MCP path
  Then it answers 405 with Allow: POST
  And the service worker's strategyFor classifies that path as passthrough
# pinned by: tests/mcp/http.test.ts, tests/pwa/sw.test.ts

Scenario: A request target that is no URL cannot take the server down (REQ-the-request-path-is-not-matched, regression)
  When a POST arrives for the target "//" (or "//[")
  Then it is answered like a POST to any other path
  And the server still answers the next request
# pinned by: tests/mcp/http.test.ts

Scenario: Self-build keeps stdout protocol-pure
  Given a checkout with no scripts/mcp/dist bundle
  When the server starts and a client completes the handshake
  Then every stdout line parses as a JSON-RPC message
# pinned by: tests/mcp/integration.test.ts (the self-build) — its beforeAll
#            deletes scripts/mcp/dist, so every run takes this path

Scenario: A rebuild leaves node_modules replaceable (v7, REQ-local-entries-self-build-the-core, regression)
  Given a stale scripts/mcp/dist bundle
  When the server starts and rebuilds it
  Then the build ran in a child process that has since exited
  And the long-running server holds no native module under node_modules open
  And `npm ci` can replace node_modules while that server is still connected
# NOT AUTOMATED. tests/mcp/integration.test.ts does now exercise the self-build
# (it deletes the bundle first), but it cannot pin THIS claim: asserting that
# node_modules is replaceable means running `npm ci` against the live checkout
# while the server holds it, which would tear the suite's own dependencies out
# from under it. Verify by hand: delete scripts/mcp/dist, start the server, then
# run `npm ci` while it stays connected. See Open questions.
```

## Tests & verification

- Unit: `tests/mcp/rpc.test.ts` (dispatch), `tests/mcp/tools.test.ts` (tools
  against the real src core, imported directly under Vitest — no bundle
  needed) — `npm test`
- Integration: `tests/mcp/integration.test.ts` — deletes `scripts/mcp/dist`,
  spawns the server so it self-builds (REQ-two-transports-one-dispatcher/REQ-local-entries-self-build-the-core), then drives initialize →
  tools/list → validate_song over real stdio, asserting every stdout line is a
  JSON-RPC frame. The bundle is deliberately NOT pre-built: that used to be how
  the suite kept itself fast, but the build has to run either way, and running
  it inside the server is what makes the protocol-purity claim testable.
- Unit (v8): `tests/mcp/http.test.ts` — drives `createRequestListener` over a
  real ephemeral `node:http` server (the bounds are about sockets, so a fake
  `req`/`res` would pin the wrong thing): the handshake, `202` on a
  notification, `400`/`-32700`, `415`, `405` + `Allow`, `413` at the byte cap,
  `429` at the rate cap, the key-count ceiling, `Origin` present/absent, and the
  twelve-tool profile.
- Manual: in Claude Code (this repo's `.mcp.json`) run `get_song_format`, feed
  a broken author file to `validate_song`, then `save_song` and import the
  written file in the app. Same round for `get_preset_format` →
  `validate_preset` (try a bogus id) → `save_preset` → Preset ▸ Import.
- Manual (v8, HTTP): `npm run start:mcp:http`, then
  `claude mcp add --transport http websynth-local http://127.0.0.1:8787/mcp` and
  `/mcp` to confirm the connection; call `get_song_format` and
  `make_share_link`, and open the returned link. Against production, the check
  that actually matters is the *static site*: after the nginx directive lands,
  `/worklets/*.js`, `/sw.js` and `/site.webmanifest` must still be served by
  nginx from `dist/` with unchanged content types, and the app must still make
  sound — `audioWorklet.addModule` throws on a wrong MIME type, so audio
  starting is the real assertion. Steps in `DEPLOYMENT.md`.

## Open questions / future

- **Half of REQ-local-entries-self-build-the-core stays unpinned.** `tests/mcp/integration.test.ts` now starts
  the server against a deleted `dist/`, so the child-process build itself runs
  and its protocol purity is asserted. What no test can reach is the consequence
  it exists for: that `npm ci` may replace `node_modules` while a long-lived
  server is connected. Asserting it means running `npm ci` against the checkout
  the suite is itself running from. It stays a manual check.

- npm-publishable standalone package (`npx websynth-mcp`). (v8) The hosted
  endpoint answers most of what this was for — reach without a clone — so what
  is left for a package is offline use and the write tools, which is a much
  narrower case than it was.
- A `render_song` tool once an offline render path exists outside the browser.
  Note it would be the first tool that cannot answer in milliseconds, so it is
  also the first thing that would force REQ-no-sse-every-response-is-one-json-body's no-SSE decision to be revisited
  (ADR-020's last trade-off).
- **The rate limit is per-process, per-IP, in memory.** One process behind one
  proxy makes that exact; it would not survive being scaled to two. If the
  endpoint ever runs more than one instance, the limiter needs shared state or
  the bound moves to nginx (`limit_req_zone`), which is where it would probably
  belong anyway.
