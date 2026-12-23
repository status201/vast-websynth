# Floating window

```yaml
id: floating-window
status: implemented
version: 10
owner: core
related:
  - architecture
  - dialog            # REQ-a-window-may-veto-its-close's confirm is a Modal, which outranks a window
  - record-window     # REQ-a-window-may-veto-its-close's first and only user
  - ../recipes/add-a-floating-window.md
  - resize-handle     # REQ-a-window-may-be-resizable's grip
  - shortcut-dock     # a door onto every shared window (REQ-one-controller-many-doors)
  - widget-area       # shows a window's content in place; not a door
source:
  - src/ui/components/floating-window.ts
  - src/ui/styles/floating-window.module.css
  - src/ui/styles/icon-button.module.css      # the look of − and ✕, shared with the gears and a dialog's ✕
  - src/ui/components/window-controller.ts   # REQ-one-controller-many-doors
  - src/ui/components/floating-window-load.ts # REQ-the-shell-loads-with-the-first-window
  - src/ui/shell/windows.ts                  # the five shared windows, built once per app
```

## Background / Why

A reusable **non-modal** floating panel: a draggable, titled window that hovers
over the synth **without** a backdrop, so the instrument underneath stays fully
interactive while it is open. It is the sibling of [`Modal`](../recipes/add-a-modal-dialog.md)
(`src/ui/components/modal.ts`) — same fade/lifecycle idiom — but deliberately drops
the two things that make `Modal` *modal*: the backdrop that captures clicks, and
the Escape-to-close binding. The first use is the [XY Pad](xy-pad.md); the
component is factored out so future free-floating tools (a piano-roll, a mod
matrix) reuse it.

## Requirements

- **REQ-floating-window-is-non-modal** — Non-modal: no backdrop element is ever
  added to the DOM, so pointer events on the synth behind the window are never
  intercepted. The window itself is `position: fixed`.
- **REQ-floating-window-reopens** — Re-openable toggle: one instance may
  `open()` → `close()` → `open()` repeatedly (unlike single-use `Modal`).
  `open()`/`close()` are each idempotent; `onClose` fires **once per close
  transition** (a double `close()` fires it once). `isOpen` reflects the current
  logical state.
- **REQ-dragged-by-its-title-bar** — Draggable by its title bar: a pointerdown
  on the title bar (but not on the close button) drags the whole window,
  updating `style.left`/`style.top`, clamped so it stays within the viewport.
  Uses `setPointerCapture?.()` (optional-chained — the unit suite runs without capture).
  The drag follows only the pointer that started it
  ([runtime-performance](runtime-performance.md) REQ-a-drag-follows-only-its-own-pointer).
- **REQ-escape-does-not-close-a-window** — No Escape binding: pressing Escape
  does **not** close it (that key is owned by the global panic handler; a
  non-modal tool must not steal it). Closing is via the window's own × button or
  the caller toggling it.
- **REQ-floating-window-fades-like-modal** — Fades like `Modal`: `close()` adds
  the global `.hidden` class and removes the node after the 200 ms transition; a
  re-`open()` before removal cancels the pending removal and reveals it again.
- **REQ-title-bar-has-a-leading-slot** — Optional **leading title-bar slot**:
  `opts.leading` (an `HTMLElement`) is inserted **after** the built-in minimise
  button (REQ-every-window-can-minimise), still left of the title, for a
  caller-owned control (e.g. the XY Pad's gear toggle). Its `pointerdown` is
  stopped so dragging never starts from it (same guard as the close button).
  Layout keeps the minimise button + leading control + title on the left and the
  close button on the right regardless of child count.
- **REQ-every-window-can-minimise** — Built-in **minimise / restore button**:
  every floating window has a minimise button as the **far-left** child of the
  title bar (before `opts.leading`, `minBtn`). Clicking it **collapses** the
  window to just its title bar — the `.body` is hidden (global `collapsed` class
  on the root) — and flips its icon from `UI_ICONS.minus` to `UI_ICONS.plus`;
  clicking again **restores** the body. Both are inline SVG, never a typed `−`/`+`
  ([iconography](iconography.md) REQ-a-control-glyph-is-inline-svg): `−` is not in
  the iconography scan's glyph set (it is also typography), so this REQ's scenario
  is what pins it. The button updates `aria-expanded` (`true` when expanded) and
  `aria-label` (Minimise / Restore), and stops its `pointerdown` so a drag never
  starts from it. Collapse state is **ephemeral**: it is not persisted, and
  `open()` always reveals the window **expanded** (predictable re-open), even
  for an instance kept alive across closes. `isCollapsed` reflects the current
  state.
- **REQ-a-collapsed-body-stays-hidden** — **Collapsing hides the body whatever
  the consumer styles it with.** Consumers lay their content out by adding a
  class to `body` (`live-fx`, `record-window` and `transport-controls` all do),
  and a class that sets `display` would otherwise compete with the collapse.
  So the window hides the body itself — an inline `display: none`, set and
  cleared with the `collapsed` class — rather than by a stylesheet rule a
  consumer's rule can outrank. This was a stylesheet rule that won on
  specificity until stylesheets got cascade layers
  ([css-cascade-layers](css-cascade-layers.md)), when the consumer's later layer
  beat it and the LIVE FX window stopped minimising.
- **REQ-window-stays-inside-the-viewport** — Stays inside the viewport across
  viewport changes: because a window is positioned with fixed `left`/`top` (px)
  and an instance is kept alive across closes, a position computed for one
  viewport must not leave the window (and its drag-handle title bar) unreachable
  in a smaller/rotated one. `open()` re-clamps the current position to the live
  viewport (using the same max-`left`/`top` math as the drag,
  REQ-dragged-by-its-title-bar). While open, a `resize` **and**
  `orientationchange` listener re-clamps on every viewport change (added on
  `open()`, removed on `close()`, mirroring `Dropdown`'s reposition listeners).
  Restoring from minimised also re-clamps (the body re-grows `offsetHeight`,
  which could otherwise overflow the bottom edge), and so does `refreshSize()`, which a
  consumer calls when its content has grown. All clamping shares one
  helper with the drag so the bounds are identical.
- **REQ-a-window-may-veto-its-close** (a window may veto its own close, v4) —
  Optional `opts.confirmClose?: () => Promise<boolean>`; when present, `close()`
  awaits it and **aborts the close entirely** on `false` — the window stays
  open, `onClose` does not fire, and `isOpen` never flips. Until v4 a close
  could not be questioned: the ✕ handler called `close()` unconditionally and
  `onClose` fired *after* the fact, purely as cleanup. A window holding unsaved
  work ([record-window](record-window.md), the only user) needs to ask first.
  Three rules keep it honest:
    - **One guard, every door.** The check lives inside `close()`, so the ✕, the
      launcher's toggle and any keyboard shortcut inherit it — nothing can route
      around it by calling `close()` directly.
    - **Re-entrancy is latched.** A second ✕ click while the confirm is up must
      not stack a second dialog; the pending check is tracked and the extra call
      is a no-op. Idempotence (REQ-floating-window-reopens) is preserved: a vetoed close leaves the
      window exactly as it was.
    - **Layering already works.** The confirm is a [`Modal`](dialog.md) at
      z-index 1000 against the window's 950, so it renders above the window it is
      asking about — no special casing needed.
  Without `confirmClose` the path is byte-for-byte v3: synchronous, no await, no
  behaviour change for the three existing windows.
- **REQ-a-window-may-be-resizable** (v7) — Optional `opts.resizable` gives the
  window a [resize handle](resize-handle.md) with testid `${testId}-resize`. Its
  CSS custom property is written on the window **root**, so the consumer's
  content reads it by inheritance. A window without the option has no grip and
  sizes as before.
  - **Two grips.** `right` is a strip down the right edge **below the title
    bar** (the bar stays the drag area). It sizes a width. `down-right` is a
    corner at the bottom right, drawn as `UI_ICONS.resizeCorner`, never a typed
    glyph ([iconography](iconography.md)). It sizes a square.
  - **The viewport caps the size where the window stands.** The consumer's
    `bounds()` are wrapped. `max` is lowered to what still fits right of `left`
    (and, for `down-right`, below `top`), counting the window's chrome around the
    sized content. So a drag never pushes the window off screen and the window
    never moves under the pointer. A window parked against the right edge is
    moved left before it can grow, as an OS window is.
  - **Re-checked when the room changes**: on `open()`, on the viewport
    `resize` / `orientationchange` the window already re-clamps on, on restore
    from minimised, and on `refreshSize()`, which the consumer calls when its
    content's size changes. A clamped size is not committed
    ([resize-handle](resize-handle.md) REQ-a-handle-may-have-live-bounds), so
    the stored preference comes back when there is room again. The position is
    re-clamped after each check.
  - **Hidden while minimised**: there is no body to size.
  - **The consumer owns limits, storage and reset**. The window only places the
    grip and applies the viewport cap.

  | Gesture | Target | Outcome |
  | --- | --- | --- |
  | drag → / ← | `right` grip | width, live, clamped |
  | drag ↘ / ↖ | `down-right` grip | the square's side, the larger delta wins |
  | double-tap · `Home` | either grip | the consumer's reset |
  | arrows (focused) | either grip | ± the consumer's step |

  The rest of the component's table is [resize-handle](resize-handle.md). The grip
  is narrower than ADR-014's 44 px: 12 px straddling the edge and 16 px in the corner.
  Each sits at the window's outer edge with nothing else hittable beside it, so a
  loose touch lands on the grip or on inert window chrome, never on another
  control. That is the scope grip's deviation, for the same reason.
- **REQ-one-controller-many-doors** (v8) — **A window that more than one
  button opens is owned by a `WindowController`, never by a button.**
  `createWindowController(build)` builds the window on the first `toggle()` and
  keeps it alive across closes (REQ-floating-window-reopens). Every door calls the
  same `toggle()` and lights itself from `onChange`, so two doors can never open
  two copies, and a door added later (a [shortcut](shortcut-dock.md)) gets the
  open state without the others knowing it exists.
  - `build(closed)` returns the window, `null` (the build failed and was
    reported), or a promise of either, for a window whose content is a lazy
    `import()`. It wires `closed` into the window's `onClose`, so every close —
    the ✕, a door, a vetoed-then-confirmed close — reports `false` exactly once.
  - A synchronous build opens on the same tick as the press. A second `toggle()`
    while an async build is pending waits for that build rather than starting a
    second one; it then toggles the window the first call opened.
  - The five shared windows — TRANSPORT, LIVE FX, XY Pad, MOD, PLAYLIST — are built once
    per app, in `src/ui/shell/windows.ts`, and handed to every region that has a
    door onto one.

- **REQ-every-door-is-listed-here** — Every door onto a window, by testid. This is
  the one list: a window's own spec links here rather than repeating it.

  | Window | Doors |
  | --- | --- |
  | TRANSPORT | `transport-open` (Song panel) · `win:transport` (dock) |
  | LIVE FX | `livefx-open` (Song panel) · `win:livefx` (dock) |
  | XY Pad | `perf-xypad` (Song panel) · `livefx-xypad` (LIVE FX window) · `motion-xypad` (Motion panel) · `win:xypad` (dock) |
  | MOD | `perf-mod` (Song panel) · `win:mod` (dock) |
  | PLAYLIST | `playlist-open` (Song panel) · `list:<id>` (dock; [playlist](playlist.md)) |
  | RECORD | `song-record` (Song panel) · Shift+R · `act:record` (dock) |

  RECORD has no `WindowController`. Its one door owner is the Song panel's
  launcher, and the others reach it through `UiBridge.toggleRecordWindow`
  ([record-window](record-window.md)). The [shortcut dock](shortcut-dock.md) is on
  screen on every tab, so it is the door that needs no visit to the Song tab. On a
  phone the dock is hidden ([shortcut-dock](shortcut-dock.md)
  REQ-the-dock-hides-on-a-phone), so there the Song panel's launchers are the way
  in, and Shift+R for RECORD on a hardware keyboard. A
  [widget](widget-area.md) is not a door: it shows a window's content in the scope
  row and leaves the window shut.

- **REQ-the-shell-loads-with-the-first-window** (v10) — **`FloatingWindow` is a
  lazy chunk** ([runtime-performance](runtime-performance.md)
  REQ-boot-cost-matches-the-request): no window is open at boot, so the shell and
  its stylesheet load with the first window a door opens. Boot code reaches it only
  through `loadFloatingWindow()` (memoized; a failure is forgotten so the next press
  retries) inside an async `build`, behind `loadSurface`, whose Retry re-presses the
  door. Boot-time modules import the class as a type only; a window body that is
  itself lazy (RECORD, the wave editor) may import it directly. The first open
  waits for the fetch, so the shell is warmed on idle
  ([pwa-install](pwa-install.md) REQ-deferred-chunks-are-warmed-on-idle).

## Technical design

### Contract / public interface

```yaml
FloatingWindow:   # src/ui/components/floating-window.ts (a class, like Modal)
  new (opts: FloatingWindowOptions)
  readonly body: HTMLElement          # caller appends content here
  open(): void                        # idempotent; mounts + reveals; always EXPANDED
  close(): void                       # idempotent; hides, fires onClose once, removes after fade
                                      # with confirmClose: awaits it; false aborts (REQ-a-window-may-veto-its-close)
  get isOpen(): boolean
  get isCollapsed(): boolean          # true while minimised (body hidden)
  # static class getters (parity with Modal, for consistent markup/testing):
  static rootClass / titleBarClass / titleClass / closeBtnClass / bodyClass / minBtnClass: string

FloatingWindowOptions:
  title: string
  testId?: string                     # data-testid on the root (default none)
  initial?: { left: number; top: number }   # start position (px); defaults centred-ish near the top
  windowClass?: string                # extra class on the root (width/layout variant)
  leading?: HTMLElement               # caller control, appended AFTER the built-in
                                      # minimise button (so: second child) — REQ-title-bar-has-a-leading-slot/REQ-every-window-can-minimise
                                      # (pointerdown stopped)
  onClose?: () => void                # caller cleanup, once per close
  confirmClose?: () => Promise<boolean>   # REQ-a-window-may-veto-its-close; false vetoes the close (guards EVERY door)
  resizable?: FloatingWindowResize    # REQ-a-window-may-be-resizable

FloatingWindowResize:
  direction: 'right' | 'down-right'
  cssVar: string                      # written on the root; the consumer's CSS reads it
  bounds(): { min, max }              # the consumer's limits, before the viewport cap
  measure(): number                   # the consumer's current size in cssVar's terms
  initial: number | null              # the stored preference; null = automatic
  step: number                        # px per arrow key
  onCommit(px: number): void          # store it
  onReset(): void                     # forget it
  label: string                       # aria-label
  title: string                       # names the gesture

FloatingWindow.refreshSize(): void    # re-check the bounds after the content's size changed

WindowController:   # src/ui/components/window-controller.ts (REQ-one-controller-many-doors)
  toggle(): Promise<void>             # builds on first call; opens or closes; resolves once settled
  isOpen(): boolean
  onChange(cb: (open: boolean) => void): () => void   # returns unsubscribe
createWindowController(
  build: (closed: () => void) => FloatingWindow | null | Promise<FloatingWindow | null>,
): WindowController
windowDoor(win: WindowController, button: HTMLButtonElement): HTMLButtonElement
  # wires a button as a door: onPress -> toggle(), `.on` mirrors onChange

AppWindows:         # src/ui/shell/windows.ts — one controller per shared window, per app
  transport / liveFx / xyPad / mod: WindowController
  playlist: PlaylistDoors   # its WindowController plus show(id) (playlist.md)
```

### Layer touchpoints & ordering

```yaml
DOM: root (.root, position:fixed, z-index 950) > [ .titleBar (.minBtn + [leading?] + .title + .closeBtn), .body ]
drag: pointerdown on .titleBar -> record start pointer + window pos; window-level
      pointermove updates clamped left/top; pointerup/pointercancel ends. setPointerCapture
      on the title bar retargets moves to it (optional-chained for jsdom).
      The clamp (against the window's width/height in local px, viewportWidth()/
      viewportHeight() from ui-scale.ts, minus the window size) is a
      single shared helper, also invoked on open(), on resize/orientationchange
      while open, and on restore-from-minimised (REQ-window-stays-inside-the-viewport).
minimise button: far-left child; click stops propagation (no drag) and toggles the
      global `collapsed` class on the root + the glyph/aria; open() clears it.
close button: click stops propagation so it never starts a drag; calls close().
leading slot: opts.leading is inserted after .minBtn, before .title; its pointerdown
      is stopped so a drag never starts from it. .titleBar is justify-content:flex-start
      with .closeBtn margin-left:auto so the minimise/leading/title cluster stays left,
      close stays right.
collapsed: the body gets an inline display:none (REQ-a-collapsed-body-stays-hidden) and
      root.collapsed rounds the title bar fully (it becomes a standalone pill); state
      driven by the minimise button.
no backdrop: the root is appended straight to document.body — there is no overlay.
```

### Why this is not just `Modal`

| Concern            | `Modal`                              | `FloatingWindow`                       |
| ------------------ | ------------------------------------ | -------------------------------------- |
| Backdrop           | dims + captures clicks (modal)       | none — synth stays live (non-modal)    |
| Escape             | closes (beats panic handler)         | **ignored** (panic keeps Escape)       |
| Lifecycle          | single-use (`opened`/`closed` latch) | re-openable toggle (`isOpen`)          |
| Position           | centred by CSS                       | draggable, free `left`/`top`           |

### Z-index layering

```yaml
panels:            ~100
tour help badges:  900
FloatingWindow:    950     # above panels, below menus/modals so a Dropdown inside it still shows
Dropdown menu / Modal backdrop: 1000
tour overlay:      1100
```

## Scenarios (BDD)

```gherkin
Scenario: a consumer's layout class cannot keep a minimised body visible (regression)
  Given a FloatingWindow whose body carries a consumer class that sets display: flex
  When the minimise button is pressed
  Then the body is not displayed, and restoring displays it again
# pinned by: tests/ui/floating-window.test.ts, e2e/live-fx.spec.ts

Scenario: Open then close is a clean toggle
  Given a FloatingWindow with an onClose callback
  When it is opened, then closed
  Then the node mounts, reveals, hides, and onClose fires exactly once
# pinned by: tests/ui/floating-window.test.ts

Scenario: No backdrop is ever created (non-modal)
  Given an open FloatingWindow
  Then no element with a backdrop class exists in the document
# pinned by: tests/ui/floating-window.test.ts

Scenario: Dragging the title bar moves the window
  Given an open FloatingWindow at a known position
  When the user pointer-drags the title bar by (dx, dy)
  Then style.left/top shift by (dx, dy) (clamped to the viewport)
# pinned by: tests/ui/floating-window.test.ts, e2e/xy-pad.spec.ts

Scenario: A second finger does not move a dragged window (REQ-dragged-by-its-title-bar, regression #270)
  Given one finger dragging the title bar
  When a second finger moves elsewhere on the page and lifts
  Then the window stays under the first finger, which can go on dragging
# pinned by: tests/ui/floating-window.test.ts

Scenario: Escape does not close it (non-modal)
  Given an open FloatingWindow
  When Escape is pressed
  Then it stays open
# pinned by: tests/ui/floating-window.test.ts

Scenario: close() is idempotent
  Given an open FloatingWindow with onClose
  When close() is called twice
  Then onClose fires exactly once
# pinned by: tests/ui/floating-window.test.ts

Scenario: A confirmClose that resolves false vetoes the close (v4, REQ-a-window-may-veto-its-close)
  Given an open FloatingWindow whose confirmClose resolves false
  When the user clicks the ✕
  Then the window is still open, onClose never fired, and isOpen is true
  When confirmClose then resolves true
  Then the very next ✕ click closes it normally
# pinned by: tests/ui/floating-window.test.ts

Scenario: A second close while the confirm is pending stacks nothing (v4, edge)
  Given an open FloatingWindow with a confirmClose that has not settled
  When close() is called twice more
  Then confirmClose was invoked exactly once
# pinned by: tests/ui/floating-window.test.ts

Scenario: A leading control renders in the title bar and never starts a drag
  Given a FloatingWindow created with a leading button
  Then the button is the second child of the title bar (after the minimise button)
  When the user pointer-drags starting on the leading button
  Then the window does not move (the drag never starts)
# pinned by: tests/ui/floating-window.test.ts

Scenario: The minimise button collapses and restores the window
  Given an open FloatingWindow with content in its body
  Then the minimise button is the first child of the title bar and shows the minus icon
  When the user clicks the minimise button
  Then the body is hidden (root gets the collapsed class), it shows the plus icon, and isCollapsed is true
  When the user clicks it again
  Then the body is shown, it shows the minus icon, and isCollapsed is false
# pinned by: tests/ui/floating-window.test.ts

Scenario: The minimise button draws its icon, never a typed glyph (REQ-every-window-can-minimise, regression)
  Given an open FloatingWindow, expanded and then minimised
  Then the minimise button holds one svg.ui-icon and no text, in both states
# pinned by: tests/ui/floating-window.test.ts

Scenario: Re-opening a minimised window reveals it expanded
  Given a FloatingWindow that was minimised then closed
  When it is opened again
  Then it is expanded (isCollapsed is false, body visible)
# pinned by: tests/ui/floating-window.test.ts

Scenario: Dragging never starts from the minimise button
  Given an open FloatingWindow at a known position
  When the user pointer-drags starting on the minimise button
  Then the window does not move
# pinned by: tests/ui/floating-window.test.ts

Scenario: Opening re-clamps a stale off-screen position into the viewport
  Given a FloatingWindow whose stored position is outside the current viewport
  When it is opened
  Then its left/top are clamped back inside the viewport (title bar reachable)
# pinned by: tests/ui/floating-window.test.ts

Scenario: A resize / orientation change pulls an off-screen window back into view
  Given an open FloatingWindow near the bottom/right of the viewport
  When the viewport shrinks (a resize or orientationchange fires)
  Then its left/top are re-clamped inside the new viewport
# pinned by: tests/ui/floating-window.test.ts

Scenario: A resizable window carries a grip; a plain one does not (REQ-a-window-may-be-resizable)
  Given one FloatingWindow with resizable { direction: 'right' } and testId "w", and one without
  Then the first holds a separator with testid "w-resize" and the second holds none
  When the first is minimised
  Then its grip is hidden, and restoring shows it
# pinned by: tests/ui/floating-window.test.ts

Scenario: Two doors share one window (REQ-one-controller-many-doors)
  Given a WindowController and two buttons wired as its doors
  When the first is pressed
  Then exactly one window is open and both buttons carry `.on`
  When the window's ✕ is clicked
  Then neither button carries `.on`
# pinned by: tests/ui/window-controller.test.ts

Scenario: A toggle during a pending lazy build builds once (REQ-one-controller-many-doors, edge)
  Given a WindowController whose build resolves after a delay
  When toggle() is called twice before it resolves
  Then build ran once, and the window ends closed (opened by the first, closed by the second)
# pinned by: tests/ui/window-controller.test.ts

Scenario: The viewport caps the size where the window stands (REQ-a-window-may-be-resizable)
  Given a resizable window at left 600 in a 1000 px viewport, its content 300 px wide inside 24 px of chrome
  And the consumer's bounds allow up to 900 px
  When refreshSize() runs
  Then the grip's maximum is 376 px (1000 − 600 − 24)
# pinned by: tests/ui/floating-window.test.ts
```

## Tests & verification

- Unit: `tests/ui/floating-window.test.ts`, `tests/ui/window-controller.test.ts` — `npm test`
- E2E (via the XY Pad and TRANSPORT): `e2e/xy-pad.spec.ts`, `e2e/transport-window.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`
