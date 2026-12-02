# Wheel steps (a scroll gesture moves a stepped value by notches, not by events)

```yaml
id: wheel-steps
status: implemented
version: 2
owner: core
related:
  - arrangement          # wheel over a chain chip: ±1 semitone (the gesture inventory's row)
  - step-grid-editing    # wheel over a seq step: ±1 semitone
  - sequencer            # the note display's scroll-to-change
source:
  - src/ui/wheel-steps.ts
  - src/ui/components/chain-lane.ts   # the chain chip's transpose
  - src/ui/panels/seq-panel.ts    # the step button and the note display
  - src/ui/styles/step-button.module.css  # the armed ring, on a step
  - src/ui/styles/song-panel.module.css   # the armed ring, on a chain chip
  - src/ui/styles/seq.module.css          # the armed ring, on the note display
```

One rule for turning a `wheel` gesture into whole steps of a stepped value — a
semitone, today — shared by every control that has one, so a mouse and a touchpad
move it by the same amount for the same intent.

## Background / Why

Three controls moved their value by one semitone **per `wheel` event**: the Song
tab's chain chip (transpose), and on the Sequencer tab the step buttons and the
note display (pitch). That is right for a mouse, which sends one event per notch.
A touchpad does not: it sends a stream of small-delta events — dozens for one
gentle swipe — so the same "one more" gesture moved a note or a bar's transpose
by ten to thirty semitones, straight to the clamp. The XY pad already scales its
wheel by the delta and was never affected; the stepped controls could not simply
copy it, because they move in whole steps.

The same controls also took every wheel event that reached them. Scrolling the
page slid the step grid under a resting pointer, the grid caught the wheel, and
the step under it changed pitch while the user was looking elsewhere, leaving the
song out of tune (issue #138). An edit mode or a modifier key would have fixed it
at the price of the gesture; "aim, then wheel" keeps the gesture and refuses only
the scroll that was never meant for it.

## Requirements

- **REQ-a-wheel-gesture-steps-by-distance** — **A stepped value moves one step
  per notch of scrolling, not per event.** `createWheelStepper()` turns each
  `wheel` event into `+1`, `-1` or `0`:
  - The **first event of a gesture** — after `WHEEL_IDLE_MS` (200 ms) of quiet,
    or when the direction flips — steps **at once**. So a single mouse notch
    still moves exactly one semitone, however small a delta the platform
    reports for it (macOS reports a few pixels; Windows about a hundred).
  - After that the distance **accumulates** and steps every `WHEEL_NOTCH_PX`
    (40 px) — **at most one step per event**, so a mouse wheel spun quickly still
    moves one semitone per notch and a touchpad swipe moves in proportion to how
    far it travels.
  - `deltaMode` is normalised first: lines count 16 px each, pages 400 px.
  - Scrolling up (negative `deltaY`) is `+1`, matching what the three controls
    did before.
  Each caller still owns what a step *does*. One stepper per control, so two
  controls never share an accumulator (a chain lane shares one across chips it
  rebuilds, which are the same control).

- **REQ-a-wheel-control-takes-only-an-aimed-gesture** — **A stepped wheel control
  edits only when it was aimed at; a page scroll passes over it untouched.**
  The step grid is large: a page scroll slides it under a resting pointer, and
  that scroll must stay a scroll. `attachWheelSteps()` owns the decision, and
  the `preventDefault` with it:
  - **Aim.** A control is *armed* by a real pointer move onto it — a `pointermove`
    whose `clientX`/`clientY` differ from the last one recorded anywhere in the
    window. A control that slides under a pointer at rest is not aimed at, even
    when the browser sends a synthetic hover update after the scroll (it has the
    same coordinates).
  - **A page scroll disarms.** A `wheel` event no control consumed (the page
    scrolling, touchpad momentum included) and `pointerleave` drop the arm. A
    move re-arms only after `WHEEL_IDLE_MS` of wheel quiet, so moving the mouse
    during a running scroll cannot catch it mid-gesture. `scroll` events are not
    used: a programmatic scroll fires them too and would cut an edit off, and a
    keyboard or scrollbar scroll only moves a control under a pointer at rest,
    which the aim rule already refuses.
  - **Unarmed, the wheel passes through.** No `preventDefault`, so the page
    scrolls as if the control were not there. Armed, the control consumes the
    event and steps.
  - **A rebuilt control keeps the arm.** A control that replaces its own element
    as it steps — a chain chip, relabelled by its nudge — hands the arm to the
    replacement (`handOverWheelArm`), since the pointer has not moved. Otherwise
    the next notch, however long after, would find an unarmed chip and scroll
    the page.
  - **The ring tells the truth.** The armed control carries the global
    `wheel-armed` class, drawn as a faint accent outline that moves no layout:
    the wheel edits exactly when the ring shows.

## Technical design

```ts
// src/ui/wheel-steps.ts
export const WHEEL_NOTCH_PX = 40;
export const WHEEL_IDLE_MS = 200;
export const WHEEL_ARMED_CLASS = 'wheel-armed';
export function createWheelStepper(now?: () => number): (e: WheelEvent) => -1 | 0 | 1;
export function attachWheelSteps(
  el: HTMLElement,
  onStep: (dir: 1 | -1, e: WheelEvent) => void,
  opts?: { stepper?: (e: WheelEvent) => -1 | 0 | 1; now?: () => number },
): () => void; // disposer
export function handOverWheelArm(from: HTMLElement, to: HTMLElement): void;
```

The intent state (the armed element, the last pointer position, the last
unconsumed wheel) is module-level, because "was the page
scrolling" is one fact for the whole window. Two passive window listeners —
capture `pointermove`, bubble `wheel` (reads `defaultPrevented`) — are installed
on the first attach; each is a few comparisons per event.

## Scenarios (BDD)

```gherkin
Scenario: A mouse notch moves one semitone (REQ-a-wheel-gesture-steps-by-distance)
  Given a stepper that has been idle
  When one wheel event arrives, of any size — 4 px or 100 px, up
  Then it steps +1
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A touchpad swipe moves in proportion, not per event (REQ-a-wheel-gesture-steps-by-distance, regression)
  Given a stepper that has been idle
  When 30 events of 4 px each arrive 10 ms apart, all down
  Then it steps -1 on the first and once per further 40 px — 3 in all, not 30
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A fast mouse spin never skips notches (REQ-a-wheel-gesture-steps-by-distance, edge)
  Given events of 100 px each, 20 ms apart
  Then each one steps exactly once
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A pause or a reversal starts a new gesture (REQ-a-wheel-gesture-steps-by-distance, edge)
  Given a stepper mid-gesture with distance accumulated
  When the next event comes after 200 ms of quiet, or in the other direction
  Then it steps at once in its own direction, the old distance forgotten
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: Every stepped wheel control uses it (REQ-a-wheel-gesture-steps-by-distance, REQ-a-wheel-control-takes-only-an-aimed-gesture)
  Given the chain chip, the seq step button and the seq note display
  Then each drives its semitone through attachWheelSteps, not a raw wheel listener
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A page scroll passes over the step grid without editing (REQ-a-wheel-control-takes-only-an-aimed-gesture, regression #138)
  Given the pointer at rest above the seq grid
  When the page is wheel-scrolled until a step lies under the pointer, and on
  Then no step changes pitch and the page keeps scrolling
# pinned by: tests/ui/wheel-steps.test.ts, e2e/seq-wheel-aim.spec.ts

Scenario: Aim, then wheel edits and shows the ring (REQ-a-wheel-control-takes-only-an-aimed-gesture)
  Given no scroll in the last 200 ms
  When the pointer moves onto a step and one wheel notch arrives
  Then the step carries wheel-armed, steps once, and the page does not scroll
# pinned by: tests/ui/wheel-steps.test.ts, e2e/seq-wheel-aim.spec.ts

Scenario: A pointer at rest is not aimed (REQ-a-wheel-control-takes-only-an-aimed-gesture, edge)
  Given a step slid under the pointer by a scroll
  When a pointermove arrives at the same coordinates as the last one
  Then the step is not armed
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A page scroll disarms and holds off re-arming (REQ-a-wheel-control-takes-only-an-aimed-gesture, edge)
  Given an armed step
  When an unconsumed wheel event arrives
  Then the ring goes, and a move within 200 ms of it does not re-arm, one after does
# pinned by: tests/ui/wheel-steps.test.ts

Scenario: A rebuilt chip keeps the arm (REQ-a-wheel-control-takes-only-an-aimed-gesture, edge)
  Given an armed chain chip
  When its nudge rebuilds it and the next notch arrives, the pointer unmoved, a second later
  Then the new chip is armed and steps, and the page does not scroll
# pinned by: tests/ui/wheel-steps.test.ts, e2e/chain-transpose.spec.ts
```

## Tests & verification

- `tests/ui/wheel-steps.test.ts`; `e2e/seq-wheel-aim.spec.ts` drives a real page
  scroll over the grid.
- By hand, on a touchpad and on a mouse: one small swipe or one notch over a
  chain chip or a seq step moves it about a semitone, once aimed at.
- By hand, in Firefox and Chrome: scrolling the Sequencer and Song tabs across
  the grids changes nothing; a touchpad flick whose momentum carries the grid
  under the pointer changes nothing.
