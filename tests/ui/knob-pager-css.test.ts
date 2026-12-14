// knob-pager.md REQ-a-wrapped-panel-shows-what-two-rows-hold: the band where a paged
// panel shows all its knobs is a container query, and a query cannot read
// var(--knob-size), so its widths are written per knob band. This recomputes them
// from layout.css, so a knob-size change that forgets the pager fails here.
// Read as text: Vitest never resolves a CSS Module to real CSS.
import { describe, it, expect } from 'vitest';
import { readSource } from '../css-source';

const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const layout = strip(readSource('src/styles/layout.css'));
const theme = strip(readSource('src/styles/theme.css'));
const pager = strip(readSource('src/ui/styles/knob-pager.module.css'));
const rack = strip(readSource('src/ui/styles/fx-rack.module.css'));

/** A knob box is `--knob-size + 8px`, the row gap 4px: an n-knob run's width. */
const run = (n: number, k: number): number => n * (k + 8) + (n - 1) * 4;

/** Where rows wrap: below the rack's nowrap tiers. */
const WRAP_BELOW = 1320;

describe('the pager band follows the knob sizes (knob-pager.md REQ-a-wrapped-panel-shows-what-two-rows-hold)', () => {
  const base = Number(/--knob-size:\s*(\d+)px/.exec(theme)![1]);
  // `@container viewport (max-width: Npx) { .app { --knob-size: Kpx; … } }`
  const steps = [...layout.matchAll(/@container\s+viewport\s*\(max-width:\s*(\d+)px\)\s*\{\s*\.app\s*\{[^}]*?--knob-size:\s*(\d+)px/g)]
    .map((m) => ({ upTo: Number(m[1]), k: Number(m[2]) }))
    .sort((a, b) => a.upTo - b.upTo);
  // Each band: its top edge (inclusive) and its knob size; the widest runs to 1320.
  const bands = [...steps, { upTo: WRAP_BELOW, k: base }];

  // `@container viewport (<cond>) { @container fx-panel (A <= width < B) {`
  const written = [...pager.matchAll(/@container\s+viewport\s*\(([^)]*)\)\s*\{\s*@container\s+fx-panel\s*\((\d+)px\s*<=\s*width\s*<\s*(\d+)px\)/g)]
    .map((m) => ({ cond: m[1]!.replace(/\s+/g, ' ').trim(), from: Number(m[2]), to: Number(m[3]) }));

  it('reads three knob steps below the rack tiers, and the base size', () => {
    expect(steps.map((s) => s.upTo)).toEqual([720, 992, 1280]);
    expect(base).toBeGreaterThan(0);
  });

  it('writes one band per knob size, from a three-knob run to a four-knob run', () => {
    const expected = bands.map((b, i) => {
      const below = bands[i - 1]?.upTo;
      const top = b.upTo === WRAP_BELOW ? `width < ${WRAP_BELOW}px` : `width <= ${b.upTo}px`;
      return {
        cond: below === undefined ? top : `${below}px < ${top}`,
        from: run(3, b.k),
        to: run(4, b.k),
      };
    });
    const byFrom = (a: { from: number }, b: { from: number }): number => a.from - b.from;
    expect([...written].sort(byFrom)).toEqual(expected.sort(byFrom));
  });

  it('makes the panel a size container only where rows wrap', () => {
    expect(rack).toMatch(new RegExp(`@container\\s+viewport\\s*\\(width < ${WRAP_BELOW}px\\)\\s*\\{\\s*\\.fxPanel\\s*\\{\\s*container:\\s*fx-panel\\s*/\\s*inline-size`));
  });
});
