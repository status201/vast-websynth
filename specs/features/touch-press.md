# Touch press (a tap lands while other fingers hold)

```yaml
id: touch-press
status: implemented
version: 1
owner: core
related:
  - runtime-performance   # REQ-a-drag-follows-only-its-own-pointer: the drag-side twin of this rule
  - input-control         # the on-screen keyboard, the usual held finger
  - live-fx-window        # the momentaries, per finger
source:
  - src/ui/press.ts                         # onPress()
  - src/ui/components/switch.ts             # every mute, solo, on and mode switch
  - src/ui/components/segmented-group.ts   # every segmented row, Segmented's included
  - src/ui/components/button.ts             # createButton, the header Play included
  - src/ui/components/transport-controls.ts
  - src/ui/components/studio-transport.ts
  - src/ui/components/bank-bar.ts
  - src/ui/components/window-controller.ts  # every window launcher's door (windowDoor)
  - src/ui/components/dock.ts               # the shortcut tiles and the dock's header
  - src/ui/components/tile-board.ts         # a tile's remove badge
  - src/ui/components/dock-picker.ts        # the Add dialog's rows, Reset and Done
  - src/ui/components/widget-area.ts        # the widgets' + / edit and the Play widget
  - src/ui/components/playhead-ruler.ts     # the ruler's steps and its bar arrows
  - src/ui/components/tempo-lock.ts         # the note on a rate or time knob
  - src/ui/components/clear-menu.ts
  - src/ui/components/fx-slot-picker.ts     # the caret, the title and the menu
  - src/ui/shell/scope-panel.ts             # the Widgets toggle, Wave / Spectrum, Mono / Stereo, Zones
  - src/ui/panels/step-panel-scaffold.ts    # a machine's Grid button (LEN / RATE)
  - src/ui/panels/motion-axes.ts            # the X/Y assignment's inherit button
  - src/ui/panels/song-panel.ts             # Load, the path a song shortcut shares
  - src/ui/components/chain-toggle.ts
  - src/ui/components/chain-lane.ts
  - src/ui/components/tabs.ts
  - src/ui/components/panel-tabs.ts
  - src/ui/components/lane-fold.ts
  - src/ui/components/collapse-toggle.ts
  - src/ui/components/dropdown.ts
  - src/ui/components/step-settings.ts
  - src/ui/panels/seq-panel.ts              # the note − / +
  - src/ui/panels/drum-panel.ts             # tap a track label to audition
  - src/ui/panels/sampler-slot-controls.ts  # tap a slot name to audition
```

One rule for every control a player taps with one hand while the other holds a
chord: the tap acts on its own finger's release, not on the browser's `click`.

## Background / Why

Holding a chord on the on-screen keyboard and tapping a MUTE with the other hand
did nothing (issue #136). Browsers turn a touch tap into a `click` only when it is
the **only** touch: Chromium's gesture detector (Android, Windows touch) drops the
pending tap once a second pointer is down, and iOS clicks only single-touch taps.
Knobs, wheels, pads and the step grids already worked, because they listen to
`pointerdown`/`pointerup` keyed on their own `pointerId`
([runtime-performance](runtime-performance.md) REQ-a-drag-follows-only-its-own-pointer);
every control that failed listened for `click`. ADR-014 law 6 (every control is
touch-first) is why it is a rule, not a per-control patch.

## Requirements

- **REQ-a-tap-lands-while-other-fingers-hold** — **A touch tap on a tappable
  control acts on that finger's own `pointerup`**, whatever other pointers are
  down. `onPress(el, handler)` records the `pointerId` and start point of each
  touch or pen `pointerdown` on the control and fires the handler when *that*
  pointer is released inside the control. Each finger is tracked alone, so a
  chord held on the keyboard, a knob held by a third finger, or a second tap on
  another control changes nothing. Every control in `source:` goes through it,
  and so does anything built from `Switch`, `Segmented`, `SegmentedGroup` or `createButton`,
  wherever it sits — except a mute switch, which acts on press so a drop-out can
  land on the beat ([mute-hold](mute-hold.md) REQ-a-mute-acts-on-press). A `click` listener wired directly on a dialog or file-chore
  button (sampler Load / Del / Edit / Fit / Rec, the preset manager, the XY pad's
  gear, a modal's own buttons) stays `click`: nobody holds a chord while picking a
  file. Those files are a closed list in `tests/ui/press.test.ts`, each with its
  reason, so a raw `click` listener in any other UI file fails the suite.

- **REQ-a-press-fires-exactly-once** — **One tap is one press.** A mouse, the
  keyboard (Enter / Space) and assistive technology still arrive as `click`, so
  desktop behaviour and focus handling are unchanged. After a touch or pen press
  has fired, the click the browser may still send for a lone tap is handled like
  this:
  - **It is swallowed at the control, not cancelled.** A pointer's `click`
    (`detail` above 0, not a mouse) within `PRESS_CLICK_GUARD_MS` (600 ms) of the
    press does not run the handler again, but it still bubbles. A click with no
    pointer gesture behind it, the keyboard's Enter / Space or a script's
    `el.click()` (`detail` 0), is never swallowed: a tap under a chord gets no
    click of its own, and the guard must not eat the next real press instead. An open menu's outside-click dismissal
    ([dropdown](dropdown.md) REQ-the-menu-closes-on-outside-click) therefore sees
    a tap exactly as it did before. If the handler stopped its pointer event's
    propagation (a dropdown toggle does), the swallowed click is stopped too, so
    an ancestor's click listener never hears a press the control kept to itself.
  - **A ghost click is cancelled.** If, after the handler ran, the element under
    the finger is no longer the control (a closed menu, a switched tab, a rebuilt
    chip), the browser would deliver its click to whatever is there now. The press
    then calls `preventDefault()` on its `touchend`, which cancels that click, and
    the guard is cleared since no click will come. A dialog that loads first mounts
    too late for that check, and a pen has no `touchend`. So until the next pointer
    goes down, the gesture's click is also stopped if it lands outside the control.

  A tap made while other fingers are down gets no click from the browser at all.
  An open menu therefore stays open across such a tap, which is a small price,
  and nothing in the app relies on it. The handler receives the event, so
  `e.shiftKey` still selects a control's coarse step.

- **REQ-a-disabled-control-never-presses** — **A disabled control does nothing
  on touch, as on click.** A browser stops only the `click` of a disabled
  `<button>`: its pointer events still arrive. So a press that listens to them
  checks first, and a control that is `disabled` or `aria-disabled="true"` (a
  bank's − while the Song chain uses that bank, a dimmed `Segmented`, a
  dropdown's unreachable option) is inert to a touch too. `isInert()` is the one
  test, shared with the mute's press-time gesture.

- **REQ-a-drag-or-scroll-is-not-a-press** — **Only a tap presses.** A touch does
  not fire if it moves `PRESS_SLOP_PX` (6 px) or more from where it went down, if
  the browser cancels it (`pointercancel`, e.g. the page took it as a scroll), or
  if it is released outside the control. So a page scroll that happens to start
  on a button never presses it. The slop is the one `grid-gestures.ts` and
  `chip-reorder.ts` use, so a chip's press and its drag never both fire.

## Technical design

```ts
// src/ui/press.ts
export const PRESS_SLOP_PX = 6;
export const PRESS_CLICK_GUARD_MS = 600;
export function isInert(el: Element): boolean;         // disabled or aria-disabled
export function onPress(
  el: HTMLElement,
  handler: (e: MouseEvent) => void,   // a PointerEvent on touch, a MouseEvent on click
): () => void;                         // disposer
```

The per-control state is a `Map<pointerId, {x, y}>` of the touches down on it,
plus the last touch-fired press: its time, whether it stopped propagation, and
whether its click must be cancelled. The listeners are the control's own
(`pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `touchend` with
`passive: false`, `click`). Only the ghost click's net is on `window`, from a press
until its click or the next `pointerdown`. "Under the finger"
is `document.elementFromPoint(clientX, clientY)`, which reads the same client
coordinates the event carries, so the UI scale's zoom needs no conversion.

## Scenarios (BDD)

```gherkin
Scenario: A MUTE toggles from a tap while a chord is held (REQ-a-tap-lands-while-other-fingers-hold, regression #136)
  Given a finger holding a key on the on-screen keyboard
  When a second finger taps the seq track's MUTE and lifts, the key still held
  Then the mute toggles once and the held note keeps sounding
# pinned by: e2e/multi-touch.spec.ts, tests/ui/press.test.ts

Scenario: The ruler, the scope buttons, the tempo lock and Clear answer under a held key (REQ-a-tap-lands-while-other-fingers-hold, regression #266)
  Given a finger holding a key on the on-screen keyboard
  When a second finger taps each of them in turn
  Then the playhead moves, the scope changes view, the knob locks and the menu opens
# pinned by: e2e/multi-touch.spec.ts

Scenario: A lone touch tap presses once, not twice, and still closes an open menu (REQ-a-press-fires-exactly-once)
  Given no other finger down
  When a finger taps a switch and the browser follows with its click
  Then the switch toggles exactly once
# pinned by: e2e/multi-touch.spec.ts, tests/ui/press.test.ts

Scenario: A press that replaces the control cancels its ghost click (REQ-a-press-fires-exactly-once, edge)
  Given a tap whose press removes the control from under the finger
  Then its touchend is cancelled, so no click lands on what took its place
  And a press that leaves the control in place lets the click bubble, swallowed
# pinned by: tests/ui/press.test.ts

Scenario: A dialog that mounts late gets no ghost click (REQ-a-press-fires-exactly-once, regression)
  Given a tap on a button whose dialog loads before it opens
  When the dialog covers the button before the browser sends the tap's click
  Then that click presses nothing in the dialog
  And the next tap works as usual
# pinned by: tests/ui/press.test.ts

Scenario: A disabled control is inert to a touch (REQ-a-disabled-control-never-presses, regression)
  Given a disabled button, and a Segmented dimmed with aria-disabled
  When a finger taps it
  Then nothing happens, as with a click
# pinned by: tests/ui/press.test.ts

Scenario: The guard never eats a keyboard or scripted click (REQ-a-press-fires-exactly-once, regression)
  Given a touch press made while a chord is held, so no click of its own follows
  When Enter, Space or a script's el.click() reaches the control within 600 ms
  Then it presses
  And a pen press leaves no touchend cancel armed for the next touch
# pinned by: tests/ui/press.test.ts

Scenario: Mouse and keyboard still press through click (REQ-a-press-fires-exactly-once)
  When a control is clicked with a mouse, or activated with Enter / Space
  Then the handler runs once
# pinned by: tests/ui/press.test.ts

Scenario: A drag, a cancel or a release outside does not press (REQ-a-drag-or-scroll-is-not-a-press)
  Given a finger down on a control
  When it moves 6 px or more, or the browser cancels it, or it lifts outside the control
  Then the handler does not run
# pinned by: tests/ui/press.test.ts

Scenario: The live controls go through onPress (REQ-a-tap-lands-while-other-fingers-hold)
  Given the files in this spec's source list
  Then none of them wires a raw click listener
  And no UI file outside the test's list of exceptions does either
# pinned by: tests/ui/press.test.ts
```

## Tests & verification

- `tests/ui/press.test.ts`; `e2e/multi-touch.spec.ts` drives two real touch
  points through Chromium's gesture pipeline over CDP, which is the only place the
  dropped click shows.
- By hand, on a tablet and a touch laptop: hold a three-note chord and tap each
  control in `source:` — each acts once and the chord keeps sounding; a page
  scroll that starts on a button does not press it.
