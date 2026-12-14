# VU meter

```yaml
id: vu-meter
status: implemented
version: 2
owner: core
related:
  - equalizer            # it sits on the EQ page, in the column under the dock
  - output-loudness      # the trim its offset includes
  - master-limiter       # whose ceiling it marks
  - ../decisions/adr-038-the-meters-read-the-output
  - shortcut-dock        # whose width it takes
  - scope                # the analysers it reads are the scope's
  - scope-health         # the sleep-on-silence pattern it follows
  - runtime-performance
  - ui-themes            # its colours are the screen palette
  - ui-scale
source:
  - src/ui/components/vu-meter.ts     # the meter, its ballistics and its loop — loaded with the EQ graphs
  - src/ui/panels/eq-panel.ts         # mounts it in the visible lane's page, feeds it the offset and the ceiling
  - src/ui/shell/bottom.ts            # --dock-w, the column's width
  - src/ui/styles/eq.module.css       # .vuWrap, .vu
```

## Background / Why

Shaping a lane with the EQ changes its level as well as its tone, and the graph
shows only the curve. A level meter beside it answers "how loud is the mix now,
and is it near the clip point" where the hands already are. The space for it exists: the graph lines up with the
scope, and the scope gives the shortcut dock the end of its row, which leaves the
EQ page a column of the dock's width with nothing in it.

## Requirements

- **REQ-the-meter-reads-the-output** — The meter reads `analyserL` / `analyserR`
  (`StudioApi`), the stereo mix the scope draws: after the bus compressor, before
  the volume knob, the output trim and the master limiter. It **shows the level
  at the output**, which is where the speakers and the export clip
  ([ADR-038](../decisions/adr-038-the-meters-read-the-output.md)): every reading
  is scaled by `outputOffsetDb(master.volume, master.expression)`, the master
  stage's gain in dB, before the ballistics. So it reads the same on every EQ
  page, and turning VOL down by 6 dB lowers it by 6 dB. It adds no node to the
  audio graph. A master fade (start, panic, suspend) is not shown: it is short,
  and the offset follows the params, not the gain node.
  - **Where limiting starts is marked**: while `fx.master.limit.on` is on, a line
    in the screen's `hot` crosses both wells at `fx.master.limit.ceiling` less
    `fx.master.limit.drive` (DRIVE pushes the mix into the limiter). The hot
    threshold below is that line; with the limiter off it is 0 dBFS, where the
    output clips. The meter reads sample peaks and the limiter detects true peak,
    so it can start a fraction of a dB under the line.
  - **Why the volume is included**: the Wave view's size stays independent of
    VOL ([scope](scope.md) REQ-the-wave-view-auto-gains); the dB displays do not,
    because VOL is the master. A player sets how loud they listen on the device,
    and VOL sets the level the speakers *and the export* receive, so that is the
    level worth reading ([ADR-038](../decisions/adr-038-the-meters-read-the-output.md)).

- **REQ-the-meter-sits-under-the-dock** — There is one meter for the section, in
  the third column of the visible lane's page, as wide as the shortcut dock above
  it and as tall as the graph ([equalizer](equalizer.md)
  REQ-the-eq-page-mirrors-the-scope-row). A lane switch moves the same canvas
  into the newly shown page, so its readings carry across. On a phone there is no
  dock and so no column: the meter is not shown
  ([shortcut-dock](shortcut-dock.md) REQ-the-dock-hides-on-a-phone).

- **REQ-two-bars-on-a-db-scale** — Two vertical bars, L and R, on a scale linear
  in dB from `VU_FLOOR_DB` (−60) to `VU_TOP_DB` (+6) dBFS, ticked and labelled at
  0, −6, −12, −24 and −48 between them; a label that would sit within 10 px of the
  one above it is left out, its tick kept, so a short meter reads 0, −12, −24, −48. A bar is wider than `VU_BAR_MAX_W` (24 px)
  never: a wide dock centres the pair rather than fattening it.
  - **The bar is the RMS level with VU ballistics**: the window's RMS, smoothed
    exponentially with `VU_TAU_MS` (65 ms) both up and down, so a step settles to
    99 % in about 300 ms, as a VU needle does.
  - **A peak marker holds the window's sample peak** for `VU_PEAK_HOLD_MS`
    (1500 ms), then falls at `VU_PEAK_FALL_DB_S` (20 dB/s). It is a sample peak of
    what each frame reads, not a true peak: at 30 frames a second the analyser's
    window covers most samples, not every one.
  - **Over the threshold reads hot**: the part of a bar over the hot threshold
    (REQ-the-meter-reads-the-output), and a peak marker at or over it, are drawn
    in the screen's `hot`. The bar is the screen's `trace`,
    the marker its `highlight`, the scale its `ink` — the palette the graph uses,
    so every theme recolours it ([ui-themes](ui-themes.md)).

- **REQ-the-meter-works-only-when-seen** — The meter draws at most every
  `VU_FRAME_MS` (33 ms): its ballistics are slower than that. It requests no
  frame while the section is folded, while its box has no size (a phone), while it
  is scrolled out of view (an `IntersectionObserver`) or while the tab is hidden ([runtime-performance](runtime-performance.md)
  REQ-no-work-for-offscreen-dom). Once both bars and both markers are under the
  floor it **sleeps** as the scope does ([scope-health](scope-health.md)
  REQ-a-scope-with-nothing-to-show-sleeps): no frames, only a `VU_WAKE_POLL_MS`
  (50 ms) poll that reads the analysers for a sample that would reach the floor,
  and wakes on one — the same gate as the sleep, so a signal just under the floor
  cannot wake it into a frame that puts it straight back to sleep. Its bitmap is sized with `backingScale()` from one `ResizeObserver`, and
  a theme or UI-scale change repaints it.

- **REQ-the-meter-loads-with-the-graphs** — It is not on the boot path: it is
  imported and built with the EQ graphs, on the section's first unfold
  ([equalizer](equalizer.md) REQ-the-graph-loads-on-first-unfold). Until then its
  box on each page (`eq-vu-<lane>`) holds the page's shape.

### Gesture inventory

None: the meter is a display. It takes no pointer, wheel or key, and carries
`role="img"` with an `aria-label`.

## Technical design

### Contract / public interface

```yaml
# src/ui/components/vu-meter.ts (lazy, imported beside eq-graph)
VuMeter(opts: { left: AnalyserNode; right: AnalyserNode })
  .el: HTMLCanvasElement           # testid eq-vu-canvas; the panel adds its screen class
  .setVisible(v: boolean): void    # off duty while false
  .setOffsetDb(db: number): void   # the master stage's gain in dB; readings are scaled by it
  .setCeiling(db: number | null): void  # where limiting starts (ceiling − DRIVE), or null with the limiter off
  .state: 'off' | 'running' | 'asleep'
  .destroy(): void
measureWindow(buf: Float32Array): { rms: number; peak: number }   # linear, pure
vuSmooth(level: number, target: number, dtMs: number): number     # VU_TAU_MS ballistics, pure
peakStep(p: PeakState, peak: number, now: number): PeakState      # hold, then fall, pure
dbOf(linear: number): number                                      # floored at VU_FLOOR_DB
peakNow(p: PeakState, now: number): number                        # where the marker is drawn
limitingStartsDb(on, ceilingDb, driveDb): number | null           # ceiling − DRIVE, null while off; pure
hotDb(ceiling: number | null): number                             # that, or 0 dBFS with the limiter off
```

### Layer touchpoints & ordering

```yaml
bottom: a ResizeObserver on the dock's column writes its width, whole px and only
  when it changes, as --dock-w on .bottom; the EQ page's grid reads it
eq-panel: loadGraphs imports eq-graph and vu-meter together; syncVisibility
  appends the meter's canvas to the visible lane's eq-vu box and sets it visible;
  it subscribes master.volume, master.expression, fx.master.limit.on,
  fx.master.limit.ceiling and fx.master.limit.drive and passes them to
  setOffsetDb / setCeiling
state/master-level: outputOffsetDb(volume, expression), the offset both meters add
```

## Visual aids

```
┌ controls ┐┌──────────── graph ─────────────┐┌── VU ──┐   VU column = dock width
│ ON RESET ││                                ││ ▮  0 ▮ │   bars: RMS, VU ballistics
│ preset ▾ ││        ~~~~~~~~~~~~            ││ ▮ -6 ▮ │   line over a bar: peak hold
│ HP LP Q  ││                                ││ ▮-24 ▮ │
└──────────┘└────────────────────────────────┘│ L    R │
                                              └────────┘
```

## Scenarios (BDD)

```gherkin
Scenario: A full-scale sine reads its RMS and its peak (REQ-two-bars-on-a-db-scale)
  Given a window holding a sine of amplitude 1
  Then measureWindow gives a peak of 1 and an RMS of about 0.707
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The meter reads the level at the output (REQ-the-meter-reads-the-output)
  Given a window holding a sine whose sample peak is -20 dBFS in the mix
  And an output offset of +5 dB
  Then the peak marker reads -15 dB, and the bar settles at the sine's RMS plus 5 dB
# pinned by: tests/ui/vu-meter.test.ts

Scenario: Where limiting starts is where the meter turns hot (REQ-the-meter-reads-the-output)
  Given the limiter on with its ceiling at -1 dB and DRIVE at 0
  Then a peak at -0.5 dB is hot and a peak at -2 dB is not
  When DRIVE is raised to 3 dB
  Then limiting starts at -4 dB
  When the limiter is switched off
  Then a peak at -0.5 dB is not hot, and one at 0 dB is
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The bar settles like a VU needle (REQ-two-bars-on-a-db-scale)
  Given the bar at 0 and a steady level of 1
  When 300 ms pass in frames
  Then the bar is at 0.99 or more, and after 100 ms it was still under 0.9
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The peak marker holds, then falls (REQ-two-bars-on-a-db-scale)
  Given a peak at -6 dB
  Then it is still at -6 dB 1.4 s later, and 1 s after the hold ends it is 20 dB lower
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The meter is idle until seen, and sleeps on silence (REQ-the-meter-works-only-when-seen)
  Given a meter not yet visible
  Then no animation frame is pending
  When it is set visible with silent analysers
  Then after the bars have settled it requests no frames and polls instead
  When the analysers carry sound
  Then the next poll wakes it
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The meter stops while scrolled out of view (REQ-the-meter-works-only-when-seen)
  Given a running meter
  When it leaves the viewport
  Then it requests no frame and runs no poll, and it resumes when it comes back
# pinned by: tests/ui/vu-meter.test.ts

Scenario: The meter comes with the graphs and follows the lane (REQ-the-meter-loads-with-the-graphs, REQ-the-meter-sits-under-the-dock)
  Given the section folded
  Then no meter canvas exists
  When a lane is shown, and then another
  Then one meter canvas sits in the shown lane's eq-vu-<lane> box each time
# pinned by: tests/ui/eq-panel.test.ts

Scenario: The meter is as wide as the dock above it (REQ-the-meter-sits-under-the-dock)
  Given the section open in a real browser, on a desktop width
  Then the eq-vu-<lane> box's left and right edges are the dock's, within the section's border
# pinned by: e2e/equalizer.spec.ts
```

## Tests & verification

- Unit: `tests/ui/vu-meter.test.ts`, `tests/ui/eq-panel.test.ts` — `npm test`.
- E2E: `e2e/equalizer.spec.ts` (widths and edges, desktop and phone).
- The readings are judged by eye against a known signal: the meter is a display
  and is checked in a browser, not only by the suite.
