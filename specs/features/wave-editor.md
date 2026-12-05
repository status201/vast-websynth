# Wave editor

```yaml
id: wave-editor
status: implemented
version: 1
owner: core
related:
  - custom-waves               # what a drawn shape is, and how it sounds
  - floating-window            # the window it lives in
  - knob-keyboard-access       # the keyboard rules the graph and the bars follow
  - lazy-load-failure          # what a failed open says
  - ../decisions/adr-014-dont-make-me-think
source:
  - src/state/wave-formula.ts             # the formula field's parser (pure)
  - src/state/wave-edit.ts                # what the tools do to 32 points (pure)
  - src/ui/components/draw-wave-button.ts # the DRAW button on the OSC panels (boot path)
  - src/ui/components/wave-editor.ts      # the window (lazy)
  - src/ui/styles/wave-editor.module.css
```

Where a drawn oscillator wave is drawn: by hand, by harmonic, or by formula.

## Background / Why

A drawn wave is 32 points ([custom-waves](custom-waves.md)). Freehand drawing makes a
new shape fast but a predictable one slowly, harmonics do the opposite, and a formula is
exact. All three edit the same 32 points, so nothing has to be chosen up front.

## Requirements

- **REQ-the-draw-button-opens-the-editor** — While an oscillator is on DRAW, its wave
  switch is one button showing its shape (`Tap to draw` while there is none). A press
  opens the editor on that oscillator. The editor loads on that press; a failure reports
  through `loadSurface`.
- **REQ-the-editor-floats-beside-the-keys** — It is a `FloatingWindow`: the instrument
  plays under it, and every stroke is heard as it is drawn. On a screen shorter than the
  editor (a phone on its side) its content scrolls under the title bar.
- **REQ-one-editor-two-oscillators** — OSC 1 and OSC 2 tabs, each with its own drawing
  and its own undo. When the shown oscillator is not on DRAW the editor says so and
  offers to play the drawing.
- **REQ-an-empty-drawing-starts-as-its-sine** — An empty drawing is shown as the sine it
  plays, and the first edit starts from that sine.
- **REQ-the-graph-shows-points-and-sound** — The graph draws the 32 points as columns and,
  over them, the cycle they make with the chosen edge: what is heard.
- **REQ-bars-are-the-first-fifteen-harmonics** — Fifteen bars show the drawing's
  harmonics 1-15. Dragging one sets that harmonic and leaves the others and every phase
  alone; the points follow, scaled to fit. Drawing repaints the bars.
- **REQ-tools-edit-the-points** — *Start from* replaces the drawing with any other wave,
  *Smooth* rounds it, *Copy* gives it to the other oscillator, edge included.
- **REQ-a-formula-fills-the-points** — A formula in `x` (0 to 2π over the cycle) fills the
  points, scaled to fit, on Enter or Apply. The text is not saved: the points are the
  sound. The parser is our own (the CSP allows no `eval`), knows numbers, `x`, `pi`, `e`,
  `+ - * / % ^`, parentheses, `3x` and a fixed list of functions, and its input is capped
  at `MAX_FORMULA_CHARS`. Anything else is an error shown beside the field, and the
  drawing stays.
- **REQ-the-field-follows-the-drawing** — The field shows the formula the drawing came
  from, or nothing. Any other edit of the points empties it, so Apply can never put an old
  formula over a newer drawing; Apply is disabled while the field holds nothing new. Each
  oscillator has its own text, Undo and Redo bring it back with its drawing, and *Copy*
  takes it along. Text typed but not applied is dropped by the next edit or tab change.
- **REQ-ready-made-functions** — A dropdown under the field lists ready-made functions
  (`FORMULA_PRESETS`), each with its formula and what makes it worth trying. A pick fills
  the field and applies it, as one undo step. While the drawing comes from a formula, a tip
  under the dropdown says how to layer it on the other oscillator.
- **REQ-one-gesture-is-one-undo** — Undo and Redo step through whole gestures, points and
  edge. Picking another edge is a gesture of its own. A stroke ends when anything else happens to the editor (another tab or tool, its
  window closing), and belongs to the oscillator it began on. A preset or
  song load from outside clears the history: undo never puts an old drawing into a new
  sound.

### Gesture inventory (ADR-014)

| Gesture | On the graph | On the bars | Precedent |
| --- | --- | --- | --- |
| tap / click | sets that point | sets that harmonic | every wavetable editor |
| drag | draws; every column crossed is set | sets each bar crossed | Serum-style drawing, EQ bars |
| double-tap, long-press, right-click | — | — | — |
| wheel | — (the page scrolls) | — | [wheel-steps](wheel-steps.md) |
| ← / → | chooses the point | chooses the harmonic | knob and list keys |
| ↑ / ↓ (Shift = fine) | moves it | moves it | [knob-keyboard-access](knob-keyboard-access.md) |

## Contract

```yaml
wave-formula.ts:
  parseFormula(text): { fn: (x) => number } | { error: string }
  FORMULA_PRESETS: [{ name, formula, why }]
wave-edit.ts:
  displayPoints(points)                  # an empty drawing as its sine
  barsOf(points)                         # 15 amplitudes, the loudest 1, and their phases
  pointsOfBars(bars)                     # scaled to fit
  smoothPoints(points) / formulaPoints(fn) / startPoints(wave)
draw-wave-button.ts:
  drawWaveButton(bus, osc, button)       # turns the switch's DRAW segment into the button
wave-editor.ts:
  openWaveEditor(bus, osc)               # one window, re-opened
```

## Scenarios (BDD)

```gherkin
Scenario: A formula parses the way it reads (REQ-a-formula-fills-the-points)
  Given "sin(x) + sin(3x)/3", "2^-x", "-x^2" and "max(0, sin(x))"
  Then precedence, implicit multiplication and unary minus follow ordinary notation
# pinned by: tests/state/wave-formula.test.ts

Scenario: A bad formula is refused with a reason (REQ-a-formula-fills-the-points, edge)
  Given an unknown name, an unclosed bracket, a trailing operator, or text over the cap
  Then the result is an error naming the problem, and nothing is evaluated
# pinned by: tests/state/wave-formula.test.ts

Scenario: Apply never replaces a newer drawing (REQ-the-field-follows-the-drawing, regression)
  Given a formula was applied
  When a stroke is drawn over it
  Then the field is empty, Apply is disabled, and Enter changes nothing
  And Undo brings back the formula with its drawing
# pinned by: tests/ui/wave-editor.test.ts

Scenario: A copied drawing keeps its formula (REQ-the-field-follows-the-drawing)
  Given OSC 1's drawing came from a formula
  When it is copied to OSC 2 and the OSC 2 tab is opened
  Then the field shows the formula, ready to change
# pinned by: tests/ui/wave-editor.test.ts

Scenario: Every ready-made function works (REQ-ready-made-functions)
  Given each entry of FORMULA_PRESETS
  Then it parses, fits the field and gives a wave
  And picking it fills the field and the points, as one undo step
# pinned by: tests/state/wave-formula.test.ts, tests/ui/wave-editor.test.ts

Scenario: Bars and points are two views of one drawing (REQ-bars-are-the-first-fifteen-harmonics)
  Given a drawing
  When its bars are read and written back
  Then the same shape returns
  And raising one bar moves only that harmonic's share
# pinned by: tests/state/wave-edit.test.ts

Scenario: An empty drawing starts as its sine (REQ-an-empty-drawing-starts-as-its-sine)
  Given osc1 has no drawing
  When one column is drawn
  Then the other 31 points hold the sine
# pinned by: tests/ui/wave-editor.test.ts

Scenario: Undo steps over a whole stroke (REQ-one-gesture-is-one-undo)
  Given a drag across ten columns
  When Undo is pressed
  Then all ten return, and Redo draws them again
  And a preset load empties the history
# pinned by: tests/ui/wave-editor.test.ts

Scenario: Undo takes back an edge on its own (REQ-one-gesture-is-one-undo, regression)
  Given a stroke, and another edge picked after it
  When Undo is pressed
  Then the edge returns and the stroke stays
# pinned by: tests/ui/wave-editor.test.ts

Scenario: A stroke ends when the editor moves on (REQ-one-gesture-is-one-undo, regression)
  Given a finger drawing on OSC 1
  When another finger opens the OSC 2 tab, or the window closes
  Then what it goes on drawing lands nowhere, and the next press draws again
# pinned by: tests/ui/wave-editor.test.ts

Scenario: The editor says when a drawing is not playing (REQ-one-editor-two-oscillators)
  Given osc2 is on saw and the OSC 2 tab is shown
  Then a note offers to play the drawing, and pressing it selects DRAW
# pinned by: tests/ui/wave-editor.test.ts

Scenario: Draw a wave from the panel (REQ-the-draw-button-opens-the-editor)
  Given osc1 is on DRAW
  When its button is pressed and a stroke is drawn in the window
  Then osc1's points hold the stroke, and they survive saving and reloading a preset
# pinned by: e2e/custom-waves.spec.ts
```

## Open questions / future

- Importing a single-cycle audio file as a drawing. (issue #181)
