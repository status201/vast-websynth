# Untrusted input (the trust boundary: links, files, zips, peers)

```yaml
id: untrusted-input
status: implemented
version: 19
owner: core
related:
  - architecture
  - song-mode
  - song-share-link
  - project-export
  - paste-import
  - song-authoring-dialect
  - webrtc-sync
  - mcp-server
  - session-autosave
  - transport
  - ../decisions/adr-015-untrusted-input-is-bounded
  - ../decisions/adr-003-no-runtime-dependencies
  - ../decisions/adr-004-patternstore-separate-from-parambus
source:
  - src/state/limits.ts                 # the limit constants — single source of truth
  - src/state/names.ts                  # cleanName — the one name sanitiser (REQ-names-are-capped)
  - src/state/preset-validate.ts        # preset/bank names + bank keys (REQ-names-are-capped)
  - src/state/snapshot-validate.ts      # the param-map checks a preset, a bank and a kit file share
  - src/state/drum-kit-file.ts          # the kit file, on those checks
  - src/utils/compression.ts            # inflateRaw(bytes, maxBytes)
  - src/utils/zip.ts                    # entry/total/count caps + declared-size pre-flight
  - src/state/song-link.ts              # https-only songUrl; payload cap
  - src/state/params.ts                 # paramIds() — the registered id set (REQ-an-unresolvable-target-warns)
  - src/state/song-validate.ts          # note/chain/param bounds; reserved-key refusal;
                                        #   unresolvable automation targets (REQ-an-unresolvable-target-warns)
  - src/state/song-author.ts            # the same bounds for the dialect
  - src/state/song.ts                   # Song.parse error boundary
  - src/audio/transport/clock.ts        # listener isolation + NaN-safe setBpm
  - src/audio/oscillator.ts             # non-finite Hz guard
  - src/boot/shared-links.ts            # songUrl consent + hardened fetch; launchQueue → importSongFile
  - src/state/import-cap.ts             # the pre-read file cap (REQ-a-file-is-sized-before-it-is-read)
  - src/ui/panels/song-panel.ts         # SongPanel.importFile — the Import button + launchQueue door
  - src/ui/panels/song-io.ts            # importFile itself: sized before it is read
  - src/ui/file-drop.ts                 # the drop door, same cap
  - src/audio/transport/sync/webrtc-sync-transport.ts  # wire type guard
  - scripts/mcp/tools.mjs               # save_song/save_preset/save_kit dir containment
  - scripts/mcp/http.mjs                # public endpoint: body cap, rate limit, Origin (REQ-the-public-endpoint-is-bounded)
```

## Background / Why

A song is a **shareable document**, not just a save file. It arrives as a
`#song=` URL, a `#songUrl=` remote fetch, a `.json` file, a pasted AI reply, or a
`.websynth.zip` — all authored by whoever sends them, and the two link forms are
applied **at boot with no user interaction**. Anything that parses one of those
is a trust boundary.

Most of that boundary was already sound, and this spec exists partly to record
*that*, so it is not re-litigated: there is **no XSS** (every data-derived string
reaches the DOM through `textContent`; every `innerHTML` write is a clear or an
authored literal), **no `eval`/`Function`/`document.write`**, and **no CSRF
surface** (no server, no session, no cookie). `Song.parse` is a single import
funnel every surface routes through, and `ParamBus.set` clamps every *registered*
param to `def.min/max` — so an imported song can never be louder, more resonant
or more feedback-y than the UI itself allows.

What this spec adds is **magnitude**. [ADR-007](../decisions/adr-007-songfile-additive-versioning.md)
makes the validator lenient about *shape* so old files keep loading; that
leniency does not extend to *size and range*, where one out-of-range value can
wedge the clock and a link that fits in an address bar can expand to gigabytes.
[ADR-015](../decisions/adr-015-untrusted-input-is-bounded.md) records the
decision and the alternatives. This spec is the contract.

## Requirements

- **REQ-the-untrusted-surfaces-are-enumerated** — **The surfaces are
  enumerated.** The trust boundary is: `#song=`, `#songUrl=`, `#preset=`, the file input
  (`.json`/`.zip`/`.mid`, and a **workspace** `.zip`, [workspace](workspace.md)
  REQ-a-workspace-is-bounded-and-checked) and a **file dropped on the window**, the PWA `launchQueue`, paste, demo fetches, the WebRTC
  data channel, a scanned QR blob, rehydration from `localStorage` / IndexedDB,
  MCP tool arguments, **`POST` bodies to the public MCP endpoint** and
  a **Standard MIDI File**, handed to `read_midi`/`draft_midi` or imported in the app
  ([midi-file-reader](midi-file-reader.md) REQ-a-midi-file-is-bounded).
  Anything reading one of these obeys REQ-bounds-in-the-validator-sizes-in-the-codec … REQ-deserialized-state-is-validated-never-cast. A new ingest surface owes an
  entry here.

- **REQ-bounds-in-the-validator-sizes-in-the-codec** — **Bounds live in the
  validator, sizes live in the codec.** Ranges are checked by `song-validate.ts`
  / `song-author.ts` / `preset-validate.ts`, because
  [ADR-004](../decisions/adr-004-patternstore-separate-from-parambus.md)
  guarantees `PatternStore` will not re-check them. Byte budgets are enforced by
  `compression.ts` / `zip.ts` **while decoding**, never by measuring the result
  — a cap applied after the fact has already spent the memory.

- **REQ-the-limits-are-one-module** — **The limits are one module.**
  `src/state/limits.ts` is the only place a bound is written down, each with its
  rationale (the table below is the ingest-door subset), plus `RESERVED_KEYS` and
  the `reservedKeyIn(o)` helper REQ-reserved-keys-are-refused uses. Every consumer
  imports from it, the three per-step integer bounds included (`MICRO_MAX`,
  `MAX_RATCHET`, `BEND_MAX` — [step-settings](step-settings.md)
  REQ-a-seq-step-carries-a-bend); a step's minimum `1` stays a literal.

  The validators' shared machinery — `isObject`, `describeValue`, `AddError`,
  `MAX_ERRORS` — lives in `src/state/validate-utils.ts` for the same reason:
  `isObject` is the security predicate every shape check and the reserved-key
  check are built on, and copies drift.

  **The published schemas are pinned to this module.**
  `tests/state/authoring-docs.test.ts` walks the canonical schema's `ratchet`,
  `micro`, `bend`, `note` and `seqTranspose` against their constants, so a raised
  bound cannot leave `public/schema/websynth-song.schema.json` rejecting files the
  runtime accepts.

  The per-step field checks are one copy, in `song-validate.ts`: the canonical
  validator refuses on any report, the dialect keeps what they return — the
  trust boundary is the caller's ([shared-helpers](shared-helpers.md)).

- **REQ-payload-values-are-bounded** — **Bounded values.** `SeqStep.note` is an
  integer `0..127` in **both** the canonical validator and the dialect. Chain `steps` is `1..MAX_CHAIN_STEPS`. `params` carries at most
  `MAX_PARAM_KEYS` keys. Existing checks are unchanged: `Number.isFinite` on
  every number, exact grid dimensions, `KNOWN_SONG_VERSIONS`.

  **The param-key bound keeps at least 4× headroom over the registry.**
  `Song.capture` writes every registered param, so a registry that outgrows
  `MAX_PARAM_KEYS` makes the build refuse the songs it saves — and keys from a
  newer build ride along unknown (ADR-007). The bound is 2048 against ~440
  registered; a test fails once the registry passes a quarter of it, the signal
  to raise the bound (additive and safe) rather than to trim the check.

- **REQ-names-are-capped** (v16) — **A name is at most `MAX_NAME_CHARS` (50)
  characters.** A song, preset or bank title is free text that a payload
  chooses and the header, the Song panel and storage keys display; unbounded,
  one name could push the header past the clipped right edge
  ([responsive-header](responsive-header.md) REQ-the-preset-selector-is-width-capped). `cleanName`
  (`src/state/names.ts`) is the one sanitiser: control characters out, trimmed,
  capped by **code points** (so an emoji is never cut in half), trimmed again.
  A long name is **shortened, never refused** — a whole song is not worth
  losing over its title. The doors:
  - typed: every Save (preset, song and drum kit) asks through `promptName`
    ([dialog](dialog.md)), so typing stops at 50 and the answer is cleaned;
  - every song ingest goes through `validateUntrusted` in `song.ts` (Import,
    project zip, share link, paste, drop, drop-in demo, slot), which cleans
    `file.name`; `Song.capture` cleans what it writes;
  - preset import: `validatePresetPayload` cleans the preset name, the bank
    name and **each bank key**; two keys that become one once shortened keep
    the first and report the later as a warning; the wizard's rename policy
    (`freeName`, `name 2`) shortens the base so the suffix fits — a renamed
    copy cut back to 50 would land on the very preset it renamed away from.
    A drum-kit file takes the same path, its kit names cleaned by `ownKitName`;
  - backstops: `Presets.save` cleans its key, and `PresetSession.setActive` /
    `setActiveSong` clean what the header shows, so an autosave restore or a
    legacy long name can never display more than 50;
  - sampler slot names: `PatternStore.setSampleName` and `restore` clean every
    name at `MAX_SAMPLE_NAME_CHARS` (120 — a file name runs longer than a title),
    so a song's `sampleNames` or a picked file can never put an unbounded string
    in the strip, the dropdowns or the chips. Clips are never keyed by name, so a
    shortened name breaks no match;
  - user scale names: `PatternStore.setScaleName` and `restore` clean every name at
    `MAX_SCALE_NAME_CHARS` (24 — it shares a dropdown row with its prefix).
  Presets already stored under a longer name are not renamed (a storage-key
  migration); the selector's width cap holds them.
  `midi-file.ts`'s track-name cleaner is the same function with
  `MAX_MIDI_NAME_CHARS`.

- **REQ-reserved-keys-are-refused** — **Reserved keys are refused where a
  payload object is copied.** The motivating path is `PatternStore.restore`,
  which does `Object.assign(cell, DEFAULTS, parsedCell)` — that invokes the
  `__proto__` setter — inert only because the defaults happen to cover every
  field. `Presets.load` also filters `RESERVED_KEYS` before applying a
  snapshot.

  **"Everywhere" means every payload object a validator reads**: `checkKeys`
  lives in `validate-utils.ts` beside `isObject`, and runs in `validateSeqStep`,
  `validateTriggerCell`, `checkParams`, `validateMotionStep`, the
  `motionTracks[]` entries and their step cells, `checkXy`, `checkChain`,
  `checkMotionAssigns`, and the preset and drum-kit paths (`checkSnapshot`, and
  `checkSnapshots` for a bank's `presets` and a kit file's `kits`).

  Two are live paths: the motion cells reach the same `Object.assign`, and the
  bank loop writes `presets[n] = …` with `n` from `JSON.parse` (a `__proto__` key
  re-points that map's prototype). The rest read named fields; they are guarded
  for uniformity, because a rule with exceptions cannot be applied without
  checking.

- **REQ-a-name-finds-only-what-was-stored** — A song or preset name is free text,
  so a lookup of a bundled demo or a factory sound by name never reaches an object's
  built-in properties: `constructor` finds nothing.
- **REQ-no-subscriber-can-wedge-the-clock** — **No subscriber can wedge the
  clock.** `Clock.tick` isolates each listener and advances `nextStepTime` /
  `_step` **regardless of a throw**, so a failing lane can never stop the
  transport or the other lanes. A caught error is reported once per listener
  (not once per tick — a wedged listener would otherwise flood the console at 40
  Hz). `Clock.setBpm` and `Oscillator.setFrequency` reject non-finite input,
  because the app-wide `Math.max(min, Math.min(max, v))` clamp idiom returns
  `NaN` for `NaN`.

- **REQ-a-link-may-not-fetch-silently** — **A link may not fetch silently.**
  `#song=` carries its own payload — no network, no third party — so it keeps
  applying at boot unprompted. `#songUrl=` is **`https:` only** (not `https?:`)
  and requires **consent**: a `confirmDialog` naming the target **origin**
  before any request. The fetch is `credentials: 'omit'`, `redirect: 'error'`,
  `mode: 'cors'`, with a timeout, and the body is read **under**
  `MAX_SONG_JSON_BYTES` (`readCappedBody`): a `Content-Length` over the cap is
  refused before any read, and a body without one — or one that lies — is
  cancelled the moment it crosses the cap, never buffered whole and measured
  afterwards. Failures use the shared `alertDialog`, never the native
  `alert()`.

- **REQ-a-file-is-sized-before-it-is-read** (v14) — **A file is sized before it
  is read.** A `File` already says how big it is, so checking `File.size` costs
  nothing and checking the bytes costs all of them. Every door that takes a file
  — the Song panel's Import button, the installed PWA's `launchQueue`, a file
  dropped on the window, the Preset manager's Import and a sampler slot's Load
  (each of the last two once read first) — asks `oversizedFileMessage` **before** `arrayBuffer()`
  or `text()`, and a refused file is never read. The cap comes from
  `importCapFor`, decided from the name and MIME type alone by `fileKindOf` — the
  same rule the drop routes by, so a file's kind and its cap cannot disagree. A
  `.zip` (or a zip MIME type, including Windows Chromium's
  `application/x-zip-compressed`) gets
  `MAX_ZIP_TOTAL_BYTES`; a `.json` / `.txt` gets `MAX_SONG_JSON_BYTES`; a name that
  says neither gets the larger cap, because its bytes decide the kind
  (`sniffImportKind`) and refusing a real project on a guess is the worse failure.
  The Import button and the `launchQueue` share one entry, `SongPanel.importFile`
  (reached through `UiBridge.importSongFile`), so they cannot drift apart again;
  the drop keeps its own routing, because it also takes presets, but asks the
  same function, and hands a zip to `importFile` unread. A zip is a project or a
  [workspace](workspace.md), and only its directory says which: `importFile` holds it
  to `MAX_WORKSPACE_BYTES`, reads the directory and the manifest, and holds anything
  that is not a workspace to the project cap before reading the rest.

- **REQ-deserialized-state-is-validated-never-cast** — **Deserialized state is
  validated, never cast.** Anything reaching `JSON.parse` is passed through a
  type guard or a validator before use — including the WebRTC wire (`as Wire` is
  not a check) and rehydration from storage. The model is
  `SessionAutosave.load()`: validate, and **clear the key** on failure so a
  poisoned value cannot wedge every subsequent boot.

- **REQ-an-import-may-not-destroy-saved-work** — **An import may not silently
  destroy saved work.** A song whose name collides with an existing
  `localStorage` slot must be confirmed before it overwrites — the load-undo
  toast restores the *session*, not the persisted slot, so an unconfirmed
  overwrite is unrecoverable. This mirrors [presets](presets.md) REQ-preset-import-is-a-two-step-wizard ("never
  a blind merge") and [ADR-014](../decisions/adr-014-dont-make-me-think.md).
  **Destroy** is the operative word: a slot already holding byte-identical
  bytes loses nothing, so re-importing the same link twice does not prompt — a
  guard that cries wolf is a guard the user learns to click through.
  [session-autosave](session-autosave.md)
  REQ-the-undo-net-covers-the-session/REQ-an-identical-slot-is-not-a-conflict owns
  the mechanism.

- **REQ-a-slot-name-cannot-reach-the-index** — (v6) **A slot name can never
  address the name index.** `SlotStore` keys a slot at `<prefix><name>` and its
  index at `<prefix>index`, so the single name `index` addresses the index
  itself. Saving a song or preset called "index" therefore writes the payload
  **over** the list of every saved name. Nothing crashes — `readIndex` is
  defensive and a non-array reads as empty (REQ-deserialized-state-is-validated-never-cast doing its job) — which
  is precisely what makes it silent: the next `addToIndex` rewrites the list as
  `['index']`, and every other saved song disappears from `Song.list()`. The
  values are still in `localStorage`, orphaned and unreachable through the UI.

  The name is user-chosen on the Save dialog and **payload-chosen** on every
  ingest surface, and REQ-an-import-may-not-destroy-saved-work's prompt would name
  the wrong stakes ("a saved song called index", when the whole list is at risk).

  The fix belongs in `SlotStore`, at the one place a name becomes a key, and it
  is an **escape rather than a refusal**: "index" is a legitimate thing to call a
  song. Any name matching `/^_*index$/` gains one leading `_`, which keeps the
  mapping injective (`index` → `_index`, `_index` → `__index`, …) and leaves the
  index key unreachable from any name. Escaping rather than re-namespacing the
  slot keys is deliberate: a new namespace would strand every song and preset
  already saved under the old one.

- **REQ-defence-in-depth-at-delivery** — **Defence in depth at the delivery
  layer.** `index.html` carries a CSP `<meta>`, and `public/_headers` carries
  the frame/sniffing/referrer headers that a `<meta>` **cannot** express
  (`frame-ancestors` is ignored in `<meta>`). There is no XSS to fix today; this
  keeps the six runtime-computed `innerHTML` sites from becoming one after a
  careless refactor.

  **`style-src` is `'self'` only** — no `'unsafe-inline'`, so a
  style attribute or `<style>` element smuggled into markup is not applied
  (the CSS-injection half of an HTML injection: overlaying UI, exfiltrating via
  attribute selectors). What that rules out, and what it does not:
  - **No `style="…"` in markup and no `<style>` element** anywhere the app
    renders — `index.html`'s noscript fallback uses classes from `base.css`.
  - **CSSOM writes are untouched**: `el.style.x = …`, `style.setProperty('--steps', …)`
    are not governed by `style-src`, and they are how the app positions and
    sizes things at runtime.
  - **The dev server is the one exception.** Vite injects module CSS as
    `<style>` elements during `vite dev`, so the `csp-dev-styles` plugin in
    `vite.config.ts` (`apply: 'serve'`) adds `'unsafe-inline'` back **only
    there**. The built `index.html` — what `vite preview` and every host
    serve — carries the strict policy. `npm run e2e` drives the dev server, so
    it never sees the strict policy; the check for the shipped one is a build
    plus `vite preview` with no `securitypolicyviolation` event fired
    (Tests & verification).

- **REQ-mcp-writes-stay-in-the-working-directory** — **MCP writes stay inside
  the working directory.** `save_song`, `save_preset` and `save_kit` sanitize the *filename*
  (`safeName`) **and** contain the `dir` argument: a path resolving outside
  `cwd` is refused. The caller is an agent, and an agent reading a hostile song
  file is a prompt-injection path to an arbitrary file write.

- **REQ-an-unresolvable-target-warns** — **An unresolvable automation target
  warns; it never rejects, and it never passes unremarked.** `xy.x` / `xy.y`,
  `motionAssigns[i].x` / `.y` and `motionTracks[b][t].param` each name a
  `ParamBus` id. Three facts collide here:

  1. `MotionMachine.write` does `const def = this.bus.def(id); if (!def) return;`
     — an id this build does not register is a **silent** no-op, so one typo
     (`filter.cuttoff`) costs an entire automation lane with no feedback at
     author time, at import, or in the UI.
  2. Rejecting the song is not available:
     [ADR-007](../decisions/adr-007-songfile-additive-versioning.md) promises a
     song from a *newer* build keeps loading, and a target naming a parameter
     added after this build shipped is exactly that case. Refusing it would
     orphan forward-authored songs — the failure ADR-007 exists to prevent.
  3. Unlike the `params` map, an automation target is a **pointer, not a value**.
     An unknown param key is preserved verbatim and costs nothing; an unknown
     pointer resolves to nothing and the lane is dead.

  So `validateSongFile` returns `warnings: string[]` alongside `ok: true`, one
  per unresolvable target — unknown, or a known id its lane may not drive
  ([motion-lane-mute](motion-lane-mute.md) REQ-a-lane-cannot-target-the-machine-or-itself)
  — named by path
  (`motionTracks[0][1].param: unknown parameter "not.a.param"`). The song loads
  unchanged — behaviour is byte-for-byte what it was — but every authoring
  surface can now say what will not move. `warnings` is **advisory and
  order-independent**; a consumer that ignores it behaves exactly as before.

  Consumers: `validate_song` / `expand_song` report warnings in their payload
  ([mcp-server](mcp-server.md) REQ-a-valid-song-can-still-be-wrong), and the app's import surfaces show them
  as a non-blocking toast — never a dialog, because the song did load and
  interrupting a successful import to report a lane that will not sweep is the
  guard-crying-wolf failure REQ-an-import-may-not-destroy-saved-work already warns about.

- **REQ-a-transport-position-is-bounded-at-ingress** (v4) — **A transport
  position is bounded at ingress, not masked.** `Clock.start(fromStep)` /
  `Clock.seek(step)` refuse non-finite input and clamp to `0..MAX_STEP`
  (`state/limits.ts`) — replacing the `& 0xffff` fold, which bounded the value
  but also wrapped it, jumping lane phase for any bar length that does not
  divide 65536 ([transport](transport.md)
  REQ-the-step-counter-is-bounded-at-ingress). The reachable source is a peer: a
  Song Position arrives over MIDI and over the WiFi wire. The meter itself is
  bounded the same way — `barTicks` clamps beats to `MIN_BEATS..MAX_BEATS` and
  floors a non-finite value, because a `NaN` bar length would make every
  machine's modulo `NaN` at once ([meter](meter.md)).

- **REQ-the-public-endpoint-is-bounded** (v5) — **The public MCP endpoint is
  bounded instead of authenticated, and it is the first surface with nobody
  behind it.** Every other surface in REQ-the-untrusted-surfaces-are-enumerated
  is reached by a *user* who chose to open a link, pick a file or pair a peer;
  `https://vast.status201.com/mcp` is reachable by anyone, at any rate, forever
  ([ADR-020](../decisions/adr-020-remote-mcp-is-authless-and-read-only.md)).
  That changes what a bound is for. Elsewhere a limit stops one hostile document
  from wedging one browser tab, and REQ-the-limits-are-one-module's sizing rule
  — generous, because refusing a real song is the worse failure — is right. Here
  a limit is the only thing standing between the endpoint and someone's bill, so
  the four `MAX_MCP_*` constants are deliberately **tighter** than their in-app
  equivalents: `MAX_MCP_REQUEST_BYTES` is 1 MB where `MAX_SONG_JSON_BYTES` is 8
  MB, because a public endpoint pays CPU for everything it parses and no
  authored song is anywhere near either number.

  Three things follow, and all three are existing rules applied to a new shape
  rather than new rules:
  - REQ-bounds-in-the-validator-sizes-in-the-codec's "enforce while decoding" becomes **enforce while reading the
    socket**: the byte count runs during the stream and the request is refused
    in transit, never after buffering.
  - **The limiter is a payload-reachable data structure, so it is bounded too.**
    Its per-IP map is capped at `MAX_MCP_RATE_KEYS` with eviction. A rate limiter
    that allocates one entry per attacker-chosen key is a memory-exhaustion
    vector wearing a defence's clothes.
  - The identity it keys on (`X-Forwarded-For`, first hop) is trustworthy only
    because the deployed proxy overwrites that header. The code cannot check
    that, so `DEPLOYMENT.md` carries it next to the directive.

  What does **not** change: the tools behind the endpoint are the same
  validators, so a hostile song `POST`ed here meets REQ-payload-values-are-bounded/REQ-reserved-keys-are-refused exactly as one
  pasted into the app does. The endpoint adds a layer; it does not get its own
  parser ([mcp-server](mcp-server.md) REQ-the-public-endpoint-is-bounded-not-authenticated).

- **REQ-a-pairing-sdp-is-shape-checked** (v10) — **A pairing code's SDP is
  shape-checked**, as well as its envelope (`k`, `s`, size). The browser's parser
  is the hardened layer and stays the real defence; `looksLikeSdp` is the cheap
  one in front of it: the body must open with `v=0` and every line must be a lowercase `x=`
  type followed by printable ASCII, CRLF- or LF-separated. Anything else is
  refused as a `SignalDecodeError` with the app's own message, before WebRTC
  sees it.

## Technical design

### Contract / public interface

```ts
// src/state/limits.ts — the single source of truth (REQ-the-limits-are-one-module)
export const MAX_SONG_JSON_BYTES: number;   // decodeSongPayload + fetched songUrl body
export const MAX_ZIP_ENTRY_BYTES: number;   // one zipRead entry
export const MAX_ZIP_TOTAL_BYTES: number;   // summed across entries
export const MAX_ZIP_ENTRIES: number;       // central-directory count
export const MAX_WORKSPACE_BYTES: number;        // a workspace file, and its contents summed (workspace.md)
export const MAX_WORKSPACE_ENTRY_BYTES: number;  // one sample or JSON in it
export const MAX_WORKSPACE_ENTRIES: number;      // its central-directory count
export const MAX_SIGNAL_BYTES: number;      // decodeSignal (WebRTC / QR)
export const MAX_SYNC_JOIN_LEAD_MS: number; // how far ahead a peer's join `at` may point (midi-clock-sync REQ-a-join-is-timed-by-its-first-pulse)
export const MAX_CHAIN_STEPS: number;       // arrangement chain length
export const MAX_CHAIN_DEPTH: number;       // expandChain recursion
export const MAX_PARAM_KEYS: number;        // params map size
export const MAX_CHAIN_TRANSPOSE: number;   // |semitones| on a chain slot (arrangement REQ-a-seq-slot-carries-a-transpose)
export const MAX_MCP_REQUEST_BYTES: number;      // one POST body to the public MCP endpoint
export const MAX_MCP_REQUESTS_PER_MINUTE: number;// per-IP fixed window        } REQ-the-public-endpoint-is-bounded
export const MAX_MCP_RATE_KEYS: number;          // IPs the limiter may track  }
export const MAX_MCP_REQUEST_MS: number;         // wall clock for one request }
export const MAX_MIDI_FILE_BYTES: number;    // one .mid, before parsing   } midi-file-reader
export const MAX_MIDI_TRACKS: number;        // MTrk chunks                 } REQ-a-midi-file-is-bounded
export const MAX_MIDI_BARS: number;          // the analysis bar map        }
export const MAX_MIDI_SUMMARY_BARS: number;  // bars listed per read_midi call }
export const MAX_MIDI_NAME_CHARS: number;    // a track name in the reply   }
export const MIDI_NOTE_MIN = 0;
export const MIDI_NOTE_MAX = 127;
export const RESERVED_KEYS: readonly string[]; // __proto__, constructor, prototype
export function reservedKeyIn(o: object): string | null;  // REQ-reserved-keys-are-refused's shared test

// src/utils/compression.ts
export function inflateRaw(bytes: Uint8Array, maxBytes?: number): Promise<Uint8Array>;
// throws when the *running* output total exceeds maxBytes; cancels the reader

// src/utils/zip.ts — the project caps, unless openZip is given others (project-export.md REQ-one-codec-two-shapes)
export function zipRead(bytes: Uint8Array): Promise<ZipEntry[]>;  // throws ZipError

// src/state/song-validate.ts — REQ-an-unresolvable-target-warns: warnings ride the success branch, so
// every existing caller keeps compiling and keeps behaving identically.
export type SongValidation =
  | { ok: true; file: SongFile; warnings?: string[] }
  | { ok: false; errors: string[] };

// src/state/params.ts — the id set, without an Engine; built once, lazily, since the
// validator is on the boot path (runtime-performance.md REQ-boot-cost-matches-the-request).
export function paramIds(): ReadonlySet<string>;
```

### Data shapes (the limits)

```yaml
# Sized with generous headroom; raise freely, never lower (ADR-015).
# The ingest-door subset. src/state/limits.ts also holds the value bounds
# (MAX_STEP, MAX_NAME_CHARS, MIDI_NOTE_MIN/MAX, MICRO_MAX, BEND_MAX, MAX_RATCHET,
# the stretch and scratch bounds) — read it there, not here.
MAX_SONG_JSON_BYTES:  8388608     # 8 MB   — the largest demo is ~2 orders below
MAX_PRESET_JSON_BYTES: 1048576    # 1 MB   — a #preset= payload
MAX_ZIP_ENTRY_BYTES:  67108864    # 64 MB  — one sampler clip (multi-MB WAVs)
MAX_ZIP_TOTAL_BYTES:  268435456   # 256 MB — 8 slots of clip audio + headroom
MAX_ZIP_ENTRIES:      64          # 8 clips + song.json + folder entries
MAX_SIGNAL_BYTES:     262144      # 256 KB — an SDP blob is ~700 bytes
MAX_SYNC_JOIN_LEAD_MS: 1000       # 1 s — a real join is at most one look-ahead (~225 ms) ahead
MAX_CHAIN_STEPS:      1024        # 1024 bars is ~34 min at 120 BPM
MAX_CHAIN_DEPTH:      8           # {enabled,steps:{...}} nesting
MAX_PARAM_KEYS:       4096        # >= 4x the registry (~510, public/params.json), pinned by a test
MAX_CHAIN_TRANSPOSE:  24          # +/- 2 octaves on a chain slot

# REQ-the-public-endpoint-is-bounded: the public MCP endpoint. Sized the OTHER way — tight, because there is
# no user behind the request and no auth in front of it (ADR-020).
MAX_MCP_REQUEST_BYTES:       1048576   # 1 MB  — 1/8th of MAX_SONG_JSON_BYTES
MAX_MCP_REQUESTS_PER_MINUTE: 60        # per IP, fixed window
MAX_MCP_RATE_KEYS:           10000     # the limiter must not become the leak
MAX_MCP_REQUEST_MS:          15000     # socket to response

# midi-file-reader REQ-a-midi-file-is-bounded. Generous like the in-app limits: a
# real song's .mid is tens of kB; the public endpoint's body cap is the tighter gate.
MAX_MIDI_FILE_BYTES:   524288    # 512 kB
MAX_MIDI_TRACKS:       64        # a full orchestral export is ~20
MAX_MIDI_BARS:         4096      # ~2.3 h of 4/4 at 120 BPM
MAX_MIDI_SUMMARY_BARS: 64        # one read_midi listing; the agent pages with fromBar
MAX_MIDI_NAME_CHARS:   64
```

### Layer touchpoints & ordering

```yaml
share link (data):  parseSongLink -> decodeSongPayload(payload)         # capped inflate
                    -> Song.parse -> validate -> importSongBytes
share link (url):   parseSongLink (https only) -> confirmDialog(origin)  # REQ-a-link-may-not-fetch-silently
                    -> fetch(credentials:omit, redirect:error, timeout)
                    -> readCappedBody (cancels past the cap) -> importSongBytes
zip:                sniffImportKind -> zipRead (count/entry/total caps)
                    -> parseProjectZip -> Song.parse
clock:              tick() -> per-listener try/catch -> advance step ALWAYS  # REQ-no-subscriber-can-wedge-the-clock
webrtc:             onmessage -> isWire(guard) -> emit   # REQ-deserialized-state-is-validated-never-cast, drops silently
                    a peer's note: n int 0..MIDI_NOTE_MAX, v 0..1  # sync-note-forwarding.md
mcp (stdio):        save_* -> containedDir(dir) + safeName(name) # REQ-mcp-writes-stay-in-the-working-directory
mcp (http):         rate limit -> Origin -> capped body read      # REQ-the-public-endpoint-is-bounded
                    -> JSON.parse -> dispatch -> the same validators
```

The error paths are the **existing** typed ones — `ZipError`,
`SignalDecodeError`, and the validator's `errors: string[]` — so a breach
surfaces through the import-error dialog the user already knows. No new *error*
channel is introduced.

REQ-an-unresolvable-target-warns's `warnings` is deliberately **not** an error path: it rides the `ok: true`
branch, nothing rejects on it, and it is the only thing the validator reports
that is not a refusal. A warning must never acquire the power to stop an import,
or it has quietly become an error and taken ADR-007's forward-compatibility with it.

### Persistence

Nothing new persists. REQ-deserialized-state-is-validated-never-cast's validate-or-clear affects how existing keys are
*read* (`websynth.session.*`, the song slot index, preset snapshots); REQ-an-import-may-not-destroy-saved-work gates
when a song slot is *written*.

## Scenarios (BDD)

```gherkin
Scenario: The shipped CSP refuses inline styles (v11, REQ-defence-in-depth-at-delivery)
  Given index.html as the build serves it
  Then its style-src is 'self' with no 'unsafe-inline'
  And no element in it carries a style attribute
  And only the dev server's transform adds 'unsafe-inline' back
# pinned by: tests/csp.test.ts

Scenario: A pairing code whose SDP is not an SDP is refused (v10, REQ-a-pairing-sdp-is-shape-checked)
  Given a well-formed pairing envelope whose s field is not an SDP (no v=0, or a control character)
  When it is decoded
  Then decodeSignal rejects with SignalDecodeError before setRemoteDescription is called
  And a real offer's SDP still decodes
# pinned by: tests/audio/transport/sync/webrtc-signaling.test.ts

Scenario: A long name is shortened at every door, never refused (v16, REQ-names-are-capped)
  Given a song, a preset or a bank whose name is 80 characters long
  When it is imported, typed into a Save prompt, or shown in the header
  Then the name is the first 50 characters, trimmed
  And a bank whose keys collide once shortened keeps the first and warns
# pinned by: tests/state/names.test.ts, tests/state/song.test.ts, tests/state/preset-validate.test.ts,
#            tests/state/preset-session.test.ts, tests/ui/dialog.test.ts

Scenario: An out-of-range note is refused instead of wedging the transport
  Given a song whose seqBanks contain a step with note 1e6
  When it is imported
  Then validation fails naming the note field and its 0..127 range
  And the transport is untouched
# pinned by: tests/state/song-validate.test.ts

Scenario: A throwing listener cannot stop the clock (regression)
  Given a playing clock with a subscriber that throws on every tick
  When the clock ticks
  Then the step counter still advances
  And the other subscribers still receive their ticks
# pinned by: tests/audio/transport/clock.test.ts

Scenario: A non-finite BPM leaves the tempo unchanged (edge)
  Given a clock at 120 BPM
  When setBpm(NaN) is called
  Then the tempo is still 120
# pinned by: tests/audio/transport/clock.test.ts

Scenario: A deflate bomb is refused mid-stream, not after
  Given a share payload that inflates past MAX_SONG_JSON_BYTES
  When decodeSongPayload runs
  Then it throws before the full output is materialized
# pinned by: tests/state/song-link.node.test.ts

Scenario: An oversized or over-count zip is refused
  Given a zip whose entry inflates past MAX_ZIP_ENTRY_BYTES
  When zipRead runs
  Then it throws ZipError
  And a central directory declaring more than MAX_ZIP_ENTRIES is refused the same way
# pinned by: tests/utils/zip.test.ts

Scenario: An oversized file is refused before it is read, at every door (v14, REQ-a-file-is-sized-before-it-is-read, regression)
  Given a .websynth.zip whose File.size is over MAX_ZIP_TOTAL_BYTES
  When it is chosen with the Song panel's Import button, or launched into the installed PWA
  Then it is refused with a message naming the limit
  And its bytes are never read: arrayBuffer() is not called
  And a .json over MAX_SONG_JSON_BYTES is refused the same way
  And a file whose name says neither kind is held to the larger cap, not refused on a guess
# pinned by: tests/state/import-cap.test.ts, tests/ui/song-import-file.test.ts, tests/ui/file-drop.test.ts
#   (shared-links.ts's launchQueue -> bridge.importSongFile hand-off is held by the typecheck only)

Scenario: An oversized chain is refused
  Given a song whose seqChain has more than MAX_CHAIN_STEPS steps
  When it is imported
  Then validation fails naming the chain and its limit
  And a deeply nested {steps:{steps:…}} fails validation instead of throwing
# pinned by: tests/state/song-validate.test.ts, tests/state/song-author.test.ts

Scenario: A song this build saves always passes its own params bound (REQ-payload-values-are-bounded, regression)
  Given every param the bus registers
  Then their count is at most a quarter of MAX_PARAM_KEYS
  And a captured session's params map validates
# pinned by: tests/state/param-key-headroom.test.ts

Scenario: A reserved key is refused
  Given a song whose step cell carries a __proto__ key
  When it is imported
  Then validation fails naming the key
# pinned by: tests/state/song-validate.test.ts

Scenario: A name that is a built-in property finds nothing (REQ-a-name-finds-only-what-was-stored, regression #262)
  Given no song or preset called constructor, toString or __proto__
  When one is loaded by that name
  Then the answer is null, and it is no demo
# pinned by: tests/state/song.test.ts, tests/state/preset.test.ts

Scenario: songUrl requires https and consent
  Given a #songUrl= link pointing at an http:// address
  Then parseSongLink returns null
  And an https:// link prompts with the target origin before any request is made
# pinned by: tests/state/song-link.test.ts, e2e/song-link.spec.ts

Scenario: A songUrl body is cut off at the cap, with or without Content-Length
  Given a response with no Content-Length whose body streams past MAX_SONG_JSON_BYTES
  When readCappedBody reads it
  Then it resolves null and cancels the stream without reading the rest
  And a declared Content-Length over the cap is refused before any read
  And a body under the cap comes back byte-for-byte
# pinned by: tests/state/song-link.node.test.ts

Scenario: An embedded #song= link still loads unprompted (regression)
  Given a valid #song= payload
  When the app boots
  Then the song applies with no dialog and the hash is cleared
# pinned by: e2e/song-link.spec.ts

Scenario: A malformed wire message is dropped, not applied
  Given a linked WebRtcSyncTransport
  When a peer sends {t:'tempo', bpm:'fast'} or {t:'tempo'} with no bpm
  Then the message is ignored and the tempo is unchanged
# pinned by: tests/audio/transport/sync/webrtc-sync-transport.test.ts

Scenario: Re-importing an identical song does not prompt (v2, REQ-an-import-may-not-destroy-saved-work, regression)
  Given a slot holding exactly the song a share link carries
  When that link is opened again
  Then no overwrite prompt appears — the write would change nothing
  And a link carrying a *different* song under that name still prompts
# pinned by: tests/state/song-import-slot.test.ts

Scenario: An MCP save cannot escape the working directory
  Given save_song called with dir '../..' or an absolute path
  Then it throws without writing
  And dir 'sub/dir' still writes normally
# pinned by: tests/mcp/tools.test.ts

Scenario: The public endpoint refuses an oversized body in transit (v5, REQ-the-public-endpoint-is-bounded)
  Given a POST to the MCP endpoint larger than MAX_MCP_REQUEST_BYTES
  Then it answers 413 and the body is never fully buffered
# pinned by: tests/mcp/http.test.ts

Scenario: The public endpoint's rate limiter is itself bounded (v5, REQ-the-public-endpoint-is-bounded)
  Given requests from more distinct IPs than MAX_MCP_RATE_KEYS
  Then the limiter evicts and never tracks more than MAX_MCP_RATE_KEYS keys
# pinned by: tests/mcp/http.test.ts

Scenario: A hostile song meets the same validators over HTTP (v5, REQ-the-public-endpoint-is-bounded)
  Given a song carrying a __proto__ key or a note of 1e6 is POSTed to validate_song
  Then the answer is the same {ok:false, errors:[...]} the in-app import gives
  And the endpoint added no parser of its own
# pinned by: tests/mcp/http.test.ts

Scenario: A misspelled automation target is reported, not swallowed (v3, REQ-an-unresolvable-target-warns)
  Given a song with xy.x "filter.cuttoff" and motionTracks[0][0].param "not.a.param"
  When it is validated
  Then ok is true and the song is unchanged
  And warnings names both paths and both offending ids
# pinned by: tests/state/song-validate.test.ts

Scenario: A forward-authored target still loads (v3, REQ-an-unresolvable-target-warns, ADR-007)
  Given a song whose motion track targets a parameter this build does not register
  When it is imported
  Then the import succeeds and every other lane behaves normally
  And the unknown target is reported as a warning, never as an error
# pinned by: tests/state/song-validate.test.ts

Scenario: Every shipped demo validates without warnings (v3, REQ-an-unresolvable-target-warns)
  Given each song in src/state/demos and each built-in DEMO_SONGS literal
  When it is validated
  Then ok is true and warnings is empty
  # a warning here means a real demo has a dead automation lane
# pinned by: tests/state/song-validate.test.ts
```

## Tests & verification

- Unit: the files named in the scenarios above — `npm test`
- E2E: `e2e/song-link.spec.ts` (consent prompt on `#songUrl=`; `#song=` still
  silent) — `npm run e2e`
- **The shipped CSP** cannot be seen by e2e, which drives the dev server
  where `csp-dev-styles` relaxes it. `tests/csp.test.ts` pins its shape; its
  effect is checked by `npm run build`, `npx vite preview`, then driving the app
  with a `securitypolicyviolation` listener installed — no event may fire.
- Typecheck: `npm run typecheck`
- **Regression corpus:** every existing demo, share link and project zip must
  still load — the limits are the risk. `npm run check:demos`, then load each
  demo from the Song panel.
- **By ear** ([ADR-010](../decisions/adr-010-musical-stable-cheap-dsp.md)): the
  clock guard, `setBpm` and the oscillator finite-check all sit on the timing
  path. Play a demo and A/B against a pre-change build —
  `specs/recipes/verify-audio-by-ear.md`.

## Open questions / future

- **`#songUrl=` allow-list.** Consent covers the drive-by; a remembered
  allow-list is not built ([song-share-link](song-share-link.md) says why).
