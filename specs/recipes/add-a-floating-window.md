# Recipe — add a floating window

```yaml
id: add-a-floating-window
status: implemented
version: 2
owner: core
related:
  - architecture
  - ../features/floating-window.md
  - add-a-ui-component
  - add-a-modal-dialog
source:
  - src/ui/components/floating-window.ts
  - src/ui/components/floating-window-load.ts  # loadFloatingWindow: the shell is a lazy chunk
  - src/ui/components/transport-controls.ts   # createTransportWindowController (worked instance)
  - src/ui/components/window-controller.ts   # createWindowController + windowDoor
  - src/ui/components/xy-pad-window.ts        # a window shared by three launchers (perf-xypad, livefx-xypad, motion-xypad)
```

A repeatable **playbook**, not a feature. `FloatingWindow`
(`src/ui/components/floating-window.ts`) is a reusable **non-modal** draggable
window: use it whenever a tool must hover over the synth while the instrument
underneath stays fully interactive. The launcher ceremony (a toggle button that
lazily builds the window and holds it alive across closes) is the same every
time, so it is one helper: `createWindowController` owns the window and any
number of buttons are its doors. The concrete worked instance is TRANSPORT
(`createTransportWindowController` in `src/ui/components/transport-controls.ts`); see
[`floating-window`](../features/floating-window.md).

## Background / Why

`FloatingWindow` is the sibling of [`Modal`](add-a-modal-dialog.md): same
fade/lifecycle idiom, but no backdrop and no Escape binding, so it never
intercepts pointer events on the synth and never steals the panic key. Unlike
single-use `Modal`, one `FloatingWindow` instance is a **re-openable toggle** —
so the launcher builds it once and reuses it, keeping the tool's live state
(and any `ParamBus` bindings) alive while hidden.

## Steps

### 1. Build the tool as a component — `src/ui/components/<tool>.ts`

Follow [add-a-ui-component](add-a-ui-component.md): a factory/class exposing an
`el` (and a `destroy()` if it subscribes to the bus). This is the content that
goes *inside* the window; it knows nothing about the window.

### 2. Give it a controller and a door — beside the component

Model it on `createTransportWindowController`. `createWindowController` builds the
window lazily on first open and keeps the instance so its live state survives
close→open; `windowDoor` turns any button into a door onto it
([floating-window](../features/floating-window.md) REQ-one-controller-many-doors):

```ts
export function createToolWindowController(bus: ParamBus, store: ToolStore): WindowController {
  const ctl = createWindowController(async (closed) => {
    // The shell is a lazy chunk (floating-window.md REQ-the-shell-loads-with-the-first-window):
    // a failed load is reported, and Retry presses the door again.
    const fw = await loadSurface('the Tool window', loadFloatingWindow, () => void ctl.toggle());
    if (!fw) return null;
    const win = new fw.FloatingWindow({ title: 'Tool', testId: 'tool-window', onClose: closed });
    win.body.appendChild(createTool(bus, store).el);
    return win;
  });
  return ctl;
}
// a door — as many as you like, all on the one window:
windowDoor(win, createDjButton('Tool', 'perf-tool'));
```

Build the controller once per app, in `src/ui/shell/windows.ts`, and hand it to
every region with a door — the [shortcut dock](../features/shortcut-dock.md) is
one, if the window belongs in its catalogue. `FloatingWindow` itself is only a
type import here: a value import would put the shell back in the entry chunk. A
window whose content is also a lazy `import()` loads both in one `loadSurface`
(`Promise.all`, as `createModMatrixWindowController` does).

**Optional — a widget too.** If the tool is worth keeping on screen, add it to the
[widget area](../features/widget-area.md)'s catalogue (`WIDGET_SIZES`,
`WIDGET_TITLES`, the content switch in `widget-area.ts`). Give your builder a
`testIdPrefix` option, as `buildMatrix` and `buildTransportControls` have, so the
widget and the open window never mint the same testid, and size it in units from
what its one row of controls needs (REQ-the-widget-catalogue). A tool that needs a
surface of its own, as the XY Pad does, stays a window: a row of the area is too
short for it.

**Optional — a title-bar control (`leading`).** To put a caller-owned button in
the **top-left of the title bar** (e.g. a settings/gear toggle), have the tool
component expose that element and pass it as `leading`. Build the content
**before** the window so the element exists:

```ts
const tool = createTool(bus, store);          // exposes { el, gear, destroy }
const win = new fw.FloatingWindow({           // inside the async build above
  title: 'Tool', testId: 'tool-window',
  leading: tool.gear,                         // inserted before the title
  onClose: closed,
});
win.body.appendChild(tool.el);
```

`FloatingWindow` stops the leading control's `pointerdown` so clicking it never
starts a window drag (same guard as the ✕ button). The worked instance is the XY
Pad's gear, which collapses its axis dropdowns — see
[`xy-pad`](../features/xy-pad.md).

**Optional — a resize grip (`resizable`).** For a tool whose content is worth
more room, pass `resizable` and let your CSS read the custom property it writes
on the window, with today's size as the fallback (`width: var(--tool-w, 240px)`).
You supply the limits (`bounds()`), the live size (`measure()`), the stored
preference (`initial`, via `src/state/size-pref.ts`) and what commit and reset do;
the window places the grip, caps it to the viewport and hides it while minimised.
Call `win.refreshSize()` when your content's size changes. Worked instances: the
TRANSPORT window's right edge (`transport-controls.ts`) and the XY Pad's corner
(`xy-pad-window.ts`) — [floating-window](../features/floating-window.md)
REQ-a-window-may-be-resizable, [resize-handle](../features/resize-handle.md).

### 3. Verify

```bash
npm run typecheck   # primary gate
npm test            # tests/ui/floating-window.test.ts
npm run e2e         # e2e/xy-pad.spec.ts drives the toggle end-to-end
```

## Gotchas

- **Non-modal on purpose.** No backdrop is created and Escape is *not* bound —
  Escape belongs to the global panic handler (floating-window REQ-escape-does-not-close-a-window). If you
  need a dimmed, click-blocking dialog, use [`Modal`](add-a-modal-dialog.md)
  instead.
- **Lay out the body with your own class** (`win.body.className += …`) — the
  window hides a minimised body inline, so no `display` of yours can keep it
  showing ([floating-window](../features/floating-window.md)
  REQ-a-collapsed-body-stays-hidden). Its stylesheet is a `components`-layer
  module, or `panels` if it composes a panel's classes
  ([css-cascade-layers](../features/css-cascade-layers.md)).
- **Reuse the instance.** Build the window once and toggle `open()`/`close()`;
  don't `new` it per click — that discards live state and defeats floating-window.md REQ-floating-window-reopens.
- **z-index tier is 950** — above panels (~100), below `Dropdown`/`Modal`
  (1000), so a `Dropdown` opened inside the window still renders on top.
- The title-bar drag is **viewport-clamped**; the ✕ button stops propagation so
  clicking it never starts a drag. Both are handled by the component — you don't
  wire them.
- A **`leading`** control (optional) renders second in the title bar, after the built-in minimise button and left
  of the title; its `pointerdown` is stopped for you. Build your content before
  the window so the element exists to pass in.

## Scenarios (BDD)

```gherkin
Scenario: The launcher toggles a re-openable non-modal window
  Given a launcher button bound to a FloatingWindow
  When the button is clicked, then clicked again
  Then the window opens (content mounts) and then closes, with no backdrop ever added
# pinned by: tests/ui/floating-window.test.ts, e2e/xy-pad.spec.ts
```

## Tests & verification

- `tests/ui/floating-window.test.ts` — the component contract (toggle, no
  backdrop, drag, Escape ignored, idempotent close).
- `e2e/xy-pad.spec.ts` — the launcher pattern driven in a real browser.
- `npm run typecheck` / `npm test` / `npm run e2e`.
