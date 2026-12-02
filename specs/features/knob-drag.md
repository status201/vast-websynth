# Knob drag (the knob's pointer gestures)

```yaml
id: knob-drag
status: implemented
version: 1
owner: core
related:
  - knob-keyboard-access   # the knob's keys — the other half of its inventory
  - param-reset-baseline   # what the double-tap resets to
  - runtime-performance    # REQ-a-drag-follows-only-its-own-pointer
  - touch-press
source:
  - src/ui/components/knob.ts
  - src/ui/styles/knob.module.css      # the fine mark
  - src/ui/onboarding/help-content.ts
  - src/ui/components/about-shortcuts.ts   # the About modal's fine-knob row names the touch gesture
```

A knob is dragged up and down; `Shift` makes the drag fine. Touch has no `Shift`,
so on a touch screen a **second finger resting on the knob** makes it fine.

## Background / Why

Issue #136: on a tablet the knob could only be dragged coarse, 200 px for the
whole travel, while a mouse got four times the precision by holding `Shift`. A
second finger on the same knob was already ignored
([runtime-performance](runtime-performance.md) REQ-a-drag-follows-only-its-own-pointer),
so giving it a job takes nothing away: the gesture that meant nothing now means
"fine". It applies to every `Knob`, mouse or touch, with no setting.

## Requirements

- **REQ-a-knob-drag-is-coarse-or-fine** — **A knob's vertical drag covers the
  whole travel in `KNOB_DRAG_PX` (200 px), or in `KNOB_FINE_DRAG_PX` (600 px) when
  fine.** The drag is fine while `Shift` is held or while a second finger rests on
  the knob (REQ-a-second-finger-makes-the-drag-fine), and coarse otherwise.

- **REQ-a-second-finger-makes-the-drag-fine** — **While a knob is dragged, every
  further pointer that goes down on its dial turns the drag fine until it
  lifts.** The drag still follows only its own finger: the resting finger's moves
  are ignored, and its lifting ends nothing but the fine mode. With two resting
  fingers the drag stays fine until both have lifted. A second finger does not
  count as a double-tap. The knob carries the `fine` state while a finger makes it
  fine, so the player sees the change.

- **REQ-a-change-of-sensitivity-never-jumps** — **Switching between coarse and
  fine moves the value by nothing.** Whenever the sensitivity changes mid-drag (a
  finger lands or lifts, `Shift` goes down or up), the drag re-anchors at the
  current pointer position and the current value, and later movement is measured
  from there. Without it, the value would leap by the difference between the two
  scales applied to the distance already dragged.

## Technical design

```ts
// src/ui/components/knob.ts
export const KNOB_DRAG_PX = 200;
export const KNOB_FINE_DRAG_PX = 600;
```

The drag records the dragging `pointerId`, a `Set` of fine fingers, the last Y of
the dragging pointer, and the sensitivity it was last measured at. A change of
sensitivity resets the anchor (`startY`, `startValue`) before the move is applied.

### Gesture inventory — a knob's dial (ADR-014)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| drag up / down | value, 200 px for the whole travel | every soft synth |
| Shift + drag | fine, 600 px | Ableton Live, Native Instruments |
| a second finger resting on the dial while dragging | fine, as Shift — until it lifts | — (touch has no Shift; the gesture was unused) |
| the second finger moving or lifting | — / back to coarse | — |
| double-tap | reset to the preset/song value | [param-reset-baseline](param-reset-baseline.md) |
| a pointer landing on a knob held by a lost pointer | takes the drag over | [runtime-performance](runtime-performance.md) REQ-a-drag-follows-only-its-own-pointer |
| wheel | — (a knob takes no wheel: the page scrolls) | — |
| keys | [knob-keyboard-access](knob-keyboard-access.md) | WAI-ARIA slider |

## Scenarios (BDD)

```gherkin
Scenario: A second finger makes the drag fine (REQ-a-second-finger-makes-the-drag-fine)
  Given a knob dragged by one finger
  When a second finger goes down on its dial
  Then the next 60 px of movement moves the value as 20 px did before
  And the knob carries the fine state
# pinned by: tests/ui/knob.test.ts

Scenario: Lifting the second finger brings back coarse, without a jump (REQ-a-change-of-sensitivity-never-jumps)
  Given a fine drag held by a second finger
  When the second finger lifts
  Then the value does not move at that instant, and later movement is coarse again
# pinned by: tests/ui/knob.test.ts

Scenario: Shift pressed mid-drag does not jump (REQ-a-change-of-sensitivity-never-jumps, regression)
  Given a drag 50 px from where it started
  When Shift goes down and the pointer moves 1 px
  Then the value moves by one fine pixel, not by a re-scaled 50 px
# pinned by: tests/ui/knob.test.ts

Scenario: The second finger never drives the knob (REQ-a-second-finger-makes-the-drag-fine)
  Given a drag with a second finger resting on the dial
  When the second finger moves
  Then the value does not change
# pinned by: tests/ui/knob.test.ts

Scenario: The fine finger on a real touch screen (REQ-a-second-finger-makes-the-drag-fine)
  Given a knob dragged by one touch point
  When a second touch point goes down on its dial and the first moves 60 px
  Then the value moves a third of what 60 px moves it coarse
# pinned by: e2e/multi-touch.spec.ts
```

## Tests & verification

- `tests/ui/knob.test.ts` ("Knob drag vs a second finger"); `e2e/multi-touch.spec.ts`.
- By hand, on a tablet: drag a cutoff knob, rest a second finger on it, keep
  dragging — the sweep slows to a third and the readout steps finely; lift the
  finger and it speeds up again without the value jumping.
