// @vitest-environment node
//
// Text contrast per theme (specs/features/ui-themes.md REQ-every-theme-states-its-contrast
// and the per-theme REQs its RULES name). WCAG 2 ratios, computed from the theme
// files' own flat colour tokens: each text token against each surface text sits
// on, a selected control's two legends on its bed, and type on its own fills.
import { describe, it, expect } from 'vitest';
import { declsOf } from '../css-source';
import { resolvedToken as resolved, rootTokens, themeTokens } from '../theme-css';
import { THEMES } from '../../src/state/theme';

/** WCAG relative luminance of a #rrggbb. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** How far apart two colours look: OKLab distance × 100 (black to white is 100). */
function distance(a: string, b: string): number {
  const lab = (hex: string): number[] => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(...x.map((v, i) => v - y[i]!)) * 100;
}

/** Every flat surface any text is printed on: the page, a panel, a button's well, a field, a tray, a tab strip. */
const SURFACES = [
  '--bg', '--panel-flat', '--well-top', '--well-bottom', '--field',
  '--tray-top', '--tray-bottom', '--recess-top', '--recess-bottom',
];
/**
 * A selected control's bed (--raised) carries only two legends: the lit accent
 * (small print's tier) and an armed segment's --text-soft (body's tier;
 * segmented.module.css). Checked as those pairs rather than every text token.
 */
const RAISED = ['--raised-top', '--raised-bottom'];
/** The section faces a theme may colour (REQ-pastel-tints-each-panel). */
const TINTS = ['osc', 'mixer', 'filter', 'env', 'mod', 'fx'].map((s) => `--panel-tint-${s}`);
const BODY = ['--text', '--text-soft', '--text-dim'];
const SMALL_PRINT = ['--text-label', '--text-hint', '--text-bad', '--text-error', '--text-good', '--accent', '--accent-secondary'];

/**
 * Two tokens' ratio as the theme computes them (`var()` followed). Each must be one
 * flat #rrggbb: anything else would measure NaN, and NaN is never "below" a minimum.
 */
function ratio(id: string, fg: string, bg: string): number {
  const a = resolved(id, fg);
  const b = resolved(id, bg);
  expect(a, `${id}: ${fg}`).toMatch(/^#[0-9a-f]{6}$/i);
  expect(b, `${id}: ${bg}`).toMatch(/^#[0-9a-f]{6}$/i);
  return contrast(a, b);
}

/** Each failing pair as `id: text on surface = ratio`, so a failure names what to fix. */
function below(id: string, texts: string[], min: number, surfaces = SURFACES): string[] {
  const out: string[] = [];
  for (const fg of texts) {
    for (const bg of surfaces) {
      const r = ratio(id, fg, bg);
      if (r < min) out.push(`${id}: ${fg} on ${bg} = ${r.toFixed(2)}`);
    }
  }
  return out;
}

/**
 * Type printed on a fill that is not a surface: the bar the playhead is in, the
 * About card's keycaps, a lit DJ button and the info badge. Found by eye in Pastel, where a deep yellow and a
 * black cap had dark type on them; pinned for every theme.
 */
const INKED_FILLS: [ink: string, fill: string][] = [
  ['--ink-strong', '--playing'],
  ['--keycap-ink', '--keycap'],
  ['--keycap-sharp-ink', '--keycap'],
  ['--ink', '--lit-accent'],
  ['--ink', '--dj-lit-top'],
  ['--key-role-root-ink', '--key-role-root'], // the KEY map's root letter on its key
  ['--lit-accent-ink', '--lit-accent'],
];

/**
 * Each shipped theme's text rule: body text and small print on every flat surface
 * its type sits on. WCAG AA (4.5:1 body, 3:1 small print) is the floor; High
 * contrast holds everything, --text-faint included, to AAA.
 */
interface Rule { req: string; body: number; small: number; surfaces?: string[]; alsoBody?: string[] }
const RULES: Record<string, Rule> = {
  dark: { req: 'REQ-every-theme-states-its-contrast', body: 4.5, small: 3 },
  light: { req: 'REQ-light-body-text-meets-aa', body: 4.5, small: 3 },
  // Not on --bg: Pastel's page is the black chassis, which carries no type.
  pastel: { req: 'REQ-pastel-reads-on-every-tint', body: 4.5, small: 3, surfaces: [...SURFACES.filter((s) => s !== '--bg'), ...TINTS] },
  vibrant: { req: 'REQ-vibrant-keeps-its-red-for-fills', body: 4.5, small: 3 },
  classic: { req: 'REQ-classic-keeps-one-warm-signal', body: 4.5, small: 3 },
  // Not on --bg: like Pastel's, Jungle's page is the dark chassis, which carries no type.
  jungle: { req: 'REQ-jungle-prints-on-khaki', body: 4.5, small: 3, surfaces: SURFACES.filter((s) => s !== '--bg') },
  race: { req: 'REQ-race-is-orange-on-ink', body: 4.5, small: 3 },
  contrast: { req: 'REQ-high-contrast-reads-at-seven-to-one', body: 7, small: 7, alsoBody: ['--text-faint'] },
};
const IDS = THEMES.map((t) => t.id);

/**
 * The flat colours an on switch's legend sits on: the theme's lit cap, or — where
 * the on bed is the well, a gradient (Dark) — both ends of the well.
 */
function onBeds(id: string): string[] {
  const lit = resolved(id, '--switch-on-bed') !== resolved(id, '--well');
  return lit ? ['--switch-on-bed'] : ['--well-top', '--well-bottom'];
}

describe('theme contrast', () => {
  it('measures the way WCAG does', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('holds every shipped theme to a stated contrast rule (REQ-every-theme-states-its-contrast)', () => {
    // A theme with no row here fails: a new theme states its rule before it ships.
    expect(IDS.filter((id) => !(id in RULES))).toEqual([]);
    for (const id of IDS) {
      const r = RULES[id]!;
      const at = `${id} (${r.req})`;
      expect(below(id, [...BODY, ...(r.alsoBody ?? [])], r.body, r.surfaces), at).toEqual([]);
      expect(below(id, SMALL_PRINT, r.small, r.surfaces), at).toEqual([]);
      expect(below(id, ['--text-soft'], r.body, RAISED), `${at}, an armed segment`).toEqual([]);
      expect(below(id, ['--accent-secondary'], r.small, RAISED), `${at}, a selected control`).toEqual([]);
    }
  });

  // playlist.md REQ-a-playlist-colour-is-a-theme-token: a playlist's row, tile and card
  // bed is `color-mix(in srgb, var(--playlist-N) 30%, var(--panel-flat))`, with --text on it.
  it('prints a playlist\'s name legibly on each of its eight beds, in every theme', () => {
    const mix = (a: string, b: string, t: number): string => '#' + [1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)))
      .map((v) => v.toString(16).padStart(2, '0')).join('');
    const bad: string[] = [];
    for (const id of IDS) {
      const panel = resolved(id, '--panel-flat');
      const text = resolved(id, '--text');
      for (let n = 1; n <= 8; n++) {
        const c = resolved(id, `--playlist-${n}`);
        expect(c, `${id}: --playlist-${n}`).toMatch(/^#[0-9a-f]{6}$/i);
        const r = contrast(text, mix(c, panel, 0.3));
        if (r < RULES[id]!.body) bad.push(`${id}: --text on --playlist-${n} = ${r.toFixed(2)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  // The same REQ: the eight are derived once in theme.css, so a theme recolours them by its roles.
  it('derives the playlist colours from role tokens, and no theme sets its own', () => {
    const root = rootTokens();
    for (let n = 1; n <= 8; n++) expect(root.get(`--playlist-${n}`), `--playlist-${n}`).toMatch(/^var\(--[\w-]+\)$/);
    for (const id of IDS.filter((t) => t !== 'dark')) {
      expect([...themeTokens(id).keys()].filter((k) => k.startsWith('--playlist-')), id).toEqual([]);
    }
  });

  it('keeps type on its own fills legible in every theme (regression)', () => {
    const bad = IDS.flatMap((id) => INKED_FILLS.flatMap(([ink, fill]) => below(id, [ink], 4.5, [fill])));
    expect(bad).toEqual([]);
  });

  it('makes an on switch read as on without its LED, in every theme (regression, REQ-an-on-switch-reads-as-on)', () => {
    for (const id of IDS) {
      const inkStep = ratio(id, '--switch-on-ink', '--text-dim');
      expect(onBeds(id)[0] === '--switch-on-bed' || inkStep >= 2, `${id}: same bed, ink step ${inkStep.toFixed(2)}`).toBe(true);
    }
    // The legend is still type on whatever bed it lands on.
    expect(IDS.flatMap((id) => below(id, ['--switch-on-ink'], 4.5, onBeds(id)))).toEqual([]);
  });

  it('sets a demo button, and a dim control under the pointer, apart from the dim legends (regression, REQ-a-demo-button-reads-apart-from-an-action)', () => {
    expect(distance('#000000', '#ffffff')).toBeCloseTo(100, 1);
    const bad: string[] = [];
    for (const id of IDS) {
      for (const [ink, min] of [['--demo-ink', 9], ['--hover-ink', 7]] as const) {
        const d = distance(resolved(id, ink), resolved(id, '--text-dim'));
        // Written so a NaN (a token that is not one flat hex) fails too.
        if (!(d >= min)) bad.push(`${id}: ${ink} is ${d.toFixed(1)} from --text-dim`);
      }
    }
    expect(bad).toEqual([]);
    expect(IDS.flatMap((id) => below(id, ['--demo-ink', '--hover-ink'], 3, ['--well-top', '--well-bottom']))).toEqual([]);
  });

  it('prints every demo button in --demo-ink, the empty dialog\'s too (regression, REQ-a-demo-button-reads-apart-from-an-action)', () => {
    expect(declsOf('song-panel.module.css', '.demo')).toMatch(/(^|[\s;])color: var\(--demo-ink\)/);
    const dialog = declsOf('empty-play-modal.module.css', '.demoBtn');
    expect(dialog).toMatch(/(^|[\s;])color: var\(--demo-ink\)/);
    expect(dialog).not.toContain('--accent-secondary');
  });

  it('prints the Play legend legibly on its on bed, in every theme (regression, REQ-an-on-switch-reads-as-on)', () => {
    expect(IDS.flatMap((id) => below(id, ['--play-on-ink'], 4.5, onBeds(id)))).toEqual([]);
  });

  it('draws step marks that read on every bed, in every theme (regression, REQ-step-marks-read-on-every-bed)', () => {
    // Ratchet ticks off the beat vanished in Vibrant (sky blue on teal) and High
    // contrast (yellow on amber). A mark lands on the fill or, past a short gate,
    // on the well; on each, the mark or its rim must carry 3:1.
    const BEDS = ['--well-top', '--well-bottom', '--lit-top', '--lit-bad-top'];
    const bad: string[] = [];
    for (const id of IDS) {
      for (const bed of BEDS) {
        const best = Math.max(ratio(id, '--step-mark', bed), ratio(id, '--step-mark-edge', bed));
        if (best < 3) bad.push(`${id}: --step-mark/--step-mark-edge on ${bed} = ${best.toFixed(2)}`);
      }
    }
    bad.push(...IDS.flatMap((id) => below(id, ['--step-mark'], 3, ['--step-mark-edge'])));
    expect(bad).toEqual([]);
  });

  it('prints a step\'s note name in the ink of the bed under it, in every theme (regression, REQ-a-step-label-reads-on-every-bed)', () => {
    // A 33% gate in Classic printed near-black on the near-black well. The part
    // over the well is now --text (held by each theme's body rule); the part
    // over the fill stays --lit-text, which must read on both lit fills.
    expect(IDS.flatMap((id) => below(id, ['--lit-text'], 3, ['--lit-top', '--lit-bad-top']))).toEqual([]);
    expect(IDS.flatMap((id) => below(id, ['--text'], 4.5, ['--well-top', '--well-bottom']))).toEqual([]);
  });
});
