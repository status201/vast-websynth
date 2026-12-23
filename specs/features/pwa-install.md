# PWA install experience (wake lock, fullscreen, file handling, offline)

```yaml
id: pwa-install
status: implemented
version: 7
owner: Gijs
related:
  - architecture
  - ios-audio
  - responsive-header
  - project-export
  - mcp-server
  - play-offline         # the opt-in full copy this worker stores and refreshes
source:
  - src/utils/wake-lock.ts
  - src/ui/components/fullscreen-button.ts
  - src/audio/ios-audio-session.ts
  - src/state/project.ts
  - src/ui/panels/song-panel.ts
  - src/ui/panels/song-io.ts            # importBytes / importFile behind SongPanel
  - src/ui/ui-bridge.ts
  - src/ui/app.ts
  - src/boot/audio-state.ts
  - src/boot/service-worker.ts
  - src/boot/warm.ts
  - src/boot/shared-links.ts
  - src/types/pwa.d.ts
  - public/sw.js
  - public/site.webmanifest
  - scripts/generate-icons.mjs
  - scripts/lib/og-card.mjs             # the social card, around the icon
  - scripts/lib/ttf-outline.mjs         # the card's type, outlined to paths
```

`public/sw.js`, `public/site.webmanifest`, `index.html` and `scripts/` are not
SDD-gated paths, but this spec is their source of truth anyway — treat a change
to any of them as a change to this spec.

## Background / Why

The app has been installable (add-to-homescreen) via `site.webmanifest`
(`display: standalone`, maskable SVG icon), but used none of the richer
installed-app capabilities. As an *instrument*, the installed experience should
behave like a native music app: the screen must not sleep mid-jam, the app
should be able to run truly fullscreen, iOS should get a proper homescreen icon
and keep playing with the mute switch on, the OS should open song files
(`.json` / `.websynth.zip`) with the app, and — once installed — the app should
boot with no network. Everything is hand-written and dependency-free (no
vite-plugin-pwa/workbox), per ADR-003's precedent.

## Requirements

- **REQ-wake-lock-follows-the-context** (wake lock) — The screen wake lock is
  held **iff the AudioContext is running**: acquired when the context enters
  `running`, released when it suspends/closes. When the OS auto-releases the
  lock (tab hidden), it is re-acquired on visibility return while still wanted.
  Unsupported browsers and rejected requests are silent no-ops — the feature
  never surfaces errors.

  **It cannot be driven by `statechange` alone.** That listener is the mechanism
  for every *later* transition, but a context the browser created already
  `running` ([audio-lifecycle](audio-lifecycle.md) REQ-the-gesture-is-required-only-when-required) never fires one, and
  resuming an already-running context does not either — so on precisely the
  devices that skip the start modal the lock would never be taken at all. The boot
  therefore also syncs the lock explicitly once, straight after the auto-start
  resume. The modal path needs no such call: there the context really does
  transition, so the listener covers it.
- **REQ-manifest-and-button-drive-fullscreen** (fullscreen) — The manifest
  declares `display_override: ["fullscreen", "standalone"]` (installed Android
  launches with no status bar; `display: standalone` remains the fallback). The
  header carries a fullscreen toggle button driving the Fullscreen API. While
  fullscreen is engaged the button carries `on`, `aria-pressed="true"`, the
  compress glyph and the orange active glow (`header-toggle.module.css` `toggleActive` —
  the same treatment the ⓘ info-badges button gets while the badges are showing).
  The button is **absent** (not disabled) when `document.fullscreenEnabled` is
  falsy (iPhone Safari).
  - **"Fullscreen" means the window, not just an element.** The state is
    `document.fullscreenElement` **or** `matchMedia('(display-mode: fullscreen)')`.
    The second is the only thing that sees the window-level kind — an installed
    Android app the manifest launched fullscreen, or a desktop F11 — where
    `fullscreenElement` stays `null` and `fullscreenchange` never fires. Reading
    only the element left the button unlit in a fullscreen app, and its first tap
    *requested* fullscreen (visibly nothing) so only the second tap left. The state
    is synced **at creation** and on `fullscreenchange`, the media query's
    `change`, and window `resize` (the fallback for an engine that does not fire
    the query's `change`); a sync that changes nothing writes nothing.
  - **One tap leaves.** Element fullscreen → `exitFullscreen()`. Window-level
    fullscreen with no element → `requestFullscreen()` then `exitFullscreen()` in
    the same gesture — the two taps Android needed, as one. Otherwise →
    `requestFullscreen()`.
  - **Known limit:** browser fullscreen the *user* entered (F11) belongs to the
    browser, and script cannot leave it. If it survives the tap the button stays
    lit — which is the truth — and F11/Esc is the way out. No
    `innerHeight === screen.height` heuristic: zoom and device-pixel ratios make
    it lie.
- **REQ-apple-touch-icon-is-opaque** (icons) — A 180×180 PNG `apple-touch-icon`
  with an opaque `#050302` background (iOS composites transparency onto black)
  is linked from `index.html`; 192/512 PNG icons join the manifest alongside the
  SVG (purpose `any`). The `maskable` entry is its own `icon-maskable-512.png`:
  the same art shrunk into the central 80% safe circle on full-bleed `#050302`,
  because a launcher's mask crops the corners the SVG draws to. PNGs are generated by the
  committed `scripts/generate-icons.mjs` (rasterizes `favicon.svg` via
  Playwright's bundled Chromium — no image deps) and are committed; the same run
  rebuilds the social card (`og-card.svg`/`.png`, `scripts/lib/og-card.mjs`),
  which nests `favicon.svg` as its logo so the two cannot drift. The card's type
  is outlined to paths (`scripts/lib/ttf-outline.mjs`, from the static fonts
  committed under `scripts/fonts/`), so the SVG needs no font to render.
- **REQ-audio-session-type-is-playback** (iOS audio session) —
  `IosAudioSession.unlock()` sets `navigator.audioSession.type = 'playback'`
  when the API exists (Safari 17+), so the synth stays audible with the
  ring/silent switch on silent. This is **additive** to the silent-loop
  workaround (ios-audio.md), never a replacement — Safari <17 still needs the
  loop. Feature-detected, not platform-gated.
- **REQ-manifest-declares-install-extras** (installed-app manifest extras) — The
  manifest declares `id`, `launch_handler: { client_mode: "focus-existing" }` (a
  second launch focuses the running instance — two live instances would both
  make audio), `file_handlers` accepting `.json` + `.zip` + `.mid`/`.midi`
  (single-suffix only; a `.websynth.zip` ends in `.zip`, and content sniffing
  disambiguates; a `.mid` opens the MIDI import review, [midi-import](midi-import.md), and a
  workspace zip its own, [workspace](workspace.md)), and
  `screenshots` for the richer install prompt. Files delivered via
  `window.launchQueue` route through the same import path as the Import button
  (REQ-one-import-parse-path).
- **REQ-service-worker-is-registered** (offline service worker) — `public/sw.js`
  is registered **production-only** (`import.meta.env.PROD`) as `/sw.js?v=<app
  version>`; dev/E2E (the Vite dev server) never registers a SW. Caching:
  **cache-first** for immutable hashed `/assets/*`; **network-first with cache
  fallback** for navigations (falling back to cached `/`) and all other
  same-origin GETs; non-GET and cross-origin requests pass through untouched. A
  core shell (`/`, manifest, icons, the six `/worklets/*.js`) is precached at
  install — including `sync-osc.js`, `flanger.js` and `reverse-delay.js`, which the app
  loads only on first use of oscillator sync, of a flanger or of the REVERSE delay, so an
  installed app can still engage them offline ([oscillator-sync](oscillator-sync.md)
  REQ-the-pair-is-built-on-first-use, [flanger](flanger.md) REQ-the-flanger-loads-on-first-use,
  [delay-types](delay-types.md) REQ-the-other-types-load-on-first-use). **`/mcp` and `/healthz` pass through too**, by path:
  the public MCP endpoint ([mcp-server](mcp-server.md) REQ-the-http-transport-is-stateless) is served from this
  origin by a reverse proxy, and an API response has no business in a cache keyed
  by app version — named on purpose, not left to the non-GET rule and the
  `status === 200` test (a `GET /mcp` answers `405`). Caches are named
  `websynth-<version>`; `activate` purges every other `websynth-*` cache and
  claims clients — so a tab still on the previous release loses its cache the
  moment the new one opens anywhere ([version-skew](version-skew.md) owns what
  that tab then says). Default guarantee: **offline-ready after the first
  revisit/reload** — runtime caching covers only the chunks a page actually
  **fetched** while online (REQ-deferred-chunks-are-warmed-on-idle widens that).
- **REQ-deferred-chunks-are-warmed-on-idle** — The build is not one eager bundle
  (demo songs, jsQR, the sync-pair modal and the MP3 encoder are split off), so a
  deferred chunk a player can reach **offline** is warmed on idle at boot by
  `boot/warm.ts` — that module is the list, not this spec, and a test holds every
  lazy import in `src/` to it: warmed there, or named in the test with the reason it is
  not. It holds the MP3 encoder ([audio-export](audio-export.md) REQ-the-mp3-encoder-loads-lazily),
  the onboarding layer (it also beats the tour's 350 ms auto-launch), the About
  card ([onboarding](onboarding.md) REQ-about-is-the-single-door-for-help — warming
  the room but not the door leaves `?` dead), the importers and dialogs a player
  uses offline, the effects' first-use bodies and the transport's timer worker
  ([transport](transport.md) REQ-a-lost-timer-worker-falls-back). Left cold: a
  gesture-only chunk with nothing to offer offline (jsQR, the sync modal, the AI Prompt
  body), and the signal-flow map for its size ([signal-flow-map](signal-flow-map.md)).
  The warms share one `requestIdleCallback`-with-timeout-fallback and swallow
  their errors; the real `import()` at the trigger retries. A warm is prevention,
  never a guarantee (a first visit that goes offline before idle still has nothing
  cached), which is why the help door also *reports* a failed import
  (onboarding.md REQ-the-help-door-never-fails-silently). **The full guarantee is
  opt-in**: the About card's **Play offline** ([play-offline](play-offline.md))
  downloads every file in `offline-manifest.json` into this cache and marks it
  complete with `/__offline-copy`. While an **older** `websynth-*` cache holds that
  marker, `install` refreshes the whole copy into the new cache after
  `CORE_ASSETS` and **rejects on any failure**, so the old worker and its complete
  cache stay in charge until a refresh succeeds (play-offline.md
  REQ-the-copy-survives-a-release). A device that never pressed it installs as before.
- **REQ-one-import-parse-path** (single import parse path) — Sniffing + parsing
  import bytes
  (`bytes → { file, clips } | errors`) is one pure function
  (`parseSongOrProject`), shared by the song panel's file input, the
  launchQueue consumer and the [paste door](paste-import.md). Applying stays in
  the song panel (`applyProjectBundle`), reachable from outside via
  `UiBridge.importSongFile` (the launchQueue, which hands over the unread `File`
  so it is sized first — untrusted-input.md REQ-a-file-is-sized-before-it-is-read)
  and `UiBridge.importSongBytes` (share links).
- **REQ-install-state-is-diagnosable-on-device** (diagnosable from the device) —
  Because a stale cache is the classic "why am I not seeing the new version?" on
  an installed app, the [debug panel](debug-panel.md) shows the registration
  state (`debug-sw`) and offers **Unregister & reload** (`debug-sw-unregister`,
  confirm-guarded) — the in-app equivalent of DevTools ▸ Application ▸
  Unregister, which an installed PWA has no way to reach. The panel likewise
  reports whether the wake lock is currently **held** (`WakeLockManager.held`),
  which REQ-wake-lock-follows-the-context's intent-based policy otherwise keeps
  invisible.

## Technical design

### Contract / public interface

- `WakeLockManager` (`src/utils/wake-lock.ts`) —
  `new WakeLockManager({ wakeLock?, doc? })` (defaults
  `navigator.wakeLock` / `document`; DI for jsdom tests). `enable()` requests a
  `'screen'` sentinel and remembers intent (`wanted`); `disable()` clears
  intent and releases. Internal: the sentinel's `release` event drops the held
  reference; a `visibilitychange` listener re-requests when
  `wanted && !sentinel && !doc.hidden`. `supported` is false (all methods
  no-op) when `wakeLock` is undefined; `held` reports whether a sentinel is
  live right now (REQ-install-state-is-diagnosable-on-device's readout). Request rejections are swallowed.
- `createFullscreenButton(doc = document): HTMLElement | null`
  (`src/ui/components/fullscreen-button.ts`) — returns `null` when
  `!doc.fullscreenEnabled`; otherwise a `createButton`-based header button
  (testid `fullscreen`) toggling
  `doc.documentElement.requestFullscreen()` / `doc.exitFullscreen()` — or, in
  window-level fullscreen with no element, both in turn. Reads
  `doc.defaultView.matchMedia('(display-mode: fullscreen)')` when present (absent
  in jsdom and old engines: then only the element counts).
- `parseSongOrProject(bytes: Uint8Array, filename: string)`
  (`src/state/project.ts`) — pure async:
  `{ ok: true; file: SongFile; clips: ProjectClipIn[] } | { ok: false; errors: string[] }`.
  Routes via `sniffImportKind` (PK magic first, extension fallback) to
  `parseProjectZip` or `Song.parse` (JSON branch: `clips: []`).
- `SongPanel.importBytes(bytes, name): Promise<boolean>` — parse via
  `parseSongOrProject`, then `showImportErrors` or `applyProjectBundle`
  (existing clip decode / `.needs-reload` / dropdown-sync behaviour).
- `SongPanel.importFile(file): Promise<boolean>` — `oversizedFileMessage` first,
  then `importBytes`; the Import button's and the launchQueue's door.
- `UiBridge.importSongBytes(bytes, name)` / `UiBridge.importSongFile(file)`:
  `Promise<boolean>` — no-op fields rewired by `app.ts` to `importBytes` /
  `importFile` (same pattern as `toggleTransport`).
- `self.__sw` — the SW's pure helpers and constants, exposed for the Vitest
  stub-globals suite (compressor-worklet precedent): `strategyFor`,
  `isHashedAsset`, `isApiPath`, `cacheName`, `CORE_ASSETS`, and (v4) the
  offline-copy contract `CACHE_PREFIX`, `OFFLINE_MARKER`, `OFFLINE_MANIFEST`,
  `parseManifest`, `refreshOfflineCopy` ([play-offline](play-offline.md) REQ-one-offline-marker-contract).

### SW decision table (`strategyFor(url, mode, method)`)

| Request | Strategy |
| --- | --- |
| non-GET, or cross-origin | `passthrough` (SW does not intercept) |
| path starts `/assets/` | `cache-first` (hashed → immutable; `cache.put` on network miss-fill) |
| `mode === 'navigate'` | `network-first-nav` (fallback: cached `/`) |
| any other same-origin GET | `network-first` (`cache.put` on success, cache fallback offline) |

Version: `new URL(self.location.href).searchParams.get('v') ?? 'dev'` →
cache `websynth-<version>`. (v4) Every lookup matches with `{ ignoreVary: true }`
— a host's `Vary: Origin` otherwise hides a file saved by a `fetch()` from the
module script that asks for it ([play-offline](play-offline.md) REQ-cache-lookups-ignore-vary).
`install`: `addAll(CORE_ASSETS)`, then (v4) the
offline-copy refresh when an older cache holds the marker
([play-offline](play-offline.md) REQ-the-copy-survives-a-release), then `skipWaiting()`.
`activate`: delete other `websynth-*` caches + `clients.claim()`.

### Layer touchpoints & ordering

- `src/boot/` wires everything platform-side, keeping `Engine`
  audio-only (ADR-008): a `WakeLockManager` toggled by `engine.ctx`'s
  `statechange` (enable iff `state === 'running'`); the feature-detected
  `window.launchQueue.setConsumer` forwarding each unread `File` to
  `bridge.importSongFile` (a song applies fine behind the start modal —
  state is pure and `decodeAudioData` works on a suspended context); the
  prod-gated SW registration on window `load`.
- `shell/header.ts` appends the fullscreen button (when non-null) into the header's
  preset group, last in the row after ⓘ and ? (responsive-header.md). The bridge is wired in `app.ts` (`mountApp`): `bridge.importSongBytes` /
  `bridge.importSongFile` → the Song panel's `importBytes` / `importFile`.
- `src/types/pwa.d.ts` declares the not-yet-in-lib.dom surfaces:
  `Window.launchQueue` (`LaunchQueue`/`LaunchParams`) and
  `Navigator.audioSession`.

### Persistence

- CacheStorage: `websynth-<version>` (one per active SW version; older ones
  purged on activate). (v4) It may also hold the opt-in full copy and its
  `/__offline-copy` marker ([play-offline](play-offline.md) — the only way a
  device gets every file). Deliberately **not** persisted *by the service worker*:
  no precache of hashed assets unless the user asked for it, no IndexedDB,
  no offline mutation queue. The SW never touches `localStorage`. (The app
  itself does use IndexedDB, for sampler clips — see
  [sample-persistence](sample-persistence.md); the SW is not involved.)

## Scenarios (BDD)

```gherkin
Scenario: wake lock is requested when the app starts itself (REQ-wake-lock-follows-the-context, regression)
  Given the browser created the AudioContext already running, so no modal is shown
   And no statechange will ever fire for it
  When boot finishes its auto-start resume
  Then the lock is requested anyway, from the explicit sync
   And whether the platform grants it is not asserted — a headless browser refuses
     it, and a refusal is a documented silent no-op
# pinned by: e2e/debug-panel.spec.ts

Scenario: wake lock follows the AudioContext
  Given a browser with navigator.wakeLock
  When the AudioContext enters "running" (the start gate, tapped or automatic)
  Then a screen wake-lock sentinel is acquired
  When the AudioContext suspends
  Then the sentinel is released
# pinned by: tests/utils/wake-lock.test.ts

Scenario: wake lock re-acquired after OS auto-release
  Given the lock is wanted and the OS released it on tab hide
  When the document becomes visible again
  Then the lock is re-requested
# pinned by: tests/utils/wake-lock.test.ts

Scenario: wake lock unsupported
  Given a browser without navigator.wakeLock
  When enable() is called
  Then nothing throws and no request is made
# pinned by: tests/utils/wake-lock.test.ts

Scenario: fullscreen toggle
  Given document.fullscreenEnabled is true
  When the header fullscreen button is clicked
  Then documentElement.requestFullscreen() is called and the button gains "on" plus the orange toggleActive glow after fullscreenchange
# pinned by: tests/ui/fullscreen-button.test.ts, e2e/pwa.spec.ts

Scenario: an app launched fullscreen shows it (v6, REQ-manifest-and-button-drive-fullscreen, regression)
  Given the installed app was launched fullscreen by the manifest
   And document.fullscreenElement is null but (display-mode: fullscreen) matches
  When the header is built
  Then the fullscreen button is already "on", aria-pressed, with the compress glyph
# pinned by: tests/ui/fullscreen-button.test.ts

Scenario: one tap leaves a manifest-launched fullscreen (v6, REQ-manifest-and-button-drive-fullscreen, regression)
  Given (display-mode: fullscreen) matches and no element is fullscreen
  When the fullscreen button is clicked once
  Then requestFullscreen() and then exitFullscreen() are called
# pinned by: tests/ui/fullscreen-button.test.ts

Scenario: the button follows window-level fullscreen (v6, REQ-manifest-and-button-drive-fullscreen)
  Given the button is off
  When (display-mode: fullscreen) starts matching and its change (or a resize) fires
  Then the button turns "on"; when it stops matching, the button turns off
# pinned by: tests/ui/fullscreen-button.test.ts

Scenario: fullscreen button absent without the API
  Given document.fullscreenEnabled is falsy (iPhone Safari)
  When the header is built
  Then no fullscreen button is rendered
# pinned by: tests/ui/fullscreen-button.test.ts

Scenario: audioSession set on unlock
  Given Safari exposes navigator.audioSession
  When IosAudioSession.unlock() runs
  Then navigator.audioSession.type is "playback" (and its absence never throws)
# pinned by: tests/audio/ios-audio-session.test.ts

Scenario: OS-launched song file imports
  Given the installed app is registered as a .json/.zip file handler
  When the OS launches it with a song file (launchQueue)
  Then the file's bytes go through parseSongOrProject and apply like an Import-button import
# pinned by: tests/state/project.test.ts (parse); wiring by e2e song/export-project staying green

Scenario: The manifest hands the OS songs, projects and MIDI files (REQ-manifest-declares-install-extras)
  Then file_handlers accepts .json, .zip, .mid and .midi, every extension single-suffix
# pinned by: tests/pwa/manifest.test.ts

Scenario: hashed asset served cache-first
  Given the SW controls the page and /assets/index-abc.js is cached
  When the page requests it
  Then it is served from cache without hitting the network
# pinned by: tests/pwa/sw.test.ts

Scenario: navigation offline
  Given "/" is cached and the network is down
  When the user opens the installed app
  Then the cached "/" is served (network-first fallback)
# pinned by: tests/pwa/sw.test.ts; e2e/shipped.build.ts (the app boots and sounds with the server gone)

Scenario: What was never opened online still opens offline (REQ-deferred-chunks-are-warmed-on-idle, regression)
  Given one online visit that went idle, on which no dialog was opened
  When the app is opened again without a network
  Then the preset manager opens
   And a new lazy import that is neither warmed nor named as cold fails the suite
# pinned by: tests/boot/warm.test.ts, e2e/shipped.build.ts

Scenario: old caches purged on version bump
  Given caches "websynth-1.0.0" and "websynth-1.1.0" exist
  When the 1.1.0 SW activates
  Then "websynth-1.0.0" is deleted and "websynth-1.1.0" kept
# pinned by: tests/pwa/sw.test.ts

Scenario: no SW in dev/E2E
  Given the Vite dev server (import.meta.env.PROD is false)
  When the app boots
  Then no service worker is registered
# pinned by: e2e/pwa.spec.ts (navigator.serviceWorker.controller === null)

Scenario: the MCP endpoint is never cached (v3, REQ-service-worker-is-registered)
  Given a same-origin GET to /mcp or /healthz
  Then strategyFor classifies it "passthrough"
  And a POST to /mcp was already passthrough by the non-GET rule
# pinned by: tests/pwa/sw.test.ts
```

## Tests & verification

- Unit: `tests/utils/wake-lock.test.ts`, `tests/ui/fullscreen-button.test.ts`,
  `tests/pwa/sw.test.ts` (stub `self`/`caches`, import `public/sw.js`),
  `tests/audio/ios-audio-session.test.ts`, `parseSongOrProject` cases in the
  project suite — `npm test`
- E2E: `e2e/pwa.spec.ts` (fullscreen button + no dev SW); existing `song` /
  `export-project` specs cover the refactored import path — `npm run e2e`
- Typecheck: `npm run typecheck`
- Manual offline pass: `npm run build && npx vite preview` → load, reload
  (SW takes control + caches), DevTools → Offline → reload: app boots,
  (v4: for the whole app, press About → **Play offline** first — see
  [play-offline](play-offline.md) Tests & verification),
  worklets load, Tap-to-start makes sound; **the `?` button opens the About
  card and its tour button starts the tour** (REQ-deferred-chunks-are-warmed-on-idle's warm set — the only check
  that the warms actually landed in the cache); Application panel shows one
  `websynth-<version>` cache; a version bump purges the old cache.
- Icons: `node scripts/generate-icons.mjs` regenerates the committed PNGs and
  the social card. It refuses to write an SVG that is not well-formed XML, and
  warns when a line of the card's type is wider than its column.

## Gotchas

- `public/sw.js` is still *served* by the dev server — never register it
  manually while developing (it poisons HMR); if you did, unregister via
  DevTools → Application → Service Workers.
- Registration is deferred to the window `load` event, but `boot()` is async —
  `load` has usually already fired by then, so `boot/service-worker.ts` must check
  `document.readyState === 'complete'` first or the SW silently never
  registers (caught by the manual offline pass; a load-listener alone
  verified fine in unit tests).
- `file_handlers` `accept` extensions must be single-suffix: `".zip"`, never
  `".websynth.zip"`. launchQueue/file_handlers are Chromium-desktop/ChromeOS
  only today; the consumer is feature-detected and silently absent elsewhere.
- `WakeLock.request()` can reject even where supported (battery saver,
  permissions policy) — always swallow.
- iOS blackens apple-touch-icon transparency — the generator bakes `#050302`.
- A tab loaded under version N whose SW updates to N+1 mid-session could miss
  an N-hashed lazy chunk; accepted risk. Note this is a real exposure, not a
  non-issue: REQ-deferred-chunks-are-warmed-on-idle enumerates several split chunks and **none** loads eagerly —
  demos are fetched on click ([song-mode](song-mode.md) REQ-drop-in-demos-are-fetched-on-click), and lamejs, the
  onboarding body, jsQR and the WiFi pair modal are all `import()`ed on demand
  (some warmed on idle from `boot/warm.ts`, which is not the same as bundled).

## Open questions / future

- Precaching the offline copy ([play-offline](play-offline.md)) for *every* visitor is
  not done: the whole build, tens of MB nobody asked for, is the boot-cost rule
  ([runtime-performance](runtime-performance.md) REQ-boot-cost-matches-the-request) at its worst.
- A narrow-form-factor manifest screenshot (the generator's `--screenshot`
  flag) for the mobile install sheet. Not made: the sheet works without one, and a
  screenshot is one more asset to regenerate whenever the UI changes.
