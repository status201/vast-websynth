# Control labels

```yaml
id: control-labels
status: implemented
version: 1
owner: core
related:
  - filter-models          # the model switch and its families
  - delay-types            # SPACE ECHO, the open exception
  - drum-machine           # the kit picker, 808 / 909
source:
  - src/state/params.ts            # every discrete param's labels
  - src/ui/filter-model-faces.ts   # FILTER_CATEGORIES
  - src/state/chorus.ts            # CHORUS_MODES
  - src/audio/drums/drum-kits.ts   # DRUM_KITS
  - src/state/eq-presets.ts        # EQ_PRESETS
```

## Background / Why

Many instruments name a control after the hardware it imitates. On a label that
reads as a claim: that the sound *is* that maker's circuit, or that the maker had
a hand in it. Neither is true of an interpretation. It also tells a player less
than a word for the sound does: GROWL says what you will hear, a model number only
says where to look it up. So a label describes, and the hardware is named where a
reference belongs, in prose.

## Requirements

- **REQ-a-label-describes-never-brands** — Every name the instrument shows on a
  control is a description of what it does or how it sounds: a param's value
  labels (a model, type, mode or shape), a category, a mode, a kit, an EQ preset.
  It is never a company's name or a product's name or model number: the filter
  models are GROWL, SCREAM, SVF, RASP, ACID, FORMANT, COMB and DUAL. A brand in
  one of the label tables the guard reads (below) is refused by the test; a label
  written straight into UI code (a panel or knob caption) is held to the same
  rule in review.
- **REQ-brands-live-in-prose** — The hardware may be named where a reader
  expects a reference: help text, README, CHANGELOG, specs and comments, written
  as a reference ("in the Oberheim SEM manner", "1176-style", "inspired by the
  Sherman Filterbank"), never as the control's name. A spec that describes an
  interpretation says so, as [svf-filter](svf-filter.md)
  REQ-dual-is-an-interpretation does.
- **REQ-sound-names-are-not-controls** — A preset's or a demo song's name names
  a *sound*, and may name the instrument it imitates (`rhodes`, `solina`, `b3`):
  a factory preset is a patch, not a control. This rule covers what the panels
  label, not what a patch is called.
- **REQ-known-exceptions-are-listed** — Three labels predate the rule and still
  name a product: the delay type **SPACE ECHO** ([delay-types](delay-types.md)),
  and the drum kits **808** and **909**. The guard test allows exactly these, so
  a fourth cannot slip in beside them; renaming one is an open question below,
  and removes it from the list. A rename keeps the stored value: a model, type or
  kit is stored by its index or key, never by its label, so every preset, song and
  share link sounds the same.

## Technical design

The guard collects the label tables — each registered param's `labels`,
`FILTER_CATEGORIES`, `OSC_WAVE_FAMILIES`, the knob labels in `FILTER_FACES`, `CHORUS_MODES`, the
`DRUM_KITS` keys and the `EQ_PRESETS` keys — and checks each, case-folded, against a list of makers and
products. A label matches when it equals a listed name or contains one as a
whole word. The list is the test's own, not the app's: it guards the labels
and ships nothing.

## Scenarios (BDD)

```gherkin
Scenario: No control is named after a brand (REQ-a-label-describes-never-brands)
  Given every label in the tables the guard reads
  When each is checked against the list of makers and products
  Then none matches, apart from the listed exceptions
# pinned by: tests/state/control-labels.test.ts

Scenario: The exceptions are exactly the listed ones (REQ-known-exceptions-are-listed)
  Given the guard's allowed exceptions
  Then they are SPACE ECHO, 808 and 909, and each still appears as a label
# pinned by: tests/state/control-labels.test.ts
```

## Tests & verification

- `tests/state/control-labels.test.ts` — `npm test`.

## Open questions / future

- **SPACE ECHO, 808 and 909.** SPACE ECHO could be SPRING (tape and a spring)
  and the kits could be named for their sound. They shipped under these names, so
  a rename changes what players already know; it is a choice, not a fix.
