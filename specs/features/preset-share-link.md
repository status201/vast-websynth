# Preset share links (`#preset=` + Share link)

```yaml
id: preset-share-link
status: implemented
version: 2
owner: state
related:
  - presets              # the import wizard a link opens on (REQ-preset-import-is-a-two-step-wizard)
  - preset-authoring     # the file format, the validator and expandPresetParams
  - song-share-link      # the payload codec and the boot hook this mirrors
  - share-dialog         # the Share link window: copy + QR
  - untrusted-input      # a new ingest surface (ADR-015)
  - audio-lifecycle      # why the wizard waits for the start gesture
  - ../decisions/adr-015-untrusted-input-is-bounded
source:
  - src/state/link-payload.ts             # encodeLinkPayload / decodeLinkPayload, shared with song links
  - src/state/preset-link-hash.ts         # parsePresetLink, the boot check (REQ-the-decoder-loads-only-for-a-sound-link)
  - src/state/preset-link.ts              # encode/decodePresetLink, buildPresetShareUrl; re-exports parsePresetLink
  - src/state/limits.ts                   # MAX_PRESET_JSON_BYTES
  - src/boot/shared-links.ts              # boot hook, beside the song link's
  - src/ui/components/preset-manager-modal.ts  # the Share link row; onImported
  - src/ui/shell/header.ts                # bridge.openPresetImport, the manager's opener
  - src/ui/ui-bridge.ts                   # PresetLinkImport
  - scripts/mcp/tools.mjs                 # make_share_link's preset argument
```

## Background / Why

Sharing a sound means exporting a `.preset.websynth.json` and sending the file.
A song already travels as a link ([song-share-link](song-share-link.md)); a sound
should too: pasted in chat, handed over by an AI agent, scanned off a screen.
The link carries the preset in the URL **hash** with the same codec as `#song=`.
Opening it lands on the preset import wizard, so a link never changes the live
sound or the stored presets without the player confirming
([presets](presets.md) REQ-importing-never-changes-the-live-sound).

## Requirements

- **REQ-a-preset-link-carries-a-sparse-preset** — **`#preset=<payload>` carries
  a preset file holding only what differs from the default sound.** Copy encodes
  the live sound (`Presets.capture`, rounded, under the session's name — exactly
  what Export preset writes, [presets](presets.md) REQ-one-door-for-saving) after
  dropping every param at its default. Loading a preset resets every omitted sound
  param to its default (presets.md REQ-loading-a-preset-starts-from-the-default-sound),
  so nothing is lost while the defaults stay put (one that moves, moves in every link
  already shared: the reverb's size did,
  [ADR-041](../decisions/adr-041-a-reverb-size-keeps-its-number-not-its-tail.md)), and
  the link is 3–8× shorter: 150–750 characters across the
  factory bank instead of about 1,250, which keeps the QR code small enough to
  scan ([share-dialog](share-dialog.md)). The payload codec is song links' own
  (deflate-raw + base64url, or the `j:` fallback), shared through
  `link-payload.ts` so the two cannot drift.
- **REQ-a-preset-link-opens-the-import-wizard** — **Opening a preset link opens
  the import wizard on its review step.** The decoded text goes through
  `parsePresetPayload(text, bus)` — the same door as a file or a paste — and each
  incoming preset is expanded with `expandPresetParams`, so what is stored is the
  complete sound and re-importing a link of a stored sound reads `identical`. A
  bank file in the payload is accepted the same way. Opening the wizard raises a
  modal, so like `#songUrl=`'s consent prompt it waits for the start handler
  (song-share-link.md REQ-a-linked-fetch-needs-consent): a modal raised behind the
  start modal cannot be reached. With no start modal (auto-start) it opens at once.
  A link carrying both `#song=` and `#preset=` is a song link; the preset part is
  ignored.
- **REQ-a-one-sound-link-imports-and-loads** — **A link carrying one sound
  imports it and loads it.** The point of a sound link is to hear it, so for a
  single incoming preset the review step's confirm reads **Import and load** and,
  after writing, applies the stored preset like a dropdown pick
  ([presets](presets.md) REQ-loading-a-preset-is-a-bulk-apply). It is still the
  player's click: cancelling leaves the live sound alone. When that sound is
  already stored identically, nothing needs writing and the confirm reads
  **Load**. A bank link, or a preset that is skipped as a conflict, imports only.
- **REQ-a-preset-link-clears-when-imported** — **The hash clears when the import
  is confirmed** (`history.replaceState`, as song-share-link.md
  REQ-hash-clears-only-on-success). Cancelling the wizard, a payload that will not
  decode, or one the wizard refuses leaves the hash in the address bar to inspect
  or retry.
- **REQ-a-preset-link-is-bounded** — **The payload is bounded** like a song link's
  (untrusted-input.md REQ-bounds-in-the-validator-sizes-in-the-codec): it inflates
  under `MAX_PRESET_JSON_BYTES` (1 MiB — a bank of every factory sound is about
  a tenth of it), throwing during the read rather than after. A payload that
  will not decode raises the shared `alertDialog` ("Could not load the shared
  sound"), never the native `alert()`. The validator's own bounds
  (`MAX_PARAM_KEYS`, `MAX_NAME_CHARS`) apply as for any preset file. There is no
  `#presetUrl=`: a sound is small enough to always ride in the link, so nothing is
  fetched.
- **REQ-an-agent-can-share-a-sound** — **The [MCP server](mcp-server.md)'s
  `make_share_link` takes a `preset` as well as a `song`** (exactly one of the
  two). The preset is validated like `validate_preset` and encoded in the same
  sparse wire format, with `node:zlib` in place of Compression Streams, so an
  agent that authored a sound can hand it back as a link.
- **REQ-the-preset-manager-shares-a-link** — **The preset manager gains a Share
  link row** (`preset-mgr-share`), beside Export preset, which opens the
  [share-dialog](share-dialog.md) for the live sound's link: copy it, or scan it
  as a QR code. (A song link has no QR: it does not fit in one,
  song-share-link.md Open questions.)
- **REQ-the-decoder-loads-only-for-a-sound-link** — **Boot checks the hash
  with `parsePresetLink` alone**, from `preset-link-hash.ts`, which imports
  nothing. The decoder and reader (`preset-link.ts`) load through `import()` in
  the start handler, only when the hash carries a sound link
  ([runtime-performance](runtime-performance.md) REQ-boot-cost-matches-the-request).
  A failed load is reported by the same `alertDialog` as a payload that will not
  decode, and the hash stays.

## Technical design

### Contract / public interface

```ts
// src/state/link-payload.ts — the wire format both link kinds share (pure)
export async function encodeLinkPayload(json: string): Promise<string>;
export async function decodeLinkPayload(payload: string, cap: number, noun: string): Promise<string>; // throws

// src/state/preset-link.ts (pure)
export function parsePresetLink(hash: string): { payload: string } | null;
export async function encodePresetLink(name: string, snap: Snapshot, bus: ParamBus): Promise<string>; // sparse payload
export async function decodePresetLink(payload: string): Promise<string>;  // capped at MAX_PRESET_JSON_BYTES
export function buildPresetShareUrl(origin: string, payload: string): string; // `<origin>/#preset=<payload>`

// src/state/preset-link.ts, continued
export function sparsePresetLinkFile(bus: ParamBus, name: string, presets: Record<string, Snapshot>): PresetFile | PresetBankFile;
export function readPresetLink(text: string, bus: ParamBus): PresetParse;  // parsePresetPayload + expandPresetParams

// src/ui/components/preset-manager-modal.ts
PresetManagerOptions.onImported?: () => void;          // confirm stored everything it meant to (not on cancel or a refusal)
PresetManagerOptions.loadSingle?: boolean;             // REQ-a-one-sound-link-imports-and-loads
PresetManagerOptions.loadPreset?: (name: string) => void;  // the dropdown's own pick, which loadSingle calls

// src/ui/ui-bridge.ts — a link passes its hash-clearing callback; the header sets loadSingle + loadPreset
openPresetImport(parse: PresetParse, link?: PresetLinkImport): void;   // PresetLinkImport = { onImported }
```

`song-link.ts`'s `encodeSongPayload` / `decodeSongPayload` stay, as wrappers over
`link-payload.ts` with `MAX_SONG_JSON_BYTES`, so the MCP server and every caller
are unchanged.

### Data shapes

```yaml
MAX_PRESET_JSON_BYTES: 1048576   # 1 MiB decoded — every factory sound as a bank is ~100 kB
# The payload is a PresetFile (or PresetBankFile) — presets.md REQ-two-preset-file-shapes —
# whose params hold only non-default values; ingest expands them back.
```

### Layer touchpoints & ordering

- `boot/shared-links.ts`: `parseSongLink` first; only when it is null, `parsePresetLink`.
  Loading the decoder, decoding, parsing and the wizard all run from the start handler, through
  `bridge.openPresetImport(readPresetLink(text, bus), { onImported })`: the
  wizard and a decode failure's `alertDialog` are both modals. The header owns
  the manager's options and turns a link into `loadSingle` + `loadPreset`.
- `onImported` clears the hash.

### Persistence

None of its own. The hash is consumed on import; what is stored is an ordinary
preset ([presets](presets.md)).

## Visual aids

```
 open  https://…/#preset=<payload>
   │  boot: decode (capped) → parsePresetPayload(text, bus) → expandPresetParams
   │  start gesture (or none needed)
   ▼
 ┌ Presets ─────────────────────────────┐
 │ Review import                         │
 │  acid bass            new             │
 │            [Cancel] [Import and load] │  → stored + loaded, hash cleared
 └───────────────────────────────────────┘
```

## Scenarios (BDD)

```gherkin
Scenario: A preset link opens the wizard and loads the sound (REQ-a-preset-link-opens-the-import-wizard, REQ-a-one-sound-link-imports-and-loads)
  Given a URL whose hash is #preset=<payload of a preset "linked" with filter.cutoff 40>
  When the app boots
  Then the preset manager opens on its review step listing "linked" as new
  When the user confirms Import and load
  Then "linked" is stored, the live filter.cutoff is 40, and the hash is cleared
# pinned by: e2e/preset-link.spec.ts

Scenario: Cancelling leaves the sound and the hash alone (REQ-a-preset-link-clears-when-imported)
  Given a preset link has opened the wizard
  When the user cancels
  Then nothing is stored, the live sound is unchanged and the hash remains
# pinned by: e2e/preset-link.spec.ts

Scenario: A link is sparse and round-trips to the full sound (REQ-a-preset-link-carries-a-sparse-preset)
  Given a factory sound is live
  When its link is encoded and decoded and expanded
  Then the payload names only the params off their defaults
  And the expanded params equal the captured sound
# pinned by: tests/state/preset-link.test.ts

Scenario: Re-importing a stored sound's link reads identical (REQ-a-preset-link-opens-the-import-wizard)
  Given "mine" is stored and its link is opened
  Then the review step lists "mine" as identical
# pinned by: tests/ui/preset-manager-modal.test.ts

Scenario: A bank link imports only (REQ-a-one-sound-link-imports-and-loads)
  Given a preset link carrying a bank of two sounds
  Then the confirm reads Import 2, and the live sound is unchanged after it
# pinned by: tests/ui/preset-manager-modal.test.ts

Scenario: An oversized payload is refused mid-inflate (REQ-a-preset-link-is-bounded, failure)
  Given a #preset= payload that inflates past MAX_PRESET_JSON_BYTES
  When decodePresetLink runs
  Then it throws before materializing the whole output
# pinned by: tests/state/preset-link.node.test.ts

Scenario: A song link wins over a preset link (REQ-a-preset-link-opens-the-import-wizard, edge)
  Given a hash carrying both #song= and #preset=
  Then the song is applied and no preset wizard opens
# pinned by: tests/state/preset-link.test.ts

Scenario: The preset manager's Share link row opens the share window (REQ-the-preset-manager-shares-a-link)
  When the user clicks preset-mgr-share
  Then the share window shows a link whose payload decodes to the live sound
# pinned by: tests/ui/preset-manager-modal.test.ts, e2e/preset-link.spec.ts

Scenario: A boot without a sound link never loads the decoder (REQ-the-decoder-loads-only-for-a-sound-link)
  Given src/boot/shared-links.ts
  Then it imports parsePresetLink from preset-link-hash.ts and nothing from preset-link.ts statically
  And it reaches preset-link.ts only through import(), inside the decode's try
# pinned by: tests/state/preset-link.test.ts
```

## Tests & verification

- Unit: `tests/state/preset-link.test.ts`, `tests/state/preset-link.node.test.ts`
  (real deflate + the cap), `tests/ui/preset-manager-modal.test.ts` — `npm test`
- E2E: `e2e/preset-link.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`

## Open questions / future

- A `#presetUrl=` (a hosted preset fetched on consent, like `#songUrl=`) is not
  built: a sound always fits in the link itself, so a fetch would only add a
  consent prompt and a third party.
