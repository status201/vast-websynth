# Knob pager (an FX panel shows four knobs and pages through the rest)

```yaml
id: knob-pager
status: implemented
version: 1
owner: core
related:
  - responsive-synth-panels   # REQ-fx-panels-fit-their-knob-run — why a panel may not grow a fifth column
  - effects                   # the FX rack the pager lives in
  - sidechain-ducking         # the first panel with five knobs
  - iconography               # the chevrons are inline SVG
  - touch-press               # the arrows act on press
  - knob-keyboard-access      # a hidden knob is not a tab stop
source:
  - src/ui/components/knob-pager.ts
  - src/ui/styles/knob-pager.module.css
  - src/ui/panels/fx-rack.ts
```

## Background / Why

The FX rack's width tiers are sized for panels of at most four knobs
([responsive-synth-panels](responsive-synth-panels.md)
REQ-fx-panels-fit-their-knob-run): a fifth knob makes a panel ~52 px wider, and at
1320 px that panel spills past the FX bar. Every new FX parameter would otherwise
have to win a place against an existing knob, or move the tiers. The pager lets a
panel hold any number of knobs at the width of four: the extra ones sit on a page
the player reaches from the panel's header.

## Requirements

- **REQ-a-panel-shows-four-knobs-at-a-time** — An FX rack panel with `n > 4`
  knobs shows four of them. It has `⌈n / 4⌉` pages, and page `k` (1-based) shows
  the four knobs starting at index `min(4·(k − 1), n − 4)` (0-based). So the last
  page always ends on the last knob and is always full: five knobs page as 1–4 and
  2–5, six as 1–4 and 3–6, nine as 1–4, 5–8 and 6–9. The panel's width is always
  four knobs', which keeps the rack tiers unchanged. A panel with four knobs or
  fewer gets no pager and is built exactly as before.
- **REQ-the-pager-sits-in-the-header** — The pager is `‹ k/n ›` in the panel's
  header, between the title and the on switch: a previous chevron, the page
  readout and a next chevron. The chevrons are `UI_ICONS.chevronLeft` /
  `chevronRight` ([iconography](iconography.md)), and the readout is `--mono`
  digits. Testids: `fxpage-<prefix>-prev`, `fxpage-<prefix>-next` and
  `fxpage-<prefix>` (the readout), with `<prefix>` the effect's param prefix.
- **REQ-paging-wraps-around** — Next on the last page goes to page 1, and previous
  on page 1 goes to the last page. With two pages both arrows therefore toggle,
  and neither is ever disabled.
- **REQ-a-hidden-knob-stays-live** — A knob off the current page is `hidden`, not
  removed: it stays subscribed to its param, so automation, the motion sequencer,
  the mod matrix and a preset load move it unseen, and it shows the current value
  when its page comes up. A hidden knob is not a tab stop; the keyboard reaches
  it through the pager's buttons, which are native buttons.
- **REQ-the-page-is-not-saved** — The page is in memory only, per panel: not in a
  song, a preset or `localStorage`. Every boot opens on page 1, so page 1 holds
  the knobs a panel is played with most.
- **REQ-the-arrows-act-on-press** — The arrows are wired with `onPress`
  ([touch-press](touch-press.md)), so they page while another finger holds a
  chord. Their `pointerdown` does not reach the panel.

## Technical design

### Contract / public interface

```yaml
knob-pager.ts:  # src/ui/components/knob-pager.ts
  KNOBS_PER_PAGE: 4
  pageCount(n, perPage = KNOBS_PER_PAGE): number            # ceil(n / perPage), at least 1
  pageStart(n, page, perPage = KNOBS_PER_PAGE): number       # min(perPage * page, n - perPage), 0-based page; 0 when n <= perPage
  createKnobPager(knobs: HTMLElement[], prefix: string, title: string): HTMLElement | null
    # null when knobs.length <= KNOBS_PER_PAGE (nothing to page);
    # otherwise the header control, with page 1 applied to the knobs
```

### Layer touchpoints

```yaml
fx-rack.ts: fxView builds the knobs, then inserts createKnobPager(...) between the title row and the switch
```

### Gesture inventory — the pager (ADR-014)

| Gesture | Outcome | Precedent |
| --- | --- | --- |
| tap / click an arrow | the previous / next page, wrapping | a carousel's arrows |
| tap while another finger holds a key | the same (`onPress`) | touch-press |
| `Enter` / `Space` on a focused arrow | the same | native button |
| Tab | the two arrows are tab stops; the hidden knobs are not | native button |
| tap the readout | nothing: it is a label | — |
| long-press / double-tap | nothing new: one or two page turns | — |
| wheel / swipe over the panel | nothing: the knobs own the wheel | wheel-steps |

## Scenarios (BDD)

```gherkin
Scenario: Pages always show four knobs, the last ending on the last knob (REQ-a-panel-shows-four-knobs-at-a-time)
  Given panels of 5, 6, 8 and 9 knobs
  Then they have 2, 2, 2 and 3 pages
  And page 2 of five starts at knob 2, of six at knob 3, of eight at knob 5
  And page 3 of nine starts at knob 6
# pinned by: tests/ui/knob-pager.test.ts

Scenario: A panel of four knobs or fewer has no pager (REQ-a-panel-shows-four-knobs-at-a-time)
  Given a panel of four knobs
  Then createKnobPager returns null and every knob shows
# pinned by: tests/ui/knob-pager.test.ts

Scenario: The arrows page and wrap (REQ-paging-wraps-around)
  Given the five-knob DUCK panel on page 1
  When the player presses next
  Then the readout says 2/2 and knobs 2–5 show
  When the player presses next again
  Then the readout says 1/2 and knobs 1–4 show
  And previous from page 1 goes to page 2
# pinned by: tests/ui/knob-pager.test.ts

Scenario: A hidden knob follows its param (REQ-a-hidden-knob-stays-live)
  Given the DUCK panel on page 1, so ATK is hidden
  When fx.duck.attack is set on the bus
  And the player pages to page 2
  Then ATK shows the new value
# pinned by: tests/ui/knob-pager.test.ts

Scenario: The paged DUCK panel still fits the rack (REQ-a-panel-shows-four-knobs-at-a-time)
  Given every FX panel engaged, at every rack width tier
  Then no panel wraps its knob row and none spills past the FX bar
# pinned by: e2e/responsive-panels.spec.ts
```

## Tests & verification

- Unit: `tests/ui/knob-pager.test.ts`. E2E: `e2e/responsive-panels.spec.ts`.

## Open questions / future

- **The FX groups** of the drum and sampler panels (`fxGroup`) wrap their knobs
  instead, so they have no pager: [fx-group](fx-group.md) records the trade.
