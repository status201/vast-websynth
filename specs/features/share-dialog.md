# Share window (copy a link, or scan it as a QR code)

```yaml
id: share-dialog
status: implemented
version: 1
owner: ui
related:
  - preset-share-link    # the preset manager's Share link row opens it
  - song-share-link      # why a song link has no QR (its Open questions)
  - webrtc-sync          # the pairing QR whose renderer this shares
  - ui-themes            # the QR stays black on white
  - lazy-load-failure    # opened through loadSurface
  - runtime-performance  # the QR encoder stays off the entry chunk
  - add-a-modal-dialog
source:
  - src/ui/components/share-dialog.ts     # openShareDialog
  - src/ui/components/share-door.ts       # showShareWindow: the lazy door
  - src/ui/components/qr-canvas.ts        # renderQr, moved out of sync-pair-modal.ts
  - src/ui/components/sync-pair-modal.ts  # imports renderQr from qr-canvas
  - src/ui/styles/share-dialog.module.css
```

## Background / Why

A share link is easiest to send in chat, but between a laptop and a phone in the
same room a QR code is quicker: point the phone at the screen and the sound opens.
The app already draws a camera-scannable QR for WiFi pairing
([webrtc-sync](webrtc-sync.md)), with the vendored encoder (ADR-003). This
window shows a link as a QR, as text and as a Copy button.

It serves sound links ([preset-share-link](preset-share-link.md)). A song link
does not fit in a QR code at all — even an empty song's is about 3,300
characters, past the largest QR's 2,953 bytes — so the song export modal keeps
its Copy Link alone (song-share-link.md, Open questions).

## Requirements

- **REQ-one-window-shares-a-link** — **`showShareWindow(title, url)`
  shows a link three ways:** a QR code of it, the URL itself in a read-only,
  selectable field (`share-url`), and a **Copy link** button (`share-copy`,
  through the shared `copyText` / `flashCopied`). It is a `Modal`
  ([add-a-modal-dialog](../recipes/add-a-modal-dialog.md)); `share-dialog` is
  its body's testid.
- **REQ-the-share-qr-is-scannable** — **The QR is drawn by the pairing QR's
  renderer** (`renderQr`, moved to `qr-canvas.ts` and shared): one device pixel
  per module plus the quiet zone, upscaled with `image-rendering: pixelated`, black
  on white in every theme ([ui-themes](ui-themes.md)
  REQ-the-pairing-qr-stays-black-on-white).
- **REQ-a-link-too-long-for-a-qr-says-so** — **A link too long for any QR
  version says so in the QR's place** (`share-qr-too-long`): "This link is too
  long for a QR code (N characters) — copy it instead." One sound always fits
  (preset-share-link.md REQ-a-preset-link-carries-a-sparse-preset), but the
  window takes any URL, and a caller must not get a silently missing code. Copy
  still works.
- **REQ-the-share-window-is-lazy** — **The window and the QR encoder load on
  first use**, as one lazy chunk, through `loadSurface` (lazy-load-failure.md
  REQ-every-lazy-trigger-reports), so neither costs the entry chunk
  ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request). `share-door.ts` is the only door.

## Technical design

### Contract / public interface

```ts
// src/ui/components/share-door.ts (entry side) — the only way in
export function showShareWindow(title: string, url: string): void;

// src/ui/components/share-dialog.ts (lazy)
export function openShareDialog(opts: { title: string; url: string }): void;

// src/ui/components/qr-canvas.ts — moved from sync-pair-modal.ts
export function renderQr(canvas: HTMLCanvasElement, text: string): boolean; // false = too long for any version
```

`renderQr` gained a boolean result so a caller can say "too long" instead of
hiding the canvas silently. The pairing modal ignores it, as it always did.

### Layer touchpoints & ordering

- `preset-manager-modal.ts`: `preset-mgr-share` builds the sound's link
  (preset-share-link.md), then `showShareWindow`.

## Visual aids

```
 ┌ Share "acid bass" ───────────────────┐
 │        ┌──────────────┐               │
 │        │ ▀▄█ QR ▄▀█▄  │  black on white
 │        └──────────────┘               │
 │  [https://…/#preset=…           ]     │  share-url (read-only, selectable)
 │                      [ Copy link ]    │  share-copy
 └───────────────────────────────────────┘
```

Testids: `share-dialog`, `share-qr`, `share-qr-too-long`, `share-url`,
`share-copy`.

### Gesture inventory

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| tap Copy link | copy the URL, flash "Copied!" | the export modal's Copy Link |
| focus the URL field | select it all, for a manual copy | browser share sheets |
| Escape / ✕ / backdrop | close | every `Modal` |
| tap the QR | — nothing: it is for a camera | — |

## Scenarios (BDD)

```gherkin
Scenario: The share window shows, and copies, the link (REQ-one-window-shares-a-link)
  Given the window opens with a URL
  Then share-url holds the URL and share-qr is drawn
  When the user taps share-copy
  Then the clipboard holds the URL
# pinned by: tests/ui/share-dialog.test.ts, e2e/preset-link.spec.ts

Scenario: A link too long for a QR says so and still copies (REQ-a-link-too-long-for-a-qr-says-so)
  Given a URL longer than any QR version holds
  Then share-qr-too-long names the length, and share-copy still copies
# pinned by: tests/ui/share-dialog.test.ts

Scenario: The pairing QR still renders through the shared renderer (REQ-the-share-qr-is-scannable)
  Given the WiFi pair modal shows an offer
  Then its QR is drawn by renderQr from qr-canvas.ts
# pinned by: tests/ui/sync-pair-modal.test.ts

Scenario: The window and the QR encoder stay off the entry chunk (REQ-the-share-window-is-lazy)
  Then the share window is reached only through an import() that reports a failed load
# pinned by: tests/ui/lazy-load-failure.test.ts
```

## Tests & verification

- Unit: `tests/ui/share-dialog.test.ts`, `tests/ui/sync-pair-modal.test.ts`,
  `tests/ui/lazy-load-failure.test.ts` — `npm test`
- E2E: `e2e/preset-link.spec.ts` — `npm run e2e`
- Build: `npm run build && npm run check:bundle` (the entry budget)
