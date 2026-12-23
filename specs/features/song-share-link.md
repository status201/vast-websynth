# Song share links (URL ingest + Copy Link)

```yaml
id: song-share-link
status: implemented
version: 5
owner: state
related:
  - song-mode
  - song-authoring-dialect
  - project-export
  - untrusted-input
  - dialog
  - ../decisions/adr-003-no-runtime-dependencies
  - ../decisions/adr-015-untrusted-input-is-bounded
source:
  - src/state/song-link.ts                # encode/decodeSongPayload, readCappedBody, buildShareUrl
  - src/state/song-link-hash.ts           # parseSongLink — the boot check (REQ-the-decoder-loads-only-for-a-song-link)
  - src/boot/shared-links.ts              # boot hook (next to the launchQueue consumer)
  - src/ui/components/export-song-modal.ts # the Copy Link action (song-share-link testid)
  - src/ui/panels/song-panel.ts           # wires makeShareUrl into the export modal
  - src/state/link-payload.ts             # the payload codec, shared with sound links
  - src/utils/compression.ts              # shared deflate-raw helpers (reused, unchanged)
```

## Background / Why

Sharing a song currently means exporting a `.json` and sending the file. A
share **URL** lets a song travel as a link — pasteable in chat, embeddable by
AI agents, clickable from anywhere. The payload rides in the **hash fragment**
(never sent to the server: out of server logs, and static hosts need no route
handling): `#song=<payload>` embeds the song itself, `#songUrl=<https url>`
points at a hosted song/project file. Both funnel into the same import path as
the Import button, so canonical files, authoring-dialect files, and (via
`songUrl`) project zips all work.

## Requirements

- **REQ-parse-song-link-recognises-the-hash** — `parseSongLink(hash)` recognises
  `#song=<payload>` (embedded, `{kind:'data'}`) and `#songUrl=<https url>`
  (fetched, `{kind:'url'}`); anything else returns `null`. **`https:` only**:
  a `http://`, `javascript:`, `file://` or protocol-relative `songUrl` is
  ignored, or `#songUrl=http://192.168.1.1/…` would be a zero-click LAN probe from
  the victim's browser ([untrusted-input](untrusted-input.md) REQ-a-link-may-not-fetch-silently).

- **REQ-share-payload-is-deflated-and-encoded** — `encodeSongPayload(json)`
  deflate-raws the UTF-8 bytes and base64url-encodes them. When the platform
  lacks Compression Streams (`hasCompression()` false, e.g. jsdom), it falls
  back to `'j:'` + base64url(utf8) — unambiguous because base64url never
  contains `:`. `decodeSongPayload` inverts both forms. Byte→binary-string
  conversion is chunked (no spread on large arrays).

- **REQ-boot-consumes-a-present-hash** — At boot (`boot/shared-links.ts`, beside the
  launchQueue consumer) a present song link is decoded/fetched and driven
  through `UiBridge.importSongBytes` — the same one-import-path as the Import
  button and OS file launches (pwa-install.md REQ-one-import-parse-path), so
  parse errors surface in the existing import-error dialog. Applying is pure
  state, so it works behind the start modal. Errors use the shared
  `alertDialog`, **never the native `alert()`** (it would put payload-derived
  text in browser chrome).

- **REQ-hash-clears-only-on-success** — On a **successful** import the hash is
  consumed via `history.replaceState(null, '', pathname + search)`; on failure
  the hash stays in the address bar so the user can copy/inspect/retry it.
  `SongPanel.importBytes` (and the `UiBridge` hook) therefore resolve to a
  boolean success flag.

- **REQ-export-modal-copies-a-link** — The export modal gains a **Copy Link**
  action (testid `song-share-link`): `Song.capture` → `toJSON` →
  `encodeSongPayload` → `buildShareUrl(origin, payload)` → clipboard via the
  shared `copyText`/`flashCopied`. The action does not close the modal. It is
  **disabled while the Project (.zip) or Workspace (.zip) kind is selected**: a
  share URL embeds only the song JSON and can never carry sampler audio, let alone a
  whole [workspace](workspace.md), so offering it there would mislead — the disabled button's `title` explains why
  and points back to Song (.json). Selecting Song (.json) re-enables it and
  restores its normal tooltip.

- **REQ-share-url-is-origin-plus-hash** — `buildShareUrl` produces
  `<origin>/#song=<payload>`. Payloads are base64url so they never need
  percent-encoding.

- **REQ-a-linked-fetch-needs-consent** — **A fetch needs consent.**
  `#song=` carries its own payload — no network, no third party — so it keeps
  applying at boot, unprompted. `#songUrl=` first shows a `confirmDialog` naming
  the **target origin**; declining leaves the hash in place and applies nothing.
  That prompt is raised **from the start handler, not from boot's own body**:
  applying a song is pure state and works behind the start modal, but a *dialog*
  raised there renders underneath it and cannot be reached — the same reason the
  restored-clips toast waits (sample-persistence.md REQ-a-clip-restore-raises-a-toast). **(See
  audio-lifecycle.)** That reason is the modal, not the gesture, so on the
  auto-start path — where no modal is shown at all
  ([audio-lifecycle](audio-lifecycle.md) REQ-the-gesture-is-required-only-when-required/REQ-post-gesture-work-is-deferred) — the prompt is raised
  immediately. Nothing waits for a tap that is never asked for. The request is
  then `credentials: 'omit'`, `redirect: 'error'`, `mode: 'cors'`, with a
  timeout, and the body is read under `MAX_SONG_JSON_BYTES` as it streams
  (`readCappedBody`, v4): a `Content-Length` over the cap is refused before any
  read, and a body that omits or understates it is cancelled the moment it
  crosses the cap. Without this, one link made any visitor's browser issue
  an attacker-chosen GET at page load.

- **REQ-share-payload-is-capped** — **The payload is capped.**
  `decodeSongPayload` inflates through `inflateRaw(bytes, MAX_SONG_JSON_BYTES)`,
  which throws **during** the read rather than after — deflate's ~1032:1 ratio
  otherwise lets an address-bar-sized hash expand to gigabytes
  ([untrusted-input](untrusted-input.md)
  REQ-bounds-in-the-validator-sizes-in-the-codec).

- **REQ-the-decoder-loads-only-for-a-song-link** (v5) — **Boot checks the hash
  with `parseSongLink` alone**, from `song-link-hash.ts`, which imports nothing.
  The codec and the capped reader (`song-link.ts`, with `link-payload.ts` and the
  deflate helpers) load through `import()` only when the hash carries a song link
  ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request), as sound links do
  ([preset-share-link](preset-share-link.md)
  REQ-the-decoder-loads-only-for-a-sound-link). A failed load is reported by the
  same *Could not load the shared song* alert as a payload that will not decode,
  and the hash stays (REQ-hash-clears-only-on-success). `song-link.ts`
  re-exports `parseSongLink`.

## Technical design

### Contract / public interface

```ts
// src/state/song-link-hash.ts (imports nothing; re-exported by song-link.ts)
export type SongLink = { kind: 'data'; payload: string } | { kind: 'url'; url: string };
export function parseSongLink(hash: string): SongLink | null;
// src/state/song-link.ts (pure; no DOM beyond TextEncoder/TextDecoder + btoa/atob) — a lazy chunk at boot
export async function encodeSongPayload(json: string): Promise<string>;
export async function decodeSongPayload(payload: string): Promise<string>; // throws on undecodable payloads
export function buildShareUrl(origin: string, payload: string): string;
```

### Layer touchpoints & ordering

- `song-link.ts` reuses `deflateRaw`/`inflateRaw`/`hasCompression` from
  `src/utils/compression.ts` (feature-detected on `globalThis`).
- `boot/shared-links.ts`: `parseSongLink(location.hash)` → data: `import('song-link')`,
  `decodeSongPayload` → UTF-8 bytes; url: `fetch` → `readCappedBody` (the same
  import) → bytes (the filename tail keeps a `.zip`
  extension working through the magic-byte sniff). Then
  `bridge.importSongBytes(bytes, name)`; clear the hash only on `true`.
- `song-panel.ts` passes `makeShareUrl` to `openExportSongModal`; the modal
  owns the button + clipboard flash.

### Persistence

None. The hash is consumed on success; the payload is never stored.

## Scenarios (BDD)

```gherkin
Scenario: A #song= link loads at boot
  Given a URL whose hash is #song=<deflate+base64url of a valid song JSON>
  When the app boots
  Then the song is applied (bus params reflect it)
  And the hash is cleared from the address bar
# pinned by: e2e/song-link.spec.ts (a #song= canonical payload loads too)

Scenario: An authoring-dialect payload works end-to-end
  Given a #song= payload encoding a websynth-song-author file
  When the app boots
  Then the expanded song is applied
# pinned by: e2e/song-link.spec.ts (a #song= author-dialect payload loads at
#            boot and clears the hash)

Scenario: A bad payload leaves the hash intact
  Given a #song= payload that decodes to invalid JSON
  When the app boots
  Then the import-error dialog appears
  And the hash is NOT cleared
# pinned by: e2e/song-link.spec.ts (a bad payload shows the import dialog and
#            leaves the hash intact)

Scenario: Copy Link puts a share URL on the clipboard
  Given the export modal is open
  When the user clicks Copy Link (song-share-link)
  Then the clipboard holds "<origin>/#song=<payload>"
  And decoding that payload round-trips the captured song JSON
# pinned by: e2e/song-link.spec.ts (Copy Link puts a decodable share URL on the
#            clipboard)

Scenario: Copy Link is disabled for a zip export (v2)
  Given the export modal is open with sampler audio loaded
  When the user selects the Project (.zip) or the Workspace (.zip) kind
  Then the Copy Link button is disabled
  And its title explains why, and points at Song (.json)
  When the user selects Song (.json) again
  Then Copy Link is enabled with its normal tooltip
# pinned by: tests/ui/export-song-modal.test.ts

Scenario: A songUrl link asks before it fetches (v3)
  Given a URL whose hash is #songUrl=https://example.com/song.json
  When the app boots and the user taps to start
  Then a confirm dialog names the origin "example.com"
  And nothing is requested until it is accepted
  And declining leaves the hash intact and fetches nothing
# pinned by: e2e/song-link.spec.ts

Scenario: A non-https songUrl is ignored (v3)
  Given a hash of #songUrl=http://192.168.1.1/x, javascript:alert(1), file:///etc,
    or //evil.example/song.json
  Then parseSongLink returns null for every one
# pinned by: tests/state/song-link.test.ts

Scenario: An oversized payload is refused mid-inflate (v3)
  Given a #song= payload that inflates past MAX_SONG_JSON_BYTES
  When decodeSongPayload runs
  Then it throws before materializing the whole output
  And the hash is NOT cleared
# pinned by: tests/state/song-link.node.test.ts

Scenario: Round-trip encode/decode
  Given any JSON string
  When encodeSongPayload then decodeSongPayload run
  Then the original string returns (with or without Compression Streams)
# pinned by: tests/state/song-link.test.ts, tests/state/song-link.node.test.ts, e2e/song-link.spec.ts
```

## Tests & verification

- Unit: `tests/state/song-link.test.ts` (the `'j:'` fallback path, pinned by
  stubbing Compression Streams away — modern jsdom/Vitest environments expose
  them), `tests/state/song-link.node.test.ts` (`@vitest-environment node` —
  real deflate round-trip), `tests/ui/export-song-modal.test.ts` (Copy Link
  disabled for the Project kind, v2) — `npm test`
- E2E: `e2e/song-link.spec.ts` (payload built with `node:zlib.deflateRawSync`,
  `page.goto('/#song=…')`, asserts via `window.__synth.bus.get` + hash cleared;
  author-dialect payload; Copy Link with clipboard permissions) — `npm run e2e`
- Typecheck: `npm run typecheck`

## Open questions / future

- A **QR code** for a song link is not offered: even an empty song's link is
  about 3,300 characters, past the largest QR code's 2,953 bytes, so it would
  nearly always say "too long". A sound link fits, and has one
  ([share-dialog](share-dialog.md)). A song QR would need a hosted copy of the
  song (`#songUrl=`), which means a server this app does not have.
- A **remembered per-origin allow-list** for `#songUrl=`, so a host the user
  already trusted stops prompting. (The size cap and the consent gate are in
  place: REQ-a-linked-fetch-needs-consent/REQ-share-payload-is-capped.) Not built:
  a linked song is a rare gesture, one prompt per link is cheap, and a remembered
  trust is one more store to bound, clear on factory reset and explain.
