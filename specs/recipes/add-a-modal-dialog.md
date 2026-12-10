# Recipe — add a modal dialog

```yaml
id: add-a-modal-dialog
status: implemented
version: 8
owner: core
related:
  - architecture
  - add-a-ui-component
  - add-a-floating-window
source:
  - src/ui/components/modal.ts
  - src/ui/components/record-sound-modal.ts   # worked instance
```

A repeatable **playbook**, not a feature. `Modal`
(`src/ui/components/modal.ts`) is the shared dialog: backdrop, centred card,
title, Escape-to-close, backdrop-click-to-close, and a fade lifecycle. Use it
for any transient, focus-stealing dialog (about, settings, record-a-sound).
The concrete worked instance is the record-sound modal
(`src/ui/components/record-sound-modal.ts`); `perf-settings.ts` and
`onboarding/info-badges.ts` (a badge's topic modal) follow the same shape.

## Background / Why

Before `Modal`, the about/start dialogs hand-rolled the same backdrop + fade +
Escape logic. `Modal` centralises it so a new dialog only supplies its title and
body. It is **single-use** (an `opened`/`closed` latch): build a fresh instance
each time it appears. Its Escape handler deliberately **beats** the global
panic handler in `shortcuts.ts` — the opposite stance from
[`FloatingWindow`](add-a-floating-window.md), which leaves Escape alone.

## Steps

### Before you build one — is it already a dialog?

A yes/no, a pick of a few options, a name or a notice is already built:
`confirmDialog`, `chooseDialog`, `promptDialog` and `alertDialog` in
`src/ui/components/dialog.ts` each return a promise that settles once
([dialog](../features/dialog.md) REQ-three-helpers-compose-modal,
REQ-choose-dialog-offers-several-options). Build a `Modal` only for a body of your
own.

### 0. Keep the body out of the boot bundle

A dialog is opened by a click, so its body does not belong in the entry chunk
([runtime-performance](../features/runtime-performance.md)
REQ-boot-cost-matches-the-request). Put the body in its own module
(`<dialog>-modal.ts`) and load it from the button through `loadSurface`
(`src/ui/components/lazy-load-toast.ts`), which reports a failed load and
re-runs the whole gesture on Retry
([lazy-load-failure](../features/lazy-load-failure.md)
REQ-every-lazy-trigger-reports, REQ-retry-reruns-the-whole-gesture):

```ts
async function open(): Promise<void> {
  const m = await loadSurface('the performance settings', () => import('./perf-settings-modal'), () => void open());
  m?.openPerfSettingsModal({ /* … */ });
}
```

If the dialog must work offline, add its import to the idle warm list in
`src/main.ts` (`warmDeferred`, [pwa-install](../features/pwa-install.md)
REQ-deferred-chunks-are-warmed-on-idle). Leave it cold only when offline it has nothing
to offer, as the AI Prompt body does. `npm run check:bundle` shows what the
entry chunk saved.

### 1. Construct + fill — `src/ui/components/<dialog>.ts`

```ts
import { Modal } from './modal';

const modal = new Modal({
  title: 'Record a sound',
  cardClass: styles.wide,          // optional width/layout variant
  onClose: cleanup,                // fires exactly once — do teardown here
  dismissOnBackdrop: false,        // optional; default true. false = a multi-step
                                   // flow that must not vanish on a stray outside
                                   // click (e.g. the WiFi pair wizard). Escape
                                   // still closes; provide an explicit Close button.
  closeButton: true,               // optional; a ✕ at the title's right edge
                                   // (UI_ICONS.close) that closes like Escape.
  closeTestId: 'my-close',         // optional; the ✕'s data-testid.
  beforeClose: () => confirmDiscard(),  // optional guard: Escape and the ✕ ask it
                                   // first, and the modal stays open on false.
});
modal.body.appendChild(buildContents());   // caller appends into modal.body
```

Use the `Modal.*Class` static getters (`Modal.titleClass`, `Modal.closeBtnClass`,
…) when you need matching markup inside the body.

### 2. Open + close

```ts
modal.open();                      // mounts to document.body + reveals
// close paths: the × / a Close button (modal.close()), backdrop click, or Escape
```

**A closed modal must not outlive its answer.** `close()` hides the backdrop at
once but leaves the node mounted for the fade (~200 ms) — and `dialog.ts`
settles its promise *before* calling `close()`, so the caller is already running
while the corpse is still in the document. If that caller opens another dialog
inside the fade window, two are mounted at the same time and every element inside
them exists twice: `getByTestId('dialog-choice-mine')` matches two nodes and any
E2E that answers one dialog and immediately raises another is flaky by
construction. (`.backdrop.hidden` already sets `pointer-events: none`, so the
corpse cannot take a *click* — it is DOM presence alone that leaks.)

So **`open()` reaps every modal still fading before it mounts.** A modal that is
mid-close is on its way out by definition: nothing that arrives after it has any
business seeing it. This is deliberately *not* a one-modal-at-a-time rule —
dialogs legitimately stack on top of open modals (a confirm raised from the
preset manager) and that keeps working. Only the *dying* ones are collected.

**Only the top modal answers Escape.** Listeners on one target in one phase run in
the order they were added, so if every open modal answered its own capture-phase
`keydown`, the *oldest* would see Escape first, close itself and stop the event —
a confirm raised from the preset manager would be left standing with its OK still
live. So open modals form a **stack**:
each still listens, but a modal that is not the top one lets the key pass, and
the top one closes alone. The next Escape closes the next one down.

**While any modal is open, the global shortcuts stand down** (v5,
[input-control](../features/input-control.md) REQ-shortcuts-yield-to-an-open-modal).
They ask `anyModalOpen()` from the CSS-free `src/ui/modal-stack.ts` (so
`shortcuts.ts` never pulls in Modal's stylesheet); `Modal.anyOpen()` is the same
query for code that already imports `Modal`. A fading modal does not count.

**A dialog not built on `Modal` joins the stack by hand.** About, the AI Prompt
(both reuse one card across opens) and the start modal build their own backdrop;
each calls `pushModal` when it shows and `removeModal` when it hides, and answers
Escape only while `isTopModal` says it is on top. Without that the shortcuts and
the file drop act on the instrument behind it, and a confirm raised from inside
it loses Escape to the dialog underneath.

### 3. Verify

```bash
npm run typecheck
npm test            # tests/ui/modal.test.ts
```

## Gotchas

- **Its stylesheet is `@layer components { … }`**, the layer `modal.module.css`
  is in. A `cardClass` variant that overrides `.card` therefore wins on
  specificity, not on load order — keep it at least as specific as what it
  overrides ([css-cascade-layers](../features/css-cascade-layers.md)).
- **Type follows [typography](../features/typography.md)**, the rule's one home
  (REQ-typography-rule-has-one-home): serif is display type only, sans is content,
  mono is readouts and pasted text. A test pins it; cite the spec rather than
  restating it.
- **The body's controls follow the control rules**: `onPress()` for every button,
  a `SegmentedGroup` for a row of choices, inline-SVG glyphs
  ([add-a-ui-component](add-a-ui-component.md) → Gotchas).
- **Single-use.** Build a new `Modal` per appearance; don't cache and re-`open()`
  a closed one. (Contrast `FloatingWindow`, which is a re-openable toggle.)
- **Do teardown in `onClose`.** It fires exactly once per close (Escape,
  backdrop click, or `close()`). The record-sound modal disconnects its media
  stream / observers there — leaking those is the classic bug.
- **A guard covers the user's ways out, not yours.** `beforeClose` (sync or
  async) runs for Escape and the ✕ — through `requestClose()`, which a caller's
  own Cancel button should use too. `close()` itself stays unconditional, so a
  flow that has just saved its work closes without being asked. A second
  Escape while the guard is still answering is ignored. The sample studio uses
  it to ask before discarding a recording
  ([sample-recorder](../features/sample-recorder.md)
  REQ-nothing-closes-the-studio-by-accident).
- **Escape beats panic.** `Modal` captures Escape (`stopImmediatePropagation`)
  so it closes the dialog instead of triggering the global panic handler. A
  non-modal tool must *not* do this — use `FloatingWindow` for that.
- **Never put a `backdrop-filter` on the backdrop.** It is full-viewport and
  lives as long as the dialog, so a blur there makes the compositor re-render the
  whole viewport every frame — measured at 60 → 34 fps with a demo playing, and
  it applies to every dialog at once because they share `.backdrop`. The dim is
  the whole effect. → [`runtime-performance.md`](../features/runtime-performance.md)
  REQ-no-viewport-scaled-compositing-on-hot-surfaces, pinned by `tests/ui/overlay-cost.test.ts`.
- Backdrop-click closes only when the click target *is* the backdrop (not a
  child) — handled by the component. Opt out with `dismissOnBackdrop: false` for
  multi-step flows where a stray click would discard progress; pair it with an
  explicit Close button since backdrop-click is then unavailable (Escape still works).

## Scenarios (BDD)

```gherkin
Scenario: A dialog opens, then closes and cleans up exactly once
  Given a Modal with an onClose cleanup callback
  When it is opened and then closed (× / backdrop / Escape)
  Then the card mounts and reveals, then hides, and onClose fires exactly once
# pinned by: tests/ui/modal.test.ts, e2e/mic.spec.ts

Scenario: A closing modal never overlaps the one that replaces it (v4)
  Given a modal that has just been closed and is still playing its fade
  When another modal opens before the fade has finished
  Then the closing one is removed on the spot
  And exactly one modal card is in the document
# pinned by: tests/ui/modal.test.ts

Scenario: Escape closes the top modal only (v5, regression)
  Given a confirm open on top of an open preset manager
  When the user presses Escape
  Then the confirm closes and the preset manager stays open
   And a second Escape closes the preset manager
# pinned by: tests/ui/modal.test.ts

Scenario: A guarded modal asks before Escape closes it (v7)
  Given a Modal whose beforeClose answers false
  When the user presses Escape or clicks its ✕
  Then it stays open and onClose has not fired
  When beforeClose answers true
  Then the next Escape closes it, while close() never asks
# pinned by: tests/ui/modal.test.ts

Scenario: anyOpen reports an open modal, not a fading one (v5)
  Given no modal, then one opened, then that one closed
  Then Modal.anyOpen() is false, true, then false — even while it still fades
# pinned by: tests/ui/modal.test.ts

Scenario: Stacking an OPEN modal still works (v4, edge)
  Given a modal that is open and has not been closed
  When a second modal opens on top of it
  Then both stay mounted — only a CLOSING modal is reaped
# pinned by: tests/ui/modal.test.ts
```

## Tests & verification

- `tests/ui/modal.test.ts` — the lifecycle contract (open/close/Escape/backdrop,
  `onClose` fires once, and v4's reap-on-open).
- `e2e/mic.spec.ts` — the record-sound modal driven in a real browser.
- `npm run typecheck` / `npm test`.
