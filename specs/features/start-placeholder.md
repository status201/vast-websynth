# Start placeholder

```yaml
id: start-placeholder
status: implemented
version: 1
owner: core
related:
  - runtime-performance   # what the start costs
  - brand                 # the name it shows
  - typography
  - ui-themes
  - untrusted-input       # REQ-defence-in-depth-at-delivery — no inline style or script
  - audio-lifecycle       # "Tap to start", which follows it
source:
  - index.html            # the markup
  - src/styles/layout.css # .boot-placeholder
  - src/main.ts           # the failed start
  - src/ui/app.ts         # mountApp clears #app
```

## Background / Why

The instrument appears in one go, once the engine is running and every panel in front
is built. That is main-thread work, so on a slow phone it takes seconds, and until then
the page would be blank: nothing tells the player that it is loading. The placeholder is
a few lines in the page itself, which the browser can draw before any of our code runs.
It makes the wait visible, not shorter.

## Requirements

- **REQ-the-page-says-it-is-loading** — `index.html` ships the product name and
  "Loading…" inside `#app`, drawn with no script of ours. It sits in the middle of the
  empty faceplate in the player's own theme and UI scale, both of which
  `public/theme-boot.js` has set by then.
- **REQ-a-fast-start-shows-no-placeholder** — The placeholder is invisible for its first
  400 ms, so a start faster than that goes straight to the instrument with no flash. The
  delay is a CSS animation of `opacity` alone, never a timer: the main thread is busy at
  that moment, and the browser can run this one without it.
- **REQ-the-instrument-replaces-the-placeholder** — `mountApp` empties `#app` before it
  builds, so the placeholder is never on screen beside the instrument.
- **REQ-a-failed-start-stops-saying-loading** — When the start fails, "Loading…" becomes
  "Could not start. Reload the page to try again.", beside the error message the start
  already gives.
- **REQ-no-script-no-placeholder** — With scripting off nothing will load, so the
  placeholder is not shown and the `<noscript>` page stands alone.

## Technical design

### Contract / public interface

```html
<div id="app" class="app">
  <div class="boot-placeholder">
    <p class="boot-name">VAST G1-J8</p>
    <p class="boot-status">Loading…</p>
  </div>
</div>
```

The class names are global and live in `src/styles/layout.css`, since the page cannot
name a CSS Module's class. Every colour is a token. The name is plain text rather than
the brand block, which only script can build; a test keeps the two names equal
([brand](brand.md) REQ-name-surfaces-call-create-brand).

## Scenarios (BDD)

```gherkin
Scenario: a slow start says it is loading (REQ-the-page-says-it-is-loading)
  Given a device where the boot script has not finished
  When 400 ms have passed since the page was first drawn
  Then the product name and "Loading…" are on screen
# pinned by: e2e/shipped.build.ts

Scenario: the instrument takes its place (REQ-the-instrument-replaces-the-placeholder)
  Given the placeholder is on screen
  When the start completes
  Then the instrument is on screen and the placeholder is gone
# pinned by: e2e/shipped.build.ts

Scenario: a start that fails (REQ-a-failed-start-stops-saying-loading)
  Given a worklet the engine cannot do without does not load
  When the page starts
  Then the placeholder says it could not start, and no longer "Loading…"
# pinned by: e2e/shipped.build.ts

Scenario: the page's own markup and style (REQ-a-fast-start-shows-no-placeholder, REQ-no-script-no-placeholder)
  Given index.html and layout.css
  Then the placeholder names the product as the brand block does
  And it is held invisible by an opacity animation with a delay
  And it is not displayed where scripting is off
# pinned by: tests/ui/start-placeholder.test.ts
```

## Tests & verification

- Unit: `tests/ui/start-placeholder.test.ts`
- The build: `npm run build && npm run e2e:build` — Chromium and Firefox, under the
  shipped policy.
- By eye: a cold load with DevTools' CPU throttling at 6× shows it; a desktop load does not.
