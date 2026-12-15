# Knob arc origin (the arc starts where the knob does nothing)

```yaml
id: knob-arc-origin
status: implemented
version: 1
owner: core
related:
  - architecture
  - knob-soft-ceiling           # the other rule about the same arc
  - mod-matrix                  # the inner band, which this leaves alone
  - equalizer                   # LP, a knob that rests at its maximum
  - compressor                  # THRESHOLD, the other one
  - runtime-performance         # REQ-dom-writes-are-guarded-on-what-is-rendered
source:
  - src/ui/components/knob.ts   # arcOrigin + the arc half of render
  - src/state/params.ts         # ParamDef.restsAtMax, set on the EQ's LP and THRESHOLD
```

A `Knob`'s value arc runs from the knob's **origin** to its value. The origin is
where the control does nothing: the left end for an amount, the top for a bipolar
param, the right end for one that works leftwards.

## Background / Why

An arc that always fills from the left is right for a 0–100% amount and wrong for
two other kinds of knob. A pan or a modulation amount at 0 shows a half-full arc,
though nothing is applied, and −20% looks like *less* than 0 rather than a push
the other way. The EQ's LP reads `off` at the right end of its travel while its
arc is completely full, so the dial and the readout contradict each other
(GitHub #226).

[ADR-014](../decisions/adr-014-dont-make-me-think.md) law 1 ranks self-evident
above explained: how much arc is lit should say how much the knob is doing.

## Requirements

- **REQ-the-arc-runs-from-the-origin** — The value arc covers the travel between
  the knob's origin and its value, on whichever side the value lies. At the origin
  nothing is lit.
- **REQ-a-symmetric-range-starts-at-zero** — A param whose range is symmetric
  around zero (`min === -max`) has its origin at 0, which is the top of the dial.
  The rule is read off the registered range, so a new bipolar param gets it
  without being listed anywhere.
  - A dB level whose range merely crosses zero (`mixer.level`, −36..24;
    `fx.dist.level`, −24..6) is an amount of sound, not a push in two directions.
    It fills from the left.
  - A param centred on something other than zero (`fx.delay.char`, a filter
    model's SHAPE face) fills from the left: its readout counts up from 0%.
- **REQ-a-param-can-rest-at-its-maximum** — A `ParamDef` may carry `restsAtMax`:
  its maximum is where it does nothing. Its origin is the right end, and its arc
  grows leftwards. The EQ's `lp` on every lane carries it, and so does each
  compressor's `threshold`: at 0 dB it catches least, and turning it down
  compresses more. It is declared, never derived from `default === max`, which is
  equally true of a volume.
  - A drum or sampler TONE is fully open at its maximum too, but reads `100%`
    there. An empty arc beside `100%` would contradict the readout, so it fills
    from the left.
- **REQ-the-origin-is-paint-only** — Drag, keys, double-tap reset, the pointer
  line, the readout and the ARIA values do not depend on the origin.
- **REQ-the-other-arcs-keep-their-geometry** — The track, the modulation band and
  its tick, and the dead-travel mark are unchanged. A soft ceiling still caps the
  lit arc at the ceiling, whatever the origin.
- **REQ-the-origin-costs-no-extra-writes** — The arc's length and its start are
  each written only when their rounded value changes. A knob that fills from the
  left writes its start once and never again.

## Technical design

### Contract / public interface

```yaml
ParamDef:                         # src/state/params.ts
  restsAtMax?: boolean            # display only: the maximum is the "off" end

arcOrigin(def: ParamDef): number  # src/ui/components/knob.ts, a normalized position
  restsAtMax:    1
  min === -max:  toNorm(def, 0)
  otherwise:     0
```

The origin is resolved once, in the constructor. `render` then paints:

```yaml
from:              min(origin, norm)
to:                min(max(origin, norm), uiMaxNorm)
stroke-dasharray:  dashOn * max(0, to - from), then the rest of the circle
stroke-dashoffset: -(dashOn * from)     # the .dead and mod-band idiom
```

### Persistence

None. `restsAtMax` describes the registry entry; nothing is stored or migrated.

### Gesture inventory

No gesture is added or changed (REQ-the-origin-is-paint-only).

## Scenarios (BDD)

```gherkin
Scenario: A bipolar knob at zero shows no arc
  Given a knob on mod.0.amt
  When the value is 0
  Then the value arc has no length
# pinned by: tests/ui/knob.test.ts

Scenario: A bipolar knob fills away from the top, either way
  Given a knob on mod.0.amt
  When the value is -0.2
  Then the arc covers the travel from -0.2 to 0
  When the value is 0.2
  Then the arc covers the travel from 0 to 0.2
# pinned by: tests/ui/knob.test.ts

Scenario: The EQ's LP reads empty when it is off
  Given a knob on fx.eq.lp at 20 kHz, whose readout is "off"
  Then the value arc has no length
  When it is turned down to 2 kHz
  Then the arc covers the travel from 2 kHz to the right end
# pinned by: tests/ui/knob.test.ts

Scenario: An amount still fills from the left (regression)
  Given a knob on a 0..1 param, and one on mixer.level
  Then each arc starts at the left end and reaches the value
# pinned by: tests/ui/knob.test.ts

Scenario: A compressor's threshold fills as it is turned down
  Given a knob on fx.master.comp.threshold
  When the value is 0 dB
  Then the value arc has no length
  When it is turned down to -12 dB
  Then the arc covers the travel from -12 dB to the right end
# pinned by: tests/ui/knob.test.ts

Scenario: Only LP and THRESHOLD rest at their maximum
  Given the registered params
  Then every EQ lane's lp and every compressor's threshold carry restsAtMax
  And no other param does
# pinned by: tests/ui/knob.test.ts

Scenario: The arc's start is not rewritten on an ordinary knob (edge)
  Given a knob on filter.cutoff
  When the value sweeps
  Then stroke-dashoffset is not written again
# pinned by: tests/ui/knob.test.ts
```

## Tests & verification

- Unit: `tests/ui/knob.test.ts` — `npm test`. They read `stroke-dasharray` and
  `stroke-dashoffset` off the `.value` circle.
- By eye, in more than one theme: a modulation amount at −20%, SWING, a track PAN,
  the EQ's LP at `off` and turned down, and a compressor's THRESHOLD.
- Nothing under `src/audio/**` changes, so there is nothing to hear.
