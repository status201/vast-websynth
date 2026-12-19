# Responsive header (mobile menu)

```yaml
id: responsive-header
status: implemented
version: 9
owner: ui
related:
  - architecture
  - performance-mode
  - dropdown
  - onboarding
  - brand              # the header's brand cluster is that shared block
source:
  - src/ui/shell/header.ts             # buildHeader: hamburger toggle + preset cluster
  - src/ui/styles/header.module.css    # .menuToggle / .presetGroup / .menuOpen rules
  - src/ui/styles/panel.module.css     # the faceplate screws the header wears
  - src/ui/styles/dropdown.module.css  # .label ellipsis truncation
  - src/ui/components/header-icons.ts  # inline-SVG glyphs for the utility buttons
  - src/ui/components/button.ts        # createButton icon/title/ariaLabel options
  - src/ui/styles/switch.module.css    # svg.hdr-icon sizing/stroke rules
```

## Background / Why

The header is a single sticky flex row holding four clusters: brand, the preset
cluster (`Preset:` + preset dropdown + the utility buttons **Save / Perf /
Info / Help / Full**), the transport cluster (Play / BPM / Swing) and the
voicing cluster (Mono-Poly / Panic / Vol). On a phone (~390px) the preset
cluster alone is wider than the viewport, so it was clipped by the page's
`overflow-x: hidden`. Simply letting it wrap fixes the clipping but adds a
permanent extra row to a **sticky** header, stealing vertical space from the
synth. Instead, below a phone breakpoint the preset cluster collapses behind a
mobile-style hamburger (☰) and expands inline only on demand. Wider screens are
unchanged.

Even on desktop the cluster grew crowded as buttons accrued (v2): the five
utility buttons are now compact **icon buttons** — inline SVG glyphs in the
synth's `currentColor` style (the `wave-icons.ts` precedent) — each with a
descriptive `title` tooltip and an `aria-label`, with fullscreen moved to the
end of the row.

## Requirements

- **REQ-below-720-the-preset-cluster-hides** — Below **720px** the preset
  cluster is hidden by default and a ☰ toggle button is shown, parked at the
  **far right** of the header's first row (the brand row): the
  REQ-below-1140-the-header-wraps-deterministically line break keeps the
  transport cluster off that row, so the toggle's `margin-left: auto` has the
  whole first row's free space to absorb.
- **REQ-the-hamburger-expands-inline** — Tapping ☰ expands the preset cluster
  **inline** as its own full-width header row; tapping again hides it. The
  button's `aria-expanded` reflects the open state, and it shows a visible
  active (gold "on") style while the menu is open.
  Picking a preset leaves the menu open; only ☰ closes it. Closing on a pick
  would make browsing sounds a toggle per preset, and would hide the state the
  utility buttons show (the ⓘ badges, the Perf tier) the moment it changed.
- **REQ-above-720-there-is-no-hamburger** — At **≥721px** there is no hamburger
  and the preset cluster is shown inline (desktop/tablet behaviour unchanged).
  Crossing the breakpoint needs no JS: the CSS shows the cluster / hides the
  toggle regardless of the open class.
- **REQ-play-tempo-panic-and-volume-stay-visible** — Play, BPM, Panic and VOL stay
  visible at every width; whenever the header wraps they sit on the row **below**
  the first row (REQ-below-1140-the-header-wraps-deterministically) instead of
  crowding it.
- **REQ-below-530-swing-meter-and-voicing-join-the-menu** — Below **530px** SWING,
  the meter and Mono/Poly are hidden too, so from 360px up the collapsed header is
  two rows instead of three. ☰ shows them in their usual places, together with the
  preset cluster. From 530px up they are always visible.
- **REQ-the-open-menu-has-room-above-it** — The expanded preset row keeps **16px**
  clear of the brand row, twice the header's own row gap.
- **REQ-utility-buttons-are-icon-only** — The cluster's utility buttons are
  **icon-only**: Save (floppy), Perf (gauge), **Info badges (ⓘ)**, **Help &
  About (?-in-circle)**, Fullscreen (expand corners, swapping to compress
  corners while fullscreen), appended **in that order** — fullscreen last, still
  omitted entirely where `document.fullscreenEnabled` is false. Icons are inline
  SVG strings coloured via CSS `currentColor` (never Unicode emoji, which render
  coloured on some platforms), so the Perf button's tier classes tint its glyph
  automatically. That rule is no longer local to this header — it is app-wide
  and lives in [iconography](iconography.md); what stays here is the header's
  own specialisation of it (the `hdr-icon` class, its state hooks, its 20px
  paint size). The ⓘ's drawing is now the shared `INFO_SHAPE`, so this button
  and the one help copy points at cannot diverge.
- **REQ-every-icon-button-has-a-title** — Every icon button carries a
  descriptive `title` (hover tooltip) **and** an `aria-label`, so accessible
  names survive the loss of text labels (`createButton` defaults `aria-label` to
  the `label` option when an icon is set). Stable testids: `preset-save`,
  `perf-settings`, `info-badges`, `about-button`, `fullscreen`. Note the ids
  follow **function, not position**: `about-button` is the ? glyph, because
  that is the button that opens About; the ⓘ glyph beside it is `info-badges`
  because that is what it toggles ([info-badges](info-badges.md) REQ-the-info-button-is-a-toggle). The
  retired `help-button` id is not reused.
- **REQ-the-header-never-clips** — The header must never clip content off the
  right edge at any width **and with any preset name**. Its clusters' combined
  min-content width (~1140px) exceeds the viewport well before the 992px reflow,
  so from **≤1140px** the header row wraps (`flex-wrap`, spacer hidden) instead
  of overflowing — otherwise the page's `overflow-x: hidden` cuts off the voicing
  cluster *and*, because the over-wide header widens the single `.app` grid
  column, the `.main` panel grid's right column (MIX / FEEL) with it. As a backstop the
  header is `min-width: 0` as a grid item, so its content can never widen that
  column; the room it needs is made by REQ-the-preset-selector-is-width-capped.
- **REQ-the-preset-selector-is-width-capped** — At **≥721px** the preset
  selector is never wider than **240px**, and it is the one header item that
  gives up width: when the row is short of room it shrinks toward a **120px**
  floor before anything else squeezes or overflows (brand, transport and voicing
  keep their content width). A name that does not fit ellipsizes; the label's
  `textContent` stays the full name, and the selector carries the full name as
  its hover `title`. Before this a ~20-character name at 1280px pushed the
  header — and with it Panic, VOL and the MIX / FEEL column — past the clipped right
  edge. Names are now capped at 50 characters ([untrusted-input](untrusted-input.md)
  REQ-names-are-capped), but 50 characters are still far wider than 240px, so
  the layout must not lean on the cap.
- **REQ-below-1140-the-preset-label-hides** — From **≤1140px** the `Preset:`
  text label is hidden to save header width; the preset dropdown and the utility
  icon buttons remain. At ≥1141px the label shows as before.
- **REQ-below-1140-the-header-wraps-deterministically** — From **≤1140px** (the
  wrap step) the header is a deterministic two-row layout: a zero-height
  line-break element before the transport cluster forces it to **lead the second
  row** (far left), and the voicing cluster right-aligns on that row via
  `margin-left: auto`. Row 1 holds the brand + preset cluster (or brand + ☰
  below 720px).
- **REQ-below-1140-the-preset-cluster-splits** — From **≤1140px** the preset
  cluster splits: the preset dropdown + Save stay left-aligned while the four
  utility icon buttons (Perf / Info / Help / Fullscreen) push to the **far
  right** of the cluster's row — an inner spacer between Save and Perf grows to
  fill the row (the cluster itself grows to fill the remaining first-row width).
  The same split applies to the expanded hamburger row below 720px. At ≥1141px
  the cluster stays a single content-sized run, unchanged.
- **REQ-the-header-is-screwed-at-its-top-corners** — Above **992px** the header
  wears two faceplate screws at its top corners, the synth panels' own
  `--screw-tl` / `--screw-tr` drawn as background layers over `--panel`, the face
  staying the last layer. Nothing is positioned, so no layout moves and the header
  still sticks to the top of the viewport. From **992px** down the side padding
  drops to 10px and a screw would sit on the brand and the ☰, so there are none.
- **REQ-below-720-the-dropdown-drops-its-min-width** — Below **720px** the
  preset dropdown drops its 120px min-width and is capped at `max-width: 90px`;
  a longer selected name truncates with an ellipsis. The clipping is visual only
  — the label's `textContent` stays the full name (test assertions on the text
  keep passing). This applies inside the expanded hamburger row (the only place
  the dropdown is visible ≤720px); every other `Dropdown` instance and every
  width ≥721px is unchanged.

## Technical design

### Contract / public interface

No new module. `buildHeader` (`src/ui/shell/header.ts`) builds the toggle with the shared
`createButton` factory (`ui/components/button.ts`) and toggles a module class on
the header element via `classList.toggle` (the same convention as the Play
button). The preset cluster carries a distinct `presetGroup` hook class in
addition to the shared `headerGroup` class.

- Toggle button: `data-testid="header-menu"`, label `☰`, `aria-label="Toggle
  menu"`, `aria-expanded` kept in sync.
- SWING, the meter picker and the Mono/Poly switch carry the `menuOnly` hook class
  (REQ-below-530-swing-meter-and-voicing-join-the-menu).
- The brand cluster is `createBrand()` ([brand.md](brand.md)), shared with the
  About and start modals. The header composes its own `headerBrand` class on top
  for the divider rule to its right — that framing is not part of the shared
  block (brand.md REQ-brand-block-carries-no-framing). The same class draws the
  block at 60% below 1680px (full size above) and keeps it from shrinking or wrapping (brand.md
  REQ-a-consumer-may-scale-the-block).
- DOM order in the header: `brand, menuToggle, presetGroup, spacer,
  headerBreak, transport, right`. The toggle sits right after `brand` so, on a
  narrow screen, CSS `margin-left: auto` parks it at the right end of the
  first wrapped line. `headerBreak` is an empty `div` (`display: none` by
  default); at ≤1140px it becomes a zero-height `flex-basis: 100%` item, so
  the transport cluster always starts the second flex line (REQ-below-1140-the-header-wraps-deterministically), the
  voicing cluster (`voicingGroup` hook class, `margin-left: auto`) right-aligns
  on it, and below 720px the toggle's auto margin claims the whole first row
  (REQ-below-720-the-preset-cluster-hides/REQ-play-tempo-panic-and-volume-stay-visible). With the menu open the expanded preset cluster (its own
  `flex-basis: 100%` row) sits between the brand row and the transport row.
- The `Preset:` label span carries the `presetLabel` module class, hidden in
  the ≤1140px media block (REQ-below-1140-the-preset-label-hides).
- Inside the preset cluster the child order is `presetLabel, dropdown, save,
  presetSpacer, perf, infoBadges, about, fullscreen`. `presetSpacer` is an empty
  `div` (`display: none` by default, the `headerSpacer` precedent); at ≤1140px
  it becomes a `flex: 1` filler and the cluster gets `flex: 1`, splitting the
  row left/right (REQ-below-1140-the-preset-cluster-splits). The menu-open rule's `flex-basis: 100%` outranks
  the cluster's `flex: 1` basis below 720px, so the expanded row still spans
  full width.
- Icon buttons (REQ-utility-buttons-are-icon-only/REQ-every-icon-button-has-a-title): `createButton` grows optional `icon` (inline SVG
  markup rendered instead of the text label), `title`, and `ariaLabel` options;
  `setButtonIcon` is the icon counterpart of `setButtonLabel` (used by the
  fullscreen expand↔compress swap on any fullscreen change — element or window,
  [pwa-install](pwa-install.md) REQ-manifest-and-button-drive-fullscreen). The glyph strings
  live in `src/ui/components/header-icons.ts` (`HEADER_ICONS`), modeled on
  `wave-icons.ts`: `class="hdr-icon"`, `aria-hidden="true"`, no inline colour.
  `switch.module.css` sizes/strokes `svg.hdr-icon` inside any switch-styled
  button (`stroke: currentColor; fill: none`, with a `.fill` escape hatch for
  solid dots).
  A glyph may also carry **per-part hook classes** that some *state* stylesheet
  recolours — the ⓘ's `.disc` / `.stem` / `.dot`, inverted from
  `header-toggle.module.css` while the info badges show
  ([info-badges](info-badges.md) REQ-the-glyph-inverts-while-badges-show). They stay inert here: `header-icons.ts`
  still declares no colour, and a glyph with no state stylesheet behind it
  renders exactly as before. Hooks belong to one glyph, so a class shared with
  another button's state (ⓘ and Fullscreen both wear `toggleActive`) cannot
  bleed across.

### Layer touchpoints & ordering

- `src/ui/shell/header.ts` — adds the toggle + `presetGroup` class; all other header
  construction unchanged.
- `src/ui/styles/header.module.css` — `.menuToggle { display: none }` and
  `.headerBreak { display: none }` by default; an `@container viewport (max-width: 720px)`
  block (placed **after** the existing `≤992px` block so it wins at narrow
  widths) shows the toggle, hides `.presetGroup`, reveals it via
  `.header.menuOpen .presetGroup { display: flex; flex-basis: 100% }`, and
  caps the preset dropdown (REQ-below-720-the-dropdown-drops-its-min-width): `.presetGroup :global(.dropdown)
  { min-width: 0; max-width: 90px }` — scoped via the global
  `dropdown` bridge class so no other `Dropdown` instance is affected; the
  ellipsis itself lives on `dropdown.module.css` `.label` (component-level,
  inert until something constrains the toggle's width). Outside any media query
  (REQ-the-preset-selector-is-width-capped) the dropdown **root** owns the width
  at every breakpoint: `display: flex; min-width: 120px; max-width: 240px`, with
  the toggle `flex: 1 1 auto; min-width: 0` inside it, and `.presetGroup` plus
  `.header` are `min-width: 0` so the flex row shrinks the selector instead of
  overflowing. The title is set by `header.ts` on the dropdown root
  (`dropdown.el.title`), never on the toggle, which would shadow the root
  `title` other `Dropdown` consumers set. The
  `≤1140px` block (REQ-the-header-never-clips) holds the header/cluster `flex-wrap: wrap` rules,
  `.presetLabel { display: none }` (REQ-below-1140-the-preset-label-hides), the two-row layout (REQ-below-1140-the-header-wraps-deterministically):
  `.headerBreak { display: block; flex-basis: 100%; height: 0 }` +
  `.voicingGroup { margin-left: auto }`, and the preset-cluster split
  (REQ-below-1140-the-preset-cluster-splits): `.presetGroup { flex: 1 }` + `.presetSpacer { display: block;
  flex: 1 }` — so the revealed cluster wraps its buttons at every narrower
  width; the `≤992px` block keeps only the tighter gap/padding. Breakpoint
  cascade order in the file: 1679 → 1140 → 992 → 720 → 529.
- `src/styles/layout.css` — the `.app` grid's first row is a fixed `80px`
  track; a matching `≤1140px` block relaxes it to `auto` (all-auto rows), or
  the wrapped second header row would paint *over* the panel grid instead of
  pushing it down. Any width at which the header can wrap must also have the
  auto row track.

### Persistence

None. The open/closed state is transient in-DOM only; it deliberately does **not**
persist (unlike the `createCollapseToggle` panels). Each load starts collapsed
on a narrow screen.

## Scenarios (BDD)

```gherkin
Scenario: Preset cluster collapsed by default on a phone
  Given the app is open at a 390px-wide viewport
  Then the header menu toggle (☰) is visible
  And the preset selector is hidden
  And the Play transport button is visible
# pinned by: e2e/responsive-header.spec.ts (collapses the preset cluster behind a hamburger on a phone)

Scenario: Hamburger far right, transport on the row below
  Given the app is open at a 390px-wide viewport
  Then the menu toggle sits at the far right edge of the header
  And the Play transport button sits on a row below the toggle
# pinned by: e2e/responsive-header.spec.ts

Scenario: SWING, the meter and Mono/Poly wait behind the menu on a narrow phone (REQ-below-530-swing-meter-and-voicing-join-the-menu)
  Given the app is open at a 390px-wide viewport
  Then SWING, the meter and Mono/Poly are hidden
  And Play, BPM, Panic and VOL share one row
  When I tap the header menu toggle
  Then SWING, the meter and Mono/Poly are visible
  And the preset row starts at least 16px below the menu toggle
  And at a 530px-wide viewport they are visible with the menu closed
# pinned by: e2e/responsive-header.spec.ts (SWING, the meter and Mono/Poly join the menu below 530px)

Scenario: Preset label hidden below the 1140px wrap step
  Given the app is open at a 1024px-wide viewport
  Then the "Preset:" text label is hidden
  And the preset selector remains visible
# pinned by: e2e/responsive-header.spec.ts

Scenario: Two-row layout below the 1140px wrap step
  Given the app is open at a 1024px-wide viewport
  Then the Play transport button leads the second row at the far left
  And the voicing cluster (Panic / master volume) sits at the far right of that row
# pinned by: e2e/responsive-header.spec.ts

Scenario: Preset cluster splits left/right below the 1140px wrap step
  Given the app is open at a 1024px-wide viewport
  Then the preset dropdown and Save stay left-aligned on the first row
  And the utility icon buttons sit at the far right of that row
# pinned by: e2e/responsive-header.spec.ts

Scenario: Hamburger expands the preset cluster inline
  Given the app is open at a 390px-wide viewport
  When I click the header menu toggle
  Then the preset selector becomes visible
# pinned by: e2e/responsive-header.spec.ts (collapses the preset cluster behind a hamburger on a phone —
#            the same test taps ☰ and asserts it expands, then collapses again)

Scenario: Preset dropdown is width-capped on a phone
  Given the app is open at a 390px-wide viewport
  And the hamburger menu is expanded
  Then the preset selector is at most 90px wide
  And a long selected preset name truncates with an ellipsis
# pinned by: e2e/responsive-header.spec.ts

Scenario: No hamburger on a wide screen
  Given the app is open at a 1280px-wide viewport
  Then the header menu toggle is hidden
  And the preset selector is visible
# pinned by: e2e/responsive-header.spec.ts

Scenario: No right-edge clipping in the 993-1140px dead zone
  Given the app is open at a 1024px-wide viewport (iPad Pro)
  Then neither the page nor the header overflows horizontally
  And the Panic button and master volume knob are fully within the viewport
  And the MIX / FEEL panel is visible
# pinned by: e2e/responsive-header.spec.ts

Scenario: A very long preset name breaks nothing at any width
  Given the active preset has a name far wider than the header
  When the viewport is any width from 360px to 1920px
  Then neither the page nor the header overflows horizontally
  And the Panic button and master volume knob are fully within the viewport
  And the preset selector is at most 240px wide (90px on a phone)
  And the selector's label and hover title still hold the full name
# pinned by: e2e/responsive-header.spec.ts (a very long preset name never overflows at any width)

Scenario: The header is screwed on and still sticks (REQ-the-header-is-screwed-at-its-top-corners)
  Given the app is open at a 1280px-wide viewport
  Then the header shows two screws at its top corners
  When the page is scrolled well down
  Then the header sits at the top edge of the viewport
  And at a 390px-wide viewport it shows no screws
# pinned by: tests/ui/header-screws.test.ts, e2e/responsive-header.spec.ts (the header is screwed on and still sticks)

Scenario: Utility buttons are icon buttons with accessible names
  Given the app header is built
  Then Save, Perf, Info, Help and Fullscreen render an svg.hdr-icon glyph
  And each has a descriptive title and aria-label
  And Fullscreen is the last button of the preset cluster
# pinned by: tests/ui/button.test.ts (icon/title/ariaLabel options)
```

## Tests & verification

- E2E: `e2e/responsive-header.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`
- Manual: dev server at a 390px viewport — collapse/expand round-trip; widen
  past 720px to confirm the inline cluster returns and the toggle disappears.
