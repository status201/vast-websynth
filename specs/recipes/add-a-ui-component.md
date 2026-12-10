# Recipe — add a UI component

```yaml
id: add-a-ui-component
status: implemented
version: 4
owner: core
related:
  - architecture
  - input-control
source:
  - src/ui/components/switch.ts          # reference component
  - src/ui/styles/switch.module.css
  - tests/ui/switch.test.ts
  - src/ui/components/knob.ts             # drag-scoped window listeners
  - src/ui/components/strip.ts
```

How to add a hand-built DOM component (no framework, no virtual DOM), following the
existing `ui/components/` widgets.

## Background / Why

The UI is plain `document.createElement` DOM. A component is a small class/factory
that owns an element, binds to the [`ParamBus`](../architecture.md) (never
the engine directly), and carries a **stable `data-testid`** so E2E specs can select
it despite hashed CSS-Module class names.

## Steps

### 1. The component — `src/ui/components/<name>.ts`

Model it on `switch.ts`:

```ts
import styles from '../styles/<name>.module.css';
import type { ParamBus } from '../../state/params';
import { onPress } from '../press';

export class MyControl {
  readonly el: HTMLElement;
  private unsub: () => void = () => {};
  constructor(bus: ParamBus, paramId: string, label: string) {
    this.el = document.createElement('button');
    this.el.className = styles.root!;
    this.el.dataset.testid = `mycontrol-${paramId}`;   // stable testid
    onPress(this.el, () => bus.set(paramId, /* next value */ 1));   // never `click`: touch-press.md
    this.unsub = bus.subscribe(paramId, (v) => {
      this.el.classList.toggle('on', v >= 0.5);         // global state class
    });
  }
  destroy(): void { this.unsub(); }
}
```

### 2. The styles — `src/ui/styles/<name>.module.css`

CSS Modules. Reference global **state classes** (`.on`, `.active`, `.playing`) with
`:global(...)`; bridge global classes alongside module classes where global
descendant selectors target children (`className: 'switch-label ' + styles.label!`).

**Wrap the whole file in its cascade layer** — `@layer controls { … }` for a leaf
control, `components` for a widget or dialog built from controls, `panels` for a
panel. The rule: a layer above every module whose classes share an element with
this one ([css-cascade-layers](../features/css-cascade-layers.md)
REQ-a-composer-outranks-what-it-composes). Where the import sits no longer
matters; a file with no layer fails `tests/ui/css-layers.test.ts`.

**Colour only through a token**, named by what it colours — `var(--well)`,
`var(--text-dim)`, an alpha as `color-mix(in srgb, var(--accent) 18%, transparent)`.
A hex or `rgb()` of the palette fails `tests/ui/theme-tokens.test.ts` (black or white
shadow and shine are the exception). If no token fits the role, add one to
`theme.css` and to every theme file ([ui-themes](../features/ui-themes.md)
REQ-every-colour-is-a-token); a canvas reads its colours from `ui/theme-colors.ts`.

### 3. Mount + test

`appendChild` it where it belongs (a region under `ui/shell/`, or a panel). Add a jsdom unit test
(`tests/ui/<name>.test.ts`).

## Gotchas

- **Append every sub-container to the root.** Orphaned subtrees (built but never
  appended) render blank — a known past bug.
- Mint the `data-testid` at the factory level; prefer testids over button text in
  specs (capitalised text collides case-insensitively under Playwright).
- `bus.subscribe` fires immediately with the current value (so the control paints
  correctly on mount) and returns an unsubscribe — store it for `destroy()`.
- **`destroy()` must undo everything wired outside the component's own subtree** —
  bus subscriptions, `ResizeObserver`s, and window/document listeners. A listener
  added to `window`/`document` in the constructor leaks for any component that is
  ever rebuilt (e.g. the drum tuning strip rebuilds its `Knob`s on track change),
  and it keeps the (now-detached) instance alive.
- **Drag handlers on `window` must be drag-scoped.** Attach `pointermove`/
  `pointerup`/`pointercancel` on `pointerdown`; remove them on `pointerup`/
  `pointercancel` **and** in `destroy()` (removing a never-added listener is a
  no-op, so this is safe even when `destroy()` runs mid-drag). This both prevents
  the leak above and stops *every* live instance from running its move handler on
  every page pointer move — only the one being dragged listens. `knob.ts` and
  `strip.ts` are the reference implementations (`studio-waveform.ts` and
  `floating-window.ts` follow the same shape). The rule is easy to lose in a
  helper: `step-settings.ts`'s slider once attached at construction, and because
  that row is mounted three times with three sliders each, it put **nine**
  handlers on every pointer move in the app. If a component builds several
  sub-controls, check each one.
- **A `window` drag listener hears every pointer, so filter by `pointerId`.**
  Remember the `pointerId` that started the stroke; ignore moves and ups from any
  other pointer, and ignore a second `pointerdown` while a stroke is live. On a
  touch screen a second finger otherwise drives the knob the first finger holds,
  or lifting it ends the first finger's drag
  ([runtime-performance](../features/runtime-performance.md)
  REQ-a-drag-follows-only-its-own-pointer).
- **A tappable control uses `onPress()` (`src/ui/press.ts`), not `click`.** A
  browser drops the click of a tap made while another finger is down, so a
  click-wired button is dead while the player holds a chord
  ([touch-press](../features/touch-press.md) REQ-a-tap-lands-while-other-fingers-hold).
- **A wheel that steps a value goes through `attachWheelSteps()`**
  (`src/ui/wheel-steps.ts`), never a raw `wheel` listener. It takes the wheel only
  once the pointer was aimed at the control, so a page scroll passing over changes
  nothing, and it steps by distance, not per event
  ([wheel-steps](../features/wheel-steps.md)
  REQ-a-wheel-control-takes-only-an-aimed-gesture,
  REQ-a-wheel-gesture-steps-by-distance).
- **A row of choices is a `SegmentedGroup`** (`Segmented` when the choice is a
  param), never buttons hand-rolled into `segmented.module.css`
  ([segmented-group](../features/segmented-group.md)
  REQ-one-primitive-builds-every-segmented-row); `tests/ui/segmented-group.test.ts`
  fails on a new importer of that stylesheet.
- **A glyph on a control is an inline SVG from `UI_ICONS`**
  (`src/ui/components/ui-icons.ts`), never a typed arrow, caret, ✕ or emoji. The app
  bundles no font, so on Android a typed glyph falls through to a symbol or
  colour-emoji face ([iconography](../features/iconography.md)
  REQ-a-control-glyph-is-inline-svg); `tests/ui/iconography.test.ts` fails on one.
- **The label describes what the control does**, never a maker or a product
  ([control-labels](../features/control-labels.md) REQ-a-label-describes-never-brands).
- **A focused control consumes exactly the keys it handles** — `stopPropagation`
  on those and nothing else — so every other key still reaches the global
  shortcuts ([knob-keyboard-access](../features/knob-keyboard-access.md)
  REQ-the-keys-a-focused-knob-owns).
- **Convert pointer coordinates before mixing them with sizes.** Above or below a
  100% UI scale the desktop zooms `<html>` with CSS `zoom`, so `clientX`, a rect
  edge or `innerWidth` is not in the page's own pixels. Read them through
  `toLocal()` / `localRect()` (`src/ui/ui-scale.ts`) before comparing them with an
  element's size or sizing a canvas ([ui-scale](../features/ui-scale.md)
  REQ-coordinates-are-converted-at-the-read). At 100% both are identities, so test
  at another scale.
- **Measure layout once per gesture, not once per move.** Read
  `getBoundingClientRect()` on `pointerdown` and reuse it for the stroke — the
  control cannot move mid-drag, and reading it per move forces a layout on every
  frame of the drag.
- **Guard repaints on what you write, not on the value.** A control bound to a
  param can be repainted at *frame rate* — the motion sequencer automates params
  60×/s — so cache the rounded angle / formatted string / class you last wrote and
  skip the unchanged ones, each independently. Guarding each write (rather than
  returning early from `render`) keeps the DOM exactly in step with the newest
  value. `Knob.render`, `Scope.mirrorPeak` and `StepButton.setViz` all do this;
  see [runtime-performance](../features/runtime-performance.md) REQ-dom-writes-are-guarded-on-what-is-rendered. Prefer
  `transform` over layout-triggering properties (`width`, `top`) for anything
  repainted continuously — `GrMeter` and the step-settings slider fill use
  `scaleX`.

## Scenarios (BDD)

```gherkin
Scenario: The control writes and reflects the bus
  Given a MyControl bound to paramId 'x'
  When the user interacts with it
  Then bus.set('x', …) is called
  And a later bus change repaints the control (subscribe)
# pinned by: tests/ui/<name>.test.ts (jsdom)
```

## Tests & verification

- `tests/ui/<name>.test.ts` (jsdom; no AudioContext needed), e.g. mirror
  `tests/ui/switch.test.ts`. `npm test` / `npm run typecheck`.
