# UI themes

```yaml
id: ui-themes
status: implemented
version: 4
owner: ui
related:
  - typography            # the faces a theme sets
  - css-cascade-layers    # theme files live in the `theme` layer; the fingerprint proves a token move
  - iconography           # glyphs take currentColor, so they follow a theme for free
  - performance-mode      # the device-scoped pref pattern this copies
  - runtime-performance   # canvases never resolve a colour per frame
  - architecture          # the persistence table
source:
  - src/styles/theme.css             # every token, at Dark's values — the one place a token is declared
  - src/styles/themes/light.css      # Light
  - src/styles/themes/contrast.css   # High contrast
  - src/styles/themes/pastel.css     # Pastel
  - src/styles/themes/vibrant.css    # Vibrant
  - src/styles/themes/classic.css    # Classic
  - src/styles/themes/jungle.css     # Jungle
  - src/styles/themes/race.css       # Race
  - src/ui/components/panel.ts       # createPanel / createTabbedPanel set data-tint
  - src/ui/panels/synth-panels.ts    # which section each faceplate panel is
  - src/ui/panels/lfo-panel.ts
  - src/ui/panels/fx-rack.ts         # every FX group is "fx"
  - src/styles/base.css              # html/body take var(--sans)
  - src/ui/styles/                   # every module colours through tokens
  - src/ui/theme-colors.ts           # canvases read the screen tokens through this
  - src/state/theme.ts               # the registry, the stored choice, Auto's resolution
  - src/ui/theme.ts                  # puts a theme on the document; follows the system under Auto
  - public/theme-boot.js             # applies the stored theme before first paint
  - index.html                       # loads theme-boot.js ahead of the stylesheets
  - public/sw.js                     # theme-boot.js is a CORE_ASSETS entry
  - src/ui/components/theme-picker.ts  # the Theme row of the Settings dialog
  - src/ui/components/perf-settings-modal.ts  # the Settings dialog that holds it
  - src/ui/components/scope.ts
  - src/ui/components/eq-graph.ts
  - src/ui/components/vu-meter.ts
  - src/ui/components/scratch-graph.ts
  - src/ui/components/record-sound-modal.ts
  - scripts/css-cascade/fingerprint.mjs  # --rendered: the zero-change proof for a token move
  - tests/ui/theme-tokens.test.ts
  - tests/ui/theme-colors.test.ts
  - tests/state/theme.test.ts
  - tests/ui/theme.test.ts
  - tests/ui/theme-picker.test.ts
  - tests/ui/theme-contrast.test.ts
  - tests/ui/panel-tint.test.ts
  - tests/theme-css.ts               # the one reader of theme tokens the tests share
  - e2e/theme.spec.ts
```

A named look for the whole app — a colour palette and two type faces — chosen per
device. Until a device chooses, it is on **Auto**, which follows the system and
otherwise shows **Classic**, the default look. **Dark** (the original
walnut-and-amber faceplate, and the tokens' own values), **Light**, **Pastel**,
**Vibrant**, **Jungle**, **Race** and **High contrast** are the others.

## Background / Why

`theme.css` has always held the palette as `:root` custom properties, but the
modules stopped using it: ~340 colour literals had been copied into 47 CSS Modules
and ~35 more into the canvas painters, most of them the palette by hand
(`rgba(244, 205, 94, 0.07)` is `--accent-secondary` at 7 %). Overriding the tokens
alone would leave islands of brown and orange, so a theme is two jobs: first make
every colour go through a token (no visible change), then give the tokens other
values. The first job is also what makes the second cheap to keep correct: a
drift pin fails any new literal, and fails a theme that forgets a token.

Fonts are system stacks only — the app bundles no font file
([iconography](iconography.md) explains why), and a theme does not change that.

## Requirements

- **REQ-a-theme-is-a-palette-and-two-faces** — A theme is an id, a display name,
  and a value for every colour token plus `--serif` (display; a condensed one
  sets the logo's weight, [brand](brand.md)) and `--sans` (content).
  [typography](typography.md) still decides *which* face a piece of text gets;
  a theme only decides what each face *is*.
- **REQ-mono-is-not-themed** — `--mono` is the same in every theme: it is the
  one face with tabular figures ([typography](typography.md)
  REQ-mono-is-readouts-and-pasted-text), and a theme must not make a counter jitter.
- **REQ-every-colour-is-a-token** — No stylesheet under `src/ui/styles/` or
  `src/styles/` writes a colour literal outside a theme block. The only literals
  allowed are **neutral shadow and shine** — black or white at an alpha
  (`rgba(0, 0, 0, a)`, `rgba(255, 255, 255, a)`), which read correctly on any
  surface — plus `transparent`, `currentColor`, and the `<noscript>` page
  (`.noscript-page`, `.noscript-link`), which renders before any theme exists.
- **REQ-tokens-are-named-by-role** — A token names what it colours (`--well`,
  `--lit-top`, `--screen-ink`), never the colour it happens to be. Two places that
  share a value but not a role get two tokens, so a theme can part them.
- **REQ-an-alpha-derives-from-its-base** — A translucent variant of a palette
  colour is written `color-mix(in srgb, var(--base) N%, transparent)`, not as a
  second literal, so a theme that changes a base gets every alpha of it for free.
  (Mixing with `transparent` in sRGB is exact: the result is the base at alpha N %.)
- **REQ-every-theme-defines-every-token** — A theme block declares every *base*
  token `theme.css`'s `:root` declares (Dark's values), so no theme silently
  inherits one Dark colour; a derived token follows its base unless the theme
  redefines it too.
- **REQ-screens-are-their-own-family** — The display windows (scope, EQ graph,
  sample waveform, scratch graph, FX patch bay) colour through the `--screen-*`
  family, separate from the panel surfaces, so a light theme can keep its screens
  dark the way hardware does.
- **REQ-canvas-reads-the-screen-tokens** — A canvas painter takes its colours from
  `screenPalette()` in `src/ui/theme-colors.ts`, which resolves the `--screen-*`
  tokens once, caches them, and resolves again only on a theme change. Nothing
  resolves a colour per frame ([runtime-performance](runtime-performance.md)).
  An alpha is applied in code with `rgba()`, from the same base
  (REQ-an-alpha-derives-from-its-base's rule, on a canvas).
- **REQ-the-pairing-qr-stays-black-on-white** — The sync-pairing QR code is
  painted pure black on white in every theme: a scanner needs the contrast, and
  it is a code, not decoration.
- **REQ-a-token-move-is-proven-by-fingerprint** — Moving literals into tokens is
  proven to change nothing on screen by `fingerprint.mjs --compare … --rendered`:
  the cascade fingerprint with custom properties left out (a token's raw text is
  not a pixel) and colours compared as numbers, so `color(srgb …)` and the
  `rgba()` it equals are one colour. A deliberate merge of two near-identical
  literals into one token shows up there by name, and is listed in the change.
  Captures pin the theme to Dark (`--theme <id>` for another), so a baseline
  never moves because the default look changed.
- **REQ-the-theme-is-a-device-preference** — The chosen theme is stored under
  `localStorage['websynth.ui.theme']` as one of `dark | light | pastel | vibrant |
  classic | jungle | race | contrast | auto`, like the perf tier: per device, never in a song, a preset or a share
  link. Only a theme the registry (`THEMES`) lists, or `auto`, is a choice: a
  missing, unknown or not-yet-shipped value is **no choice**, which is Auto
  (REQ-auto-is-the-default, [untrusted-input](untrusted-input.md)).
- **REQ-auto-is-the-default** — With no choice stored, the choice *is* `auto`:
  the app resolves and follows the system exactly as under a stored Auto
  (REQ-auto-follows-the-system), and the picker shows the Auto tile as selected.
  Nothing is written until the user picks a tile. **Classic** is the default look,
  which is Auto's last step; Dark stays the tokens' own values (`theme.css` `:root`).
- **REQ-the-theme-applies-before-first-paint** — The stored theme is on
  `<html data-theme>` before the first frame, so a reload never flashes Dark
  first. A tiny external classic script in `<head>`, ahead of the stylesheets,
  does it (the shipped CSP allows no inline script), and it is a `CORE_ASSETS`
  entry so it works offline. `<meta name="theme-color">` (the browser's own
  chrome) and `<meta name="color-scheme">` (native scrollbars and form controls)
  follow the theme.
- **REQ-the-boot-script-agrees-with-the-registry** — `public/theme-boot.js` is
  outside the bundle and cannot import `src/state/theme.ts`, so it carries its
  own copy of the shipped ids, their meta values and Auto's rule. A test runs the
  script for every stored value under every system setting and fails if it puts a
  different theme, or different meta values, on the page than `resolveTheme()`
  and the registry would. The same script also applies the stored UI scale, its
  second pre-paint job ([ui-scale](ui-scale.md) REQ-the-scale-applies-before-first-paint).
- **REQ-auto-follows-the-system** — `auto` resolves to `contrast` under
  `prefers-contrast: more`, else to `light` under `prefers-color-scheme: light`,
  else `classic` — each step only if that theme ships, and `dark` if Classic does
  not — and re-resolves live when the system setting changes. There is no
  "dark scheme gives Dark" step: a browser always reports light or dark, so such a
  step would leave Classic unreachable; Classic is itself a dark theme. Under `forced-colors: active` the app leaves the
  system's colours alone.
- **REQ-choosing-a-theme-previews-it** — Picking a theme applies it at once and
  stores it; there is no Apply step, so a wrong choice is undone by picking again.
  The picker is the **Theme** section of the header's **Settings** dialog — the
  former Performance dialog, which keeps its Performance section below it, since
  both are how this device runs the app rather than part of the music. Its help
  topic: [info-badges](info-badges.md) REQ-a-settings-topic-anchors-to-the-gauge.
- **REQ-auto-shows-what-it-would-pick** — The Auto tile always wears the colours
  of the theme the system setting resolves to, whichever tile is selected — it
  answers "what would Auto give me?", so it never mirrors the chosen theme. The
  status line names that theme either way ("Auto picked Light on this device"
  while Auto is selected, "Auto would pick Light" otherwise), and both follow a
  system change live while the dialog is open.
- **REQ-an-on-switch-reads-as-on** — A switch that is on (`.on`) must look on
  without its LED: plenty have none (a lane's FOLLOW). It paints
  `--switch-on-bed` with `--switch-on-ink`, and in every theme the on state
  either changes the bed or steps the ink at least 2:1 away from the off ink
  (`--text-dim`). Dark's ink step clears that (cream over tan), so its tokens are
  its well and text; the light themes' two inks are both dark and High
  contrast's both near white, so each lights the cap instead. The header's Play
  switch prints its legend in `--play-on-ink` while the transport runs: Dark's
  amber (`--accent-secondary`) on its dark well, and in a theme that lights the
  cap, the cap's own `--switch-on-ink`, so Play reads like every other on switch.
  Either way it reads on the on bed at 4.5:1. Except: a `toggleActive` header
  icon (Fullscreen is also `on`) keeps `--well`.
- **REQ-a-demo-button-reads-apart-from-an-action** — In the Song tab a demo's
  button and an action's (Load, Save, Export) share the switch's bed and border, so
  the ink is what tells them apart: the actions print `--text-dim`, the demos, their
  ⓘ and the AI Prompt button `--demo-ink`. So does **Play a demo** in the "Nothing
  to play yet" dialog, beside Close, with its border and glow in `--demo-glow`, the
  same colour's halo. `--demo-ink` follows `--accent-secondary` unless a
  theme's "selected" colour is itself close to its dim text: Race and Jungle print
  the demos in their accent, Classic, whose accent is just as close, in its
  `--text`. `--hover-ink` is the same rule for a dim control that lights up under the
  pointer or while its menu is open (the bank bar's + and −, a pager's arrows, the
  carets beside a title, the map's crumbs): `--accent-secondary`, and the accent in
  Race and Jungle. In every theme `--demo-ink` is at least 9 and `--hover-ink` at
  least 7 from `--text-dim` (OKLab distance × 100), and both read at 3:1 on the well.
- **REQ-step-marks-read-on-every-bed** — The marks a step button draws over
  itself, the ratchet ticks and the bend stroke
  ([step-settings](step-settings.md)), paint `--step-mark` with a 1px
  `--step-mark-edge` rim (`drop-shadow`). They can land on the lit fill (`--lit`;
  `--lit-bad` on a beat column) or, past a short gate, on the bare well, so one
  colour must read on all of them. In every theme the mark or its rim reads at
  3:1 or better (WCAG non-text) on `--well-top`, `--well-bottom`, `--lit-top` and
  `--lit-bad-top`, and the mark reads at 3:1 on its rim. `--step-mark` follows
  `--accent-secondary` unless a theme's selected colour is too close to its lit
  step: Vibrant's sky blue on bright teal and High contrast's yellow on amber
  were both invisible, so those two draw white marks.
- **REQ-a-step-label-reads-on-every-bed** — A lit step's name is split at the
  gate fill's edge: `--lit-text` over the fill, `--text` over the well; both read
  `--sb-fill-start`/`--sb-fill-width`. `--lit-text` reads at 3:1 on `--lit-top`
  and `--lit-bad-top` in every theme.
- **REQ-a-theme-change-repaints-the-canvases** — A theme change drops the cached
  screen palette and tells every open canvas (`onPaletteChange`), which repaints
  once: the EQ graph, the scratch graph and the sample waveform draw only on
  demand, and a sleeping scope is woken, so none of them keeps the old theme's
  colours until something else happens to redraw it. A canvas unsubscribes when
  it is destroyed.
- **REQ-every-theme-states-its-contrast** — Every shipped theme has a text rule
  in `tests/ui/theme-contrast.test.ts`'s `RULES` table, and a theme with none
  fails the suite. WCAG AA is the floor for every theme, Dark included: body
  text 4.5:1 and small print 3:1 on every flat surface its type sits on. A
  selected control's bed (`--raised`) is checked against the two legends it
  carries, each at its own tier: the lit accent, and an armed segment's
  `--text-soft`. The REQs below tighten the floor (High contrast) or widen the
  surfaces (Pastel's tints). The checks that span themes (type on its own fills,
  an on switch, the Play legend) run over `THEMES`, so a new theme gets them
  without being named.
- **REQ-high-contrast-reads-at-seven-to-one** — In High contrast every text
  token (body, small print, error/good, both accents, and even `--text-faint`)
  reads at 7:1 or better (WCAG AAA) on every flat surface text is printed on —
  the page, a panel, a well, a field, a tray, a recess — and a selected
  control's two legends on its bed do too. Every surface is one flat colour and
  every glow is `transparent`, so no state depends on a shade. Display type is
  the system sans, not a small serif.
- **REQ-light-body-text-meets-aa** — In Light, body text (`--text`, `--text-soft`,
  `--text-dim`) reads at 4.5:1 or better on every such surface, and the small print
  and accents (`--text-label`, `--text-hint`, the error/good reds and greens,
  `--accent`, `--accent-secondary`) at 3:1. `--text-faint` is the unlit tier and,
  as in Dark, is meant to recede. Light's screens, patch bay and model badge stay
  dark, with Dark's bright inks (REQ-screens-are-their-own-family).
- **REQ-pastel-tints-each-panel** — Each synth faceplate panel and each FX group
  carries a `data-tint` naming its section — `osc` (OSC 1, OSC 2, SUB / UNI),
  `mixer`, `filter`, `env` (both envelopes), `mod` (the LFOs), `fx` (every effect
  group) — set by the panel builder (`createPanel`'s `tint`, `createTabbedPanel`'s
  `tint`, the FX rack), never per call site in CSS. The panel paints
  `var(--panel-tint, var(--panel))`, and `theme.css` maps each `data-tint` to its
  `--panel-tint-<section>` token. Those tokens are derived — `var(--panel)` on
  `:root` — so only Pastel changes: each section its own flat colour. The
  header, machine tabs, scope, keyboard and dialogs stay on `--panel`: a tint
  names a synth section, and those are not one. The tint stays the **last**
  `background` layer, under any decoration (the screws).
- **REQ-pastel-reads-on-every-tint** — Pastel is light pastel faceplates with dark
  legends on a black chassis between wood cheeks. Its body text reads at 4.5:1 or
  better and its small print and accents at 3:1 on every flat surface **and every
  section tint** (REQ-light-body-text-meets-aa's rule, with the tints added) —
  except the page itself: the black chassis carries no type.
  Screens stay dark. Display type is a condensed grotesque, content the system sans.
- **REQ-vibrant-keeps-its-red-for-fills** — Vibrant is deep teal faceplates
  between red cheeks: near-white and peach legends, sky blue for "selected",
  bright teal for a lit step, peach for a tie, red for an accented one. Its
  palette's pure red (#fb2c36) reads below 3:1 on every surface it would sit on,
  so it is only ever a **fill** — LEDs, an accented step, the cheeks, the hot
  end of a meter — and red **type** and the knob arcs use a lighter coral of it.
  Its text meets Light's bar (REQ-light-body-text-meets-aa) on every surface.
  Display type is a geometric sans.
- **REQ-classic-keeps-one-warm-signal** — Classic is a studio rack in slate and
  onyx: Dark Slate Grey faceplates on an Onyx page between matte Carbon Black
  cheeks, Charcoal Blue borders, and Muted Teal as the one light colour of its
  palette, so teal carries "on" (the lit step, with onyx ink on it), the knob arcs
  and the dim legends. "Selected" is a powder tint of the charcoal blue, cooler than
  the teal so it never reads as "on". The palette has no warm colour, and the app
  needs one: an LED, an accented step and an error are red in every theme. Classic
  adds exactly **one** off-palette colour for them, a dusty brick, and nothing else.
  The key roles do not follow the pale accents: washed over an ivory key, a pale
  teal root and a powder chord tone vanished, so the root is a deeper teal and the
  chord tone a deeper blue. Gradients are soft (faceplates, wells) and the cheeks
  carry no grain. Its text
  meets Light's bar on every surface. Display type is a Swiss grotesque.
- **REQ-jungle-prints-on-khaki** — Jungle is khaki faceplates in a canopy of teal
  and slate. Its five colours are all mid-tones, and no two of them carry type on
  each other (khaki on Jungle Teal is 1.8:1), so it takes Pastel's model: a deep
  Blue Slate chassis between Jungle Teal cheeks, Khaki Beige faceplates, and dark
  slate legends on them. Each palette colour is a **fill**: Jungle Teal is a lit
  step, Old Rose an accented one, Muted Olive a tie, and a lit DJ button is pale
  khaki warming into rose (Old Rose over the lit step's dark teal went muddy where
  the two met). Where a colour has to be type,
  the accent and "selected", it is the same hue darkened until it reads (a deep
  rose, a deep slate). Its text meets Light's bar on every surface. Screens stay
  dark. Display type is a humanist sans.
- **REQ-race-is-orange-on-ink** — Race is a racing livery: Ink Black faceplates,
  Golden Orange for "on" (the lit step and the accent, which read on each other at
  9:1), Strawberry Red for an accented step and the LEDs, Powder Blue for
  "selected" and the playhead, Cerulean for the borders and a tie. The cheeks are
  strawberry red with a golden pinstripe (`--wood-grain` over `--wood`). Its lit
  fills are glossy, a strong gradient with a bright shine; every other surface is
  near flat. Its text meets Light's bar on every surface. Display type is a DIN-style
  sans.

## Technical design

### Contract / public interface

```yaml
theme_ids: dark | light | pastel | vibrant | classic | jungle | race | contrast   # `auto` is a stored choice, not a theme
theme_selector: ":root[data-theme=\"<id>\"]"     # dark is also plain :root (the tokens' own values)
theme_files: src/styles/themes/<id>.css           # one @layer theme block each
THEMES: "readonly ThemeInfo[] — the shipped themes, in picker order"   # src/state/theme.ts
ThemeInfo_id: ThemeId
ThemeInfo_name: the picker label
ThemeInfo_metaColor: the <meta name="theme-color"> value
ThemeInfo_colorScheme: "dark | light — the <meta name=\"color-scheme\"> value"
ThemeInfo_swatch: "four colours that say which theme it is — the picker tile's chips; each one a colour the theme declares"
THEME_KEY: websynth.ui.theme
readThemePref: "() => ThemePref — 'auto' when there is no choice: missing, unknown or not shipped"
DEFAULT_THEME: classic      # Auto's last resort, and so the default look
resolveTheme: "(pref, matches) => ThemeId — a shipped id is itself; auto is resolved against the system queries"
applyTheme: "(id) => void — data-theme + both metas; on a change, invalidateScreenPalette()"  # src/ui/theme.ts
startTheme: "() => void — boot: apply, then follow the system while the choice is auto"
currentThemePref: "() => ThemePref — the choice in force (the one copy; the picker reads it)"
onSystemThemeChange: "(fn) => () => void — fn runs on any change to a system setting Auto reads"
setThemePref: "(pref) => ThemeId — store, apply, return what it resolved to"
PanelTint: "osc | mixer | filter | env | mod | fx"                                # src/ui/components/panel.ts
createPanel: "(title, build, helpId?, tint?: PanelTint) => HTMLElement — sets data-tint"
createTabbedPanel: "({ prefix, help?, pages, tint? }) => { el, tabs } — sets data-tint"
panel_tint_tokens: "--panel-tint-<PanelTint> — var(--panel) on :root; Pastel's own colour"
onPaletteChange: "(fn) => () => void — fn runs after each invalidation; the return unsubscribes"  # src/ui/theme-colors.ts
screenPalette: "() => ScreenPalette — cached; re-resolved on a theme change"
ScreenPalette_ink: the screen's grid, labels, curves (Dark's amber)               # --screen-ink
ScreenPalette_trace: the main trace / curve                                       # --screen-trace
ScreenPalette_warn: a warning short of hot (the Spectrum's orange)                # --screen-warn
ScreenPalette_hot: clip and cut marks                                             # --screen-hot
ScreenPalette_highlight: a grabbed handle                                         # --screen-highlight
ScreenPalette_cue: a cue point                                                    # --screen-cue
rgba: "(c: Rgb, alpha) => string — a canvas fillStyle/strokeStyle from a base"
```

### Token families

`theme.css` is the owner of the full list and of every Dark value; it groups them
under these roles (by REQ-tokens-are-named-by-role):

| Family | Colours |
| --- | --- |
| `--bg`, `--panel*`, `--rule`, `--wood*` | the chassis: page, panel faces and borders, hairlines, cheeks |
| `--text*` | type: body, dim/faint, soft/label/hint, error/bad/good |
| `--demo-ink`, `--demo-glow`, `--hover-ink` | a demo button's name beside the action buttons, its halo, and a dim control lighting up under the pointer (REQ-a-demo-button-reads-apart-from-an-action) |
| `--accent*`, `--led-*`, `--lip` | the accent voice, status LEDs and a lit LED's halo (`--led-glow`), the catch-light along a control's top lip |
| `--well*`, `--tray`, `--recess*`, `--raised*`, `--menu*`, `--handle-*` | control surfaces: a button's bed, the bed a row of buttons sits in, a tab strip's bed, a selected control, a popover, a grip |
| `--switch-on-*`, `--play-on-ink` | a switch that is on: its bed and its ink, and the Play switch's legend while playing (REQ-an-on-switch-reads-as-on) |
| `--lit*`, `--ink*`, `--playing` | a lit (on) control in its three colours (accent, bad, warm), the dark type printed on a lit fill, the accent as a lit fill with type on it (`--lit-accent`, `--lit-accent-ink`: the info badge), a lit DJ button's gradient (`--dj-lit-top` → `--dj-lit-bottom`, inked with `--ink`; by default the accent into the lit step's foot), and the bar the playhead is in (inked with `--ink-strong`) |
| `--key-*` | the playable keyboard and the musical-role colours, and the KEY map's root letter on its key (`--key-role-root-ink`) |
| `--screen*`, `--patch-*`, `--cable-*` | display windows, the FX patch bay and its cables |
| `--keycap*` | the About card's shortcut keycaps and their legends |
| `--playlist-1` … `--playlist-8` | a playlist's colour, derived in `theme.css` from role tokens (no theme sets them); its bed is a 30% mix into `--panel-flat` under `--text` ([playlist](playlist.md) REQ-a-playlist-colour-is-a-theme-token) |
| `--scrim-ink`, `--veil`, `--scrollbar-*`, `--start-btn`, `--badge-bed`, `--motion*`, `--meter-hot` | overlays — a modal's backdrop (`--scrim-ink`) apart from a resting lane's wash (`--veil`, which a light theme fades toward its panel) — scrollbars, the start button, the brand's model badge, the motion sequencer's own amber, the gain-reduction meter's hot end |

### Adding a theme

A `THEMES` row in `src/state/theme.ts`, a `src/styles/themes/<id>.css` block
defining every base token, a `<link>` to it in `index.html`, and an entry in
`public/theme-boot.js` — the pins fail until all four agree. The steps, the
contrast rule a theme states and the derived tokens a new palette breaks:
[add-a-theme](../recipes/add-a-theme.md).

### Layer touchpoints & ordering

- Theme files sit in the `theme` layer ([css-cascade-layers](css-cascade-layers.md)),
  after `theme.css`. `:root[data-theme="x"]` outranks plain `:root` by
  specificity inside the one layer, so file order inside the layer does not matter.
- A token that is itself derived (`--accent-glow` as a `color-mix` of `--accent`)
  is declared once, on `:root`; a theme that redefines the base changes it without
  redeclaring it. REQ-every-theme-defines-every-token counts only the *base*
  tokens, the ones that hold a colour value of their own.
- `base.css` loads before `theme.css`; `html, body` reads `var(--sans)`, so the
  content face follows a theme.

### Persistence

`websynth.ui.theme` (see [storage-keys](storage-keys.md)).
Wiped by a factory reset like every other device preference. Not persisted: a
theme in a song, preset or share link — on purpose: a theme is how this device
looks, not part of the music.

## Gesture inventory

The theme picker (one row of theme tiles, per ADR-014) — a radio group: the row
is `role="radiogroup"`, each tile a `role="radio"` button with its colour chips
and name, Auto first.

| Gesture | Target | Result |
| --- | --- | --- |
| click / tap | a tile | that theme applies at once and is stored (REQ-choosing-a-theme-previews-it) |
| ←/↑, →/↓ | a focused tile | moves to the previous / next tile, wrapping, and selects it |
| Home / End | a focused tile | moves to the first / last tile and selects it |
| Enter / Space | a focused tile | selects it (the native button click) |
| Tab | the row | one stop for the row — the selected tile (roving `tabindex`) |
| Escape | anywhere in it | not consumed: the dialog closes |

The keys the row handles stop there ([input-control](input-control.md)): no
arrow reaches the global shortcuts. Testids: `theme-picker` (the row),
`theme-<id>` and `theme-auto` (the tiles), `theme-status`.

## Scenarios (BDD)

```gherkin
Scenario: a colour literal in a module fails the suite (REQ-every-colour-is-a-token)
  Given a CSS Module that writes `color: #e2705a`
  Then the theme-token pin fails until it goes through a token
# pinned by: tests/ui/theme-tokens.test.ts

Scenario: neutral shadow and shine stay literal (REQ-every-colour-is-a-token)
  Given a module that writes `box-shadow: 0 1px 2px rgba(0, 0, 0, 0.5)`
  Then the pin accepts it
# pinned by: tests/ui/theme-tokens.test.ts

Scenario: a token reference must resolve (edge, REQ-every-colour-is-a-token)
  Given a module that writes `var(--wel-top)` (a typo)
  Then the pin fails: every var(--x) a module reads is declared in theme.css or in the module itself
# pinned by: tests/ui/theme-tokens.test.ts

Scenario: tokenizing changes nothing on screen (REQ-a-token-move-is-proven-by-fingerprint)
  Given a baseline fingerprint captured before the literals moved
  When the same states are captured after, with --rendered
  Then the only differences are the merges this change lists
# by design: run by hand — npm run cascade:fingerprint -- --compare base.ndjson.gz --rendered (dev and build)

Scenario: canvases resolve their colours once (REQ-canvas-reads-the-screen-tokens)
  Given screenPalette() has been read
  When it is read again with no theme change in between
  Then it returns the cached palette without touching the DOM
# pinned by: tests/ui/theme-colors.test.ts

Scenario: an unresolvable token falls back rather than throwing (edge, REQ-canvas-reads-the-screen-tokens)
  Given an environment where a custom property does not resolve to a colour
  Then screenPalette() returns the Dark values
# pinned by: tests/ui/theme-colors.test.ts

Scenario: the canvas fallback cannot drift from theme.css (REQ-canvas-reads-the-screen-tokens)
  Given the Dark values screenPalette() falls back to
  Then each equals the value theme.css resolves that --screen-* token to
# pinned by: tests/ui/theme-colors.test.ts

Scenario: a stored theme survives a reload (REQ-the-theme-is-a-device-preference)
  Given the user picked a theme
  Then websynth.ui.theme holds its id, and the next boot resolves to it
# pinned by: tests/state/theme.test.ts

Scenario: an unknown or unshipped stored value is no choice, which is Auto (edge, REQ-the-theme-is-a-device-preference)
  Given websynth.ui.theme holds "neon", "__proto__", or the id of a theme not in THEMES
  Then readThemePref() is auto and the boot script puts Auto's theme on the page
# pinned by: tests/state/theme.test.ts, tests/ui/theme.test.ts

Scenario: with no choice the app is on Auto (REQ-auto-is-the-default)
  Given nothing is stored under websynth.ui.theme
  Then the theme is classic under a dark system, light under a light one,
    and contrast under prefers-contrast: more, each followed live
  And the picker shows the Auto tile as the selected one, and nothing is stored
# pinned by: tests/state/theme.test.ts, tests/ui/theme.test.ts, tests/ui/theme-picker.test.ts, e2e/theme.spec.ts

Scenario: Auto follows the system's contrast, then its light setting (REQ-auto-follows-the-system)
  Given the stored choice is auto
  Then prefers-contrast: more gives contrast, prefers-color-scheme: light gives light, else classic
  And a theme that does not ship is skipped to the next rule (dark where classic does not ship)
# pinned by: tests/state/theme.test.ts

Scenario: Auto re-resolves when the system setting changes (REQ-auto-follows-the-system)
  Given the stored choice is auto and the app has started
  When the system's colour-scheme query fires a change
  Then the page's theme is resolved again; with a concrete choice it is left alone
# pinned by: tests/ui/theme.test.ts

Scenario: the boot script and the registry agree (REQ-the-boot-script-agrees-with-the-registry)
  Given every stored value (missing, each id, auto, unknown) under every system setting
  When public/theme-boot.js runs
  Then data-theme, the theme-color meta and the color-scheme meta equal what resolveTheme() and THEMES give
# pinned by: tests/ui/theme.test.ts

Scenario: the boot script runs before the stylesheets, and offline (REQ-the-theme-applies-before-first-paint)
  Given index.html and the service worker
  Then a classic theme-boot.js script precedes the first stylesheet link, and CORE_ASSETS lists it
# pinned by: tests/ui/theme.test.ts

Scenario: a picker tile's chips are its theme's colours (REQ-a-theme-is-a-palette-and-two-faces)
  Given a theme in THEMES
  Then every colour in its swatch is a value its own theme block declares
# pinned by: tests/ui/theme.test.ts

Scenario: Auto shows the system's pick, not the chosen theme (regression, REQ-auto-shows-what-it-would-pick)
  Given the system prefers a light scheme and the user picks Dark
  Then the Auto tile wears Light's chips and the status line says "Auto would pick Light"
  When the system turns dark while the dialog is open
  Then the Auto tile turns to Classic's chips without any click
# pinned by: tests/ui/theme-picker.test.ts

Scenario: picking a theme applies and stores it at once (REQ-choosing-a-theme-previews-it)
  Given the Settings dialog is open
  When the user clicks a theme tile
  Then <html data-theme> changes, websynth.ui.theme is written, and the tile is aria-checked
# pinned by: tests/ui/theme-picker.test.ts

Scenario: the picker is one radio group for the keyboard (REQ-choosing-a-theme-previews-it)
  Given focus on the selected tile
  When the user presses → (or End)
  Then the next (or last) tile is selected and focused, the key does not propagate, and only that tile has tabindex 0
# pinned by: tests/ui/theme-picker.test.ts

Scenario: a picked theme survives a reload with no flash (REQ-the-theme-applies-before-first-paint)
  Given the user picked Light in the Settings dialog
  When the page reloads
  Then data-theme is "light" the first time it is set, while the document still has no stylesheet
# pinned by: e2e/theme.spec.ts

Scenario: High contrast reads at 7:1 (REQ-high-contrast-reads-at-seven-to-one)
  Given every text token and every flat surface in contrast.css
  Then each pair's WCAG ratio is at least 7
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: ratchet ticks read on an unaccented step (regression, REQ-step-marks-read-on-every-bed)
  Given a lit step with ratchet 3 off the beat, in Vibrant or High contrast
  When the ticks painted --accent-secondary, sky blue on teal and yellow on amber
  Then only the beat columns' red showed them; now in every theme the mark or its rim
    reads at 3:1 on the well and on both lit fills, and the mark at 3:1 on its rim
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: a short gate's note name reads on the well (regression, REQ-a-step-label-reads-on-every-bed)
  Given a lit step at gate 33% in Classic, its label all --lit-text
  Then the part past the fill was near-black on the near-black well; now it is --text
# pinned by: tests/ui/theme-contrast.test.ts, tests/ui/step-button.test.ts

Scenario: Classic, Jungle and Race each meet their contrast rule (REQ-classic-keeps-one-warm-signal, REQ-jungle-prints-on-khaki, REQ-race-is-orange-on-ink)
  Given classic.css, jungle.css and race.css
  Then body text reads at 4.5:1 and the small print and accents at 3:1 on every flat surface,
    and each passes the checks every theme runs (type on its own fills, an on switch,
    the Play legend, the step marks)
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: Light's body text meets AA (REQ-light-body-text-meets-aa)
  Given light.css
  Then body text reads at 4.5:1 and the small print and accents at 3:1 on every flat surface
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: every synth panel and FX group names its section (REQ-pastel-tints-each-panel)
  Given the synth panels and the FX rack, built
  Then OSC 1, OSC 2 and SUB / UNI carry data-tint="osc", MIX / FEEL "mixer", FILTER "filter",
    both envelopes "env", the LFO panel "mod", and every FX group "fx"
# pinned by: tests/ui/panel-tint.test.ts

Scenario: a tint is a token, and only Pastel moves it (REQ-pastel-tints-each-panel)
  Given theme.css
  Then each PanelTint has a [data-tint] rule setting --panel-tint to --panel-tint-<section>,
    each --panel-tint-<section> is var(--panel) on :root, and the panel and FX group chrome read
    var(--panel-tint, var(--panel))
# pinned by: tests/ui/panel-tint.test.ts

Scenario: an on switch without an LED reads as on (regression, REQ-an-on-switch-reads-as-on)
  Given a lane's FOLLOW switch, which shows "on" by its colours alone
  When Pastel dimmed it from one dark brown to another (1.7:1)
  Then every theme must change the bed for "on", or step the ink at least 2:1 from the off ink
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: an armed segment reads on its selected bed (regression, REQ-every-theme-states-its-contrast)
  Given a sync section's mode that is selected but not connected (armed)
  When it printed --text-dim at 85% opacity, which fades the bed and the legend together,
    Dark's legend fell to 3.3:1 at the top of the bed
  Then it prints --text-soft at full opacity, and reads at 4.5:1 on --raised in every theme;
    unselected < armed < lit stays three tiers (faint, soft, the lit accent)
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: a demo button does not look like an action button (regression, REQ-a-demo-button-reads-apart-from-an-action)
  Given the Song tab's demo buttons, beside Load, Save and Export
  When both inks were one hex in Race and two near-identical slates in Jungle
  Then --demo-ink is a distance from --text-dim in every theme, and so is --hover-ink,
    without which a bank bar's + or a pager's arrow did not light up under the pointer
  And every demo button prints --demo-ink, the "Nothing to play yet" dialog's included
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: the Play legend reads on its lit cap (regression, REQ-an-on-switch-reads-as-on)
  Given the header's Play switch while the transport runs, whose legend the header recolours
  When it kept Dark's amber (--accent-secondary) on a theme's lit cap: sky blue on teal in
    Vibrant (2.1:1), yellow on yellow in High contrast (1:1), brown on cream in Light (4.1:1)
  Then its legend is --play-on-ink, and reads at 4.5:1 on --switch-on-bed in every theme
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: active Fullscreen keeps its well (regression, REQ-an-on-switch-reads-as-on)
  Given Fullscreen engaged, so its button is both "on" and toggleActive
  When Race lit its cap with --switch-on-bed, the --accent glyph all but vanished
  Then it keeps --well: an --accent outline and glyph
# not pinned: check by eye

Scenario: type on its own fill stays legible (regression, REQ-tokens-are-named-by-role)
  Given the playing bar (transport, ruler), the About card's keycaps, a lit DJ button and the info badge
  When Pastel made the accents deep enough to read as type, and the chassis black
  Then they had dark type on dark fills — so each fill has its own token (--playing, --keycap*,
    --lit-accent*), and every ink reads on its fill at 4.5:1 in every theme
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: the start button draws the theme's focus ring (regression)
  Given the "Tap to start" button, focused at boot
  Then its ring is the theme's accent, not the browser's default blue
# pinned by: tests/ui/theme-tokens.test.ts

Scenario: Vibrant's text reads on every surface (REQ-vibrant-keeps-its-red-for-fills)
  Given vibrant.css
  Then body text reads at 4.5:1 and small print and accents at 3:1 on every flat surface
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: Pastel's text reads on every tint (REQ-pastel-reads-on-every-tint)
  Given pastel.css
  Then body text reads at 4.5:1 and small print and accents at 3:1 on every flat surface but the chassis, and every --panel-tint-*
# pinned by: tests/ui/theme-contrast.test.ts

Scenario: a theme change repaints a canvas once, and a destroyed one is not told (REQ-a-theme-change-repaints-the-canvases)
  Given a subscriber to onPaletteChange
  When the theme changes
  Then it runs once and the next screenPalette() resolves afresh; after it unsubscribes it does not run
# pinned by: tests/ui/theme-colors.test.ts, tests/ui/theme.test.ts
```

## Tests & verification

- Unit: `tests/ui/theme-tokens.test.ts` (the literal pin, the var() resolution
  pin), `tests/ui/theme-colors.test.ts`, `tests/state/theme.test.ts` (registry,
  stored choice, Auto), `tests/ui/theme.test.ts` (applying, following the
  system, the boot script against the registry), `tests/ui/theme-picker.test.ts`,
  `tests/ui/panel-tint.test.ts` (each section names itself) — `npm test`
- Contrast: `tests/ui/theme-contrast.test.ts` — WCAG ratios from the theme files:
  each theme's stated text rule (`RULES`), type on its own fills, an on switch
  against an off one, and the Play legend; every loop runs over `THEMES`.
- No flash on reload: `e2e/theme.spec.ts` (dev server); the shipped CSP by hand
  against `npm run build && npx vite preview`.
- Typecheck: `npm run typecheck`
- Zero-change proof for a token move: `npm run cascade:fingerprint -- --out
  base.ndjson.gz` on the old tree, then `--compare base.ndjson.gz --rendered` on
  the new one, on **both** `--server dev` and the build (they order CSS differently).
  Captures are in Dark (`--theme <id>` for another).
- By eye, Firefox first then Chrome: each theme across synth, drums, sampler,
  song, a modal, an open menu, the EQ, the scope and the sample waveform.
- README art: `node scripts/readme-screenshots.mjs --only <shot>`; each shot
  pins its own theme.

## Open questions / future

- Only the synth sections are tinted. The machines could be too (a drum
  machine in one colour, the sampler in another), but they share one tab
  container, so a tint there would change with the tab rather than mark a place.
- High contrast's focus rings use the accent like every theme's; a thicker ring
  means a ring-width token in every module, too much for one theme.
- The header button keeps its gauge icon and its tier colour, because the perf
  tier is the one setting worth seeing at a glance; its label says "Settings".
- Light's key roles are lightened (tan scale, pale slate extra, near-white out)
  and High contrast's differ in hue and lightness (amber, yellow, blue, violet);
  both are judged by eye so far, not by a rule
  ([scale-quantization](scale-quantization.md)).
