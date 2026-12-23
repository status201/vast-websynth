# Recipe — add a guided-tour step

```yaml
id: add-a-tour-step
status: implemented
version: 3
owner: core
related:
  - onboarding
source:
  - src/ui/onboarding/tour-steps.ts      # TOUR_STEPS array
  - src/ui/onboarding/tour.ts            # TourStep / TourCtx
```

How to add a step to the first-run guided tour, and (optionally) an info badge
for a new control.

## Background / Why

The [tour](../features/onboarding.md) is a list of `TourStep`s rendered as a
spotlight + callout. Steps can be interactive because the spotlight is
`pointer-events: none` (the real control stays clickable). Steps get their runtime
via an injected `TourCtx` — never DEV-only globals — so they work in production.

## Steps

### 1. Append a `TourStep` to `TOUR_STEPS` — `src/ui/onboarding/tour-steps.ts`

```ts
{
  target: 'knob-filter.cutoff',   // a data-testid string, a () => Element, or omit for a centered card
  title: 'Shape the sound',
  body: 'Light HTML, authored + trusted.',
  placement: 'right',             // 'auto' | top | bottom | left | right (default auto)
  precondition: (ctx) => ctx.expandFx(),        // open a tab / resumeAudio before render
  action: async (ctx) => { await ctx.applyDemo('Night Rider'); }, // run on Next
  advanceOn: 'note',              // auto-advance on first incoming note (default 'next')
}
```

`TourStep` shape (`tour.ts`): `{ target?, title, body, placement?, precondition?,
action?, advanceOn? }`. `TourCtx` hooks: `bus, engine, toggleTransport, applyDemo,
loadedDemo, resumeAudio, expandFx`.

`action` may return a promise and the tour **awaits** it before advancing, which
matters for `applyDemo`: all but the built-in demo are fetched on click
([song-mode](../features/song-mode.md) REQ-drop-in-demos-are-fetched-on-click), so a step that loads a demo *and
then acts on it* — starting the transport, say — must `await` or it will act on
whatever was loaded before. `resumeAudio` is async for the same reason.

### 2. (Optional) add an info badge

If the step introduces a new control, give it a help topic. That is up to three
places, and no compiler or test says the other two are missing:

- a `HelpTopic` in the file of `src/ui/onboarding/help/` it belongs to (its key is its
  `TopicId`);
- an entry in `ANCHORS` (`src/ui/onboarding/info-badges.ts`) naming the element the
  ⓘ badge sits on: a `data-testid`, or a `data-help` attribute for a section.
  **Without it the topic exists but no badge ever shows**, and no test notices;
- if that element sits in a container that shows and hides (a tab page, a pager
  page, a fold), the container in the badges' `WATCHED` list, or the
  badge does not come back with it
  ([info-badges](../features/info-badges.md)
  REQ-a-container-must-tell-badges-when-it-hides).

If the control is on the signal path, link the topic to its block on the signal
flow map in `SIGNAL_FLOW_LINKS` (`src/ui/signal-flow/help-links.ts`). That gives
the topic its **Show in the signal flow** button
([signal-flow-map](../features/signal-flow-map.md) REQ-a-help-topic-shows-its-place);
`tests/signal-flow/help-links.test.ts` checks every id the link names.

## Gotchas

- `target` resolves via `[data-testid="…"]` — make sure the control has that testid
  (see [add-a-ui-component](add-a-ui-component.md)).
- Use **`precondition`** to make the target visible (open its tab / expand FX)
  before the spotlight tries to position on it.
- Take everything from `TourCtx`; never read `window.__synth` or other globals from
  a step (they're absent in production).

## Scenarios (BDD)

```gherkin
Scenario: The new step spotlights a live control
  Given the tour reaches the step
  When the callout renders
  Then the target is spotlit, stays clickable, and the callout stays on-screen
# pinned by: tests/ui/tour-place.test.ts, e2e/onboarding.spec.ts
```

## Tests & verification

- `tests/ui/tour-place.test.ts` (placement), `e2e/onboarding.spec.ts` (flow).
  `npm test` / `npm run e2e`.
