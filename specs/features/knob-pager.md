# Knob pager (an FX panel shows four knobs and pages through the rest)

```yaml
id: knob-pager
status: implemented
version: 3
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
  - src/ui/components/knob-slide.ts      # the page-turn slide, loaded on demand
  - src/ui/styles/knob-pager.module.css
  - src/ui/styles/fx-rack.module.css      # the panel is a size container where rows wrap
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
  fewer gets no pager and is built exactly as before. Where the panel's rows wrap,
  REQ-a-wrapped-panel-shows-what-two-rows-hold decides whether the pages apply.
- **REQ-a-wrapped-panel-shows-what-two-rows-hold** — A paged panel is never taller
  than a four-knob panel of the same width, and shows every knob that height
  holds. Below 1320px the rack's knob rows wrap
  ([responsive-synth-panels](responsive-synth-panels.md)
  REQ-fx-panels-fit-their-knob-run), and a panel that holds three knobs a row (it
  fits a three-knob run but not a four-knob one) lays a four-knob panel out on two
  rows, room for six. There a panel of five or six knobs shows them all and its
  pager is gone; seven or more keep paging by four. A panel that holds four or
  more a row, or two or fewer, pages by four as above: one row of four, or two
  rows of two. The browser decides this, not script: the panel is a size
  container below 1320px and a container query on its width shows the off-page
  knobs and hides the pager, so nothing listens for a resize and nothing is
  rebuilt; a window resize or a rotation re-lays the panel at once. Container
  query lengths cannot read `--knob-size`, so the query is written once per knob
  size band of `layout.css`, and a test recomputes its widths from those sizes.
  The page is kept across the change, so a panel that goes back to one row shows
  the page it was on. At 1320px and up the panel is not a container: its rows
  never wrap there, and inline-size containment would void the rack's
  `min-content` floors.
- **REQ-a-wide-rack-shows-five-in-a-row** — From a 1900px viewport, a paged panel
  of five knobs shows all five in one row and its pager is gone; six or more keep
  paging by four. 1900px is where six equal rack columns first hold a five-knob
  run with the headroom the rack's tiers keep
  ([responsive-synth-panels](responsive-synth-panels.md)
  REQ-fx-panels-fit-their-knob-run), so the rack stays one even row. It is a
  viewport query on the same `offPage` mark, with no container and no script, and
  the page is kept across it as above.
- **REQ-the-pager-sits-in-the-header** — The pager is `‹ k/n ›` in the panel's
  header, between the title and the on switch: a previous chevron, the page
  readout and a next chevron. The chevrons are `UI_ICONS.chevronLeft` /
  `chevronRight` ([iconography](iconography.md)), and the readout is `--mono`
  digits. Testids: `fxpage-<prefix>-prev`, `fxpage-<prefix>-next` and
  `fxpage-<prefix>` (the readout), with `<prefix>` the effect's param prefix.
- **REQ-paging-wraps-around** — Next on the last page goes to page 1, and previous
  on page 1 goes to the last page. With two pages both arrows therefore toggle,
  and neither is ever disabled.
- **REQ-a-hidden-knob-stays-live** — A knob off the current page is marked with
  the pager's `offPage` class, which hides it (`display: none`), not removed: it
  stays subscribed to its param, so automation, the motion sequencer, the mod
  matrix and a preset load move it unseen, and it shows the current value when
  its page comes up. A hidden knob is not a tab stop; the keyboard reaches it
  through the pager's buttons, which are native buttons. Deliberate: not the
  `hidden` attribute, which nothing can show again
  ([css-cascade-layers](css-cascade-layers.md) REQ-hidden-means-hidden), so
  REQ-a-wrapped-panel-shows-what-two-rows-hold could not.
- **REQ-the-page-is-not-saved** — The page is in memory only, per panel: not in a
  song, a preset or `localStorage`. Every boot opens on page 1, so page 1 holds
  the knobs a panel is played with most.
- **REQ-the-arrows-act-on-press** — The arrows are wired with `onPress`
  ([touch-press](touch-press.md)), so they page while another finger holds a
  chord. Their `pointerdown` does not reach the panel.
- **REQ-a-page-turn-slides** (v2) — A page turn slides the knob row like a strip,
  so the eye follows the knobs instead of rereading every label. A knob on both
  pages slides to its new place, a knob leaving slides out and fades, and a knob
  arriving slides in from the other side and fades in. The direction follows the
  knob order, not the arrow: a later run of knobs slides the row left (the new
  knobs come in from the right), an earlier run slides it right, so a wrap back
  to page 1 slides right. The slide takes 500 ms, ease-in-out, so the travel is
  watchable rather than a twitch; a leaving or arriving knob stays opaque for most
  of its way and fades only near the row's edge. It moves only `transform` and
  `opacity` through the Web Animations API, and runs only on a page turn, never
  per frame. The row clips while it slides, so no knob crosses into a
  neighbouring panel. A page turn during a slide finishes the slide at once
  first. With `prefers-reduced-motion: reduce`, or no `Element.animate`, the
  turn is instant. Positions are layout pixels (`offsetLeft`), which the UI
  scale's zoom does not change ([ui-scale](ui-scale.md)). The slide is a chunk of
  its own (`knob-slide.ts`), kept out of the boot bundle: it is warmed when the
  app is idle and fetched when the pointer or focus reaches an arrow, and until
  it has loaded, or if it fails to, a page turns at once.

## Technical design

### Contract / public interface

```yaml
knob-pager.ts:  # src/ui/components/knob-pager.ts
  KNOBS_PER_PAGE: 4
  pageCount(n, perPage = KNOBS_PER_PAGE): number            # ceil(n / perPage), at least 1
  pageStart(n, page, perPage = KNOBS_PER_PAGE): number       # min(perPage * page, n - perPage), 0-based page; 0 when n <= perPage
  WRAPPED_SHOWS_ALL_UP_TO: 6                                 # two rows of three — REQ-a-wrapped-panel-shows-what-two-rows-hold
  WIDE_SHOWS_ALL_UP_TO: 5                                    # one row of five from 1900px — REQ-a-wide-rack-shows-five-in-a-row
  createKnobPager(knobs: HTMLElement[], prefix: string, title: string): HTMLElement | null
    # null when knobs.length <= KNOBS_PER_PAGE (nothing to page);
    # otherwise the header control, with page 1 applied to the knobs (no slide).
    # Off-page knobs carry styles.offPage; with n <= WRAPPED_SHOWS_ALL_UP_TO the pager
    # root and the knob row carry styles.wrapShowsAll, which the container query keys on,
    # and with n <= WIDE_SHOWS_ALL_UP_TO also styles.wideShowsAll, which the 1900px query keys on
  warmKnobSlide(): Promise<void>                              # fetch the slide chunk; idempotent, a failure clears for a retry
knob-slide.ts:  # src/ui/components/knob-slide.ts — REQ-a-page-turn-slides
  SLIDE_MS: 500
  canSlide(el): boolean                                      # Element.animate exists and motion is not reduced
  slide(knobs, onPage, dir, offPage): () => void             # starts the slide; offPage is the class that hides a knob; returns the finish-now
knob-pager.module.css:
  .offPage                                                   # display: none, except where a wrapped panel shows all
  .wrapShowsAll                                              # on the pager root and the knob row; inside the three-a-row band the
                                                             # off-page knobs show (display: revert-layer) and the pager is display: none
  .wideShowsAll                                              # the same, from a 1900px viewport
fx-rack.module.css:
  .fxPanel: "container: fx-panel / inline-size below 1320px only"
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

Scenario: A page turn slides the row along the knob order (REQ-a-page-turn-slides)
  Given the five-knob DUCK panel on page 1, in a browser that animates
  When the player presses next
  Then SRC, VEL and REL slide one place left, AMT slides out left and fades
  And ATK slides in from the right and fades in
  And when the slide ends AMT is hidden and nothing is left transformed
  When the player presses next again (the wrap to page 1)
  Then the row slides right
# pinned by: tests/ui/knob-pager.test.ts

Scenario: Reduced motion turns the page at once (REQ-a-page-turn-slides)
  Given prefers-reduced-motion is reduce
  When the player presses next
  Then no animation runs and knobs 2–5 show at once
# pinned by: tests/ui/knob-pager.test.ts

Scenario: A hidden knob follows its param (REQ-a-hidden-knob-stays-live)
  Given the DUCK panel on page 1, so ATK is hidden
  When fx.duck.attack is set on the bus
  And the player pages to page 2
  Then ATK shows the new value
# pinned by: tests/ui/knob-pager.test.ts

Scenario: Only a panel of six knobs or fewer is marked to show all when wrapped (REQ-a-wrapped-panel-shows-what-two-rows-hold)
  Given panels of 5, 6 and 7 knobs
  Then the pagers of five and six carry wrapShowsAll, as do their knob rows
  And the pager of seven does not
  And an off-page knob carries offPage, not the hidden attribute
# pinned by: tests/ui/knob-pager.test.ts

Scenario: The container query's widths follow the knob sizes (REQ-a-wrapped-panel-shows-what-two-rows-hold)
  Given the knob size of each viewport band below 1320px in layout.css
  Then knob-pager.module.css has one band query each, from a three-knob run's width up to a four-knob run's
# pinned by: tests/ui/knob-pager-css.test.ts

Scenario: A DUCK panel on two rows of three shows all five knobs (REQ-a-wrapped-panel-shows-what-two-rows-hold)
  Given the DUCK panel engaged, at a width where it holds three knobs a row
  Then all five knobs show on two rows and the pager is not shown
  When the viewport widens to where the panel holds four a row
  Then four knobs show on one row and the pager is back, on the page it was on
  And where the panel holds two a row, four knobs show as two rows of two and the pager shows
# pinned by: e2e/responsive-panels.spec.ts

Scenario: Only a panel of five knobs is marked to show all on a wide rack (REQ-a-wide-rack-shows-five-in-a-row)
  Given panels of 5 and 6 knobs
  Then the pager and knob row of five carry wideShowsAll, and those of six do not
# pinned by: tests/ui/knob-pager.test.ts

Scenario: A wide rack shows the DUCK panel's five knobs in one row (REQ-a-wide-rack-shows-five-in-a-row)
  Given the DUCK panel engaged on page 2
  When the viewport is 1900px or wider
  Then all five knobs show on one row, the pager is not shown, and the rack is one row inside the FX bar
  When the viewport is 1899px
  Then four knobs show with the pager, on page 2
# pinned by: e2e/responsive-panels.spec.ts

Scenario: The paged DUCK panel still fits the rack (REQ-a-panel-shows-four-knobs-at-a-time)
  Given every FX panel engaged, at every rack width tier
  Then no panel wraps its knob row and none spills past the FX bar
# pinned by: e2e/responsive-panels.spec.ts
```

## Tests & verification

- Unit: `tests/ui/knob-pager.test.ts`, `tests/ui/knob-pager-css.test.ts`. E2E:
  `e2e/responsive-panels.spec.ts` (jsdom has no container queries, so the band
  itself is pinned only there).

## Open questions / future

- **Seven or more knobs on two rows of three** still page by four (3 + 1). Paging
  by six there would need the page arithmetic to know the band, which only the
  container query knows; no panel has more than five knobs today.

- **The FX groups** of the drum and sampler panels (`fxGroup`) wrap their knobs
  instead, so they have no pager: [fx-group](fx-group.md) records the trade.
