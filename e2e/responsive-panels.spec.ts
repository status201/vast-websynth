import { test, expect, type Page } from './fixtures';
import { gotoAndStart, busSet } from './helpers';
import { LFO_DEST_LABELS } from '../src/state/params';

/**
 * Responsive synth panels — the faceplate's knob distribution across widths.
 * See specs/features/responsive-synth-panels.md.
 *
 * Everything here is *rendered geometry*, which is why it lives in Playwright
 * and not jsdom: `.quad` / `.quint` / `.hex` are CSS grids whose column count
 * changes at 1280px, 1630px, 2561px and 3200px, and the claim under test is the resulting row
 * shape, not the class name. Panels carry no testid (`createPanel`'s third
 * argument is a help id), so rows are recovered from the knob testids — stable,
 * specced ids — grouped by their shared `offsetTop`.
 *
 * Widths are changed *within* a test wherever possible: each boot starts a full
 * AudioContext + worklets, and the suite runs two workers.
 */

/** The faceplate panels this spec measures, by their knob param ids, in DOM
 *  order. The LFO panel is deliberately absent: it sits behind a tab strip, so
 *  only one of its pages is ever laid out. */
const PANELS = {
  osc1: ['osc1.octave', 'osc1.detune', 'osc1.level'],
  osc2: ['osc2.octave', 'osc2.detune', 'osc2.level'],
  // Four knobs since LEVEL joined (channel-strip.md REQ-the-strip-is-on-the-lane-surfaces): a .quad panel.
  mixer: ['mixer.level', 'mixer.noise', 'mixer.glide', 'analog.drift'],
  subuni: ['sub.octave', 'sub.level', 'unison.voices', 'unison.detune'],
  filter: ['filter.cutoff', 'filter.resonance', 'filter.shape', 'filter.drive', 'filter.envAmount', 'filter.keytrack'],
  ampenv: ['env.amp.attack', 'env.amp.decay', 'env.amp.sustain', 'env.amp.release'],
  filterenv: ['env.fil.attack', 'env.fil.decay', 'env.fil.sustain', 'env.fil.release', 'filter.velAmount'],
} as const;

const ALL_IDS = Object.values(PANELS).flat();

interface KnobBox {
  id: string;
  top: number;
  left: number;
  width: number;
  height: number;
  /** The label's ink extent. `scrollWidth` is the spec's prescribed measure: it
   *  is the overflowing text width when a label bleeds past its box, and the box
   *  width otherwise — an upper bound on the ink either way, never an under-read. */
  ink: number;
  label: string;
  /** Content box of the row the knob sits in, for the space-evenly checks. */
  rowLeft: number;
  rowWidth: number;
}

async function readKnobs(page: Page, ids: readonly string[]): Promise<KnobBox[]> {
  return page.evaluate((wanted) => {
    const out: KnobBox[] = [];
    for (const id of wanted) {
      const el = document.querySelector(`[data-testid="knob-${id}"]`) as HTMLElement | null;
      if (!el || el.offsetParent === null) continue; // never rendered / hidden
      const row = el.parentElement as HTMLElement;
      const label = el.firstElementChild as HTMLElement;
      out.push({
        id,
        top: el.offsetTop,
        left: el.offsetLeft,
        width: el.offsetWidth,
        height: el.offsetHeight,
        ink: label.scrollWidth,
        label: label.textContent ?? '',
        rowLeft: row.offsetLeft,
        rowWidth: row.clientWidth,
      });
    }
    return out;
  }, ids as string[]) as Promise<KnobBox[]>;
}

/** The knobs of one panel, split into visual rows by shared `offsetTop`, each
 *  row ordered left to right. */
function rowsOf(boxes: KnobBox[], panel: readonly string[]): KnobBox[][] {
  const mine = boxes.filter((b) => panel.includes(b.id));
  expect(mine, `every knob of ${panel[0]}'s panel is rendered`).toHaveLength(panel.length);
  const byTop = new Map<number, KnobBox[]>();
  for (const b of mine) {
    // Round: grid items on one row can differ by a subpixel.
    const key = Math.round(b.top);
    (byTop.get(key) ?? byTop.set(key, []).get(key)!).push(b);
  }
  return [...byTop.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, row]) => row.sort((a, b) => a.left - b.left));
}

/** The row shape — how many knobs on each successive row, e.g. [2, 2]. */
function shape(boxes: KnobBox[], panel: readonly string[]): number[] {
  return rowsOf(boxes, panel).map((r) => r.length);
}

async function shapeAt(page: Page, width: number, panel: readonly string[]): Promise<number[]> {
  await page.setViewportSize({ width, height: 900 });
  return shape(await readKnobs(page, panel), panel);
}

test.describe('responsive synth panels', () => {
  // REQ-below-1280-quads-are-one-row/REQ-spread-rows-distribute-when-wide: at/below 1280px the panels widen enough for one row each.
  test('the wide panels each collapse to a single row on a tablet', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 }); // iPad Air
    await gotoAndStart(page);
    const boxes = await readKnobs(page, ALL_IDS);

    expect(shape(boxes, PANELS.subuni)).toEqual([4]);
    expect(shape(boxes, PANELS.ampenv)).toEqual([4]);
    expect(shape(boxes, PANELS.mixer)).toEqual([4]);
    // .quint's last-child span is undone here — five fit one row (REQ-quad-panels-use-a-fixed-grid).
    expect(shape(boxes, PANELS.filterenv)).toEqual([5]);
    // Six knobs go 3x2, never 4+2 or 5+1 (REQ-filter-hex-has-three-even-shapes).
    expect(shape(boxes, PANELS.filter)).toEqual([3, 3]);
  });

  // REQ-below-1280-quads-are-one-row/REQ-quads-never-wrap-asymmetrically: the same reflow spreads the 3-knob rows across the widened
  // panel, instead of leaving them clustered beside their generous neighbours.
  test('3-knob rows spread on a tablet and stay a centred cluster on the desktop', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await gotoAndStart(page);

    const spread = rowsOf(await readKnobs(page, PANELS.osc2), PANELS.osc2)[0]!;
    expect(spread).toHaveLength(3);
    const lead = spread[0]!.left - spread[0]!.rowLeft;
    const between = spread[1]!.left - (spread[0]!.left + spread[0]!.width);
    // space-evenly gives equal free space either side of every knob; the row's
    // own 4px `gap` is added on top of the space *between* items, so the two
    // differ by exactly that gap and by nothing else.
    expect(lead).toBeGreaterThan(4);
    expect(between - lead).toBeCloseTo(4, 0);

    // Above 1280px the .spread modifier is inert: nothing is distributed, so
    // neighbours sit at exactly the row's own 4px gap and the cluster is
    // centred. Asserted per rendered row, not per panel: an 8-column panel is
    // only ~141px wide at 1440px, so three 52px knobs do not fit one row and
    // the flex row wraps 2+1 — `.spread` being inert is the claim, not the row
    // count. At 1920px the panel is wide enough and the same rule reads as the
    // single centred row of three the spec describes.
    for (const width of [1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const panel of [PANELS.osc2, PANELS.osc1]) {
        for (const row of rowsOf(await readKnobs(page, panel), panel)) {
          for (let i = 1; i < row.length; i++) {
            const gap = row[i]!.left - (row[i - 1]!.left + row[i - 1]!.width);
            expect(gap, `${width}px: ${row[i - 1]!.label}/${row[i]!.label} gap`).toBeCloseTo(4, 0);
          }
          const last = row[row.length - 1]!;
          const clusterCentre = (row[0]!.left + last.left + last.width) / 2;
          const rowCentre = row[0]!.rowLeft + row[0]!.rowWidth / 2;
          expect(Math.abs(clusterCentre - rowCentre), `${width}px: row is centred`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  // REQ-above-1280-quads-are-two-by-two: the whole point of a grid over flex-wrap — a 4-knob panel is a 2x2
  // block on a narrow 8-column panel and is never allowed to wrap 3+1.
  test('4-knob panels are a 2x2 block on the desktop, never 3+1', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndStart(page);

    for (const width of [1281, 1440, 1920, 2560]) {
      expect(await shapeAt(page, width, PANELS.subuni), `SUB/UNI at ${width}px`).toEqual([2, 2]);
      expect(await shapeAt(page, width, PANELS.ampenv), `AMP ENV at ${width}px`).toEqual([2, 2]);
    }
  });

  // REQ-quad-panels-use-a-fixed-grid: FILTER ENV's five knobs take three shapes. The dice-five is the point,
  // twice over: at 1630-2560px a third knob row stood taller than every neighbour
  // and set the height of the whole faceplate row, and below 500px five across
  // packed the dials edge to edge — which the label-ink sweep cannot see, the labels
  // being one to three characters, so box clearance is asserted here directly.
  test('the 5-knob FILTER ENV panel takes each of its shapes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndStart(page);

    // Between 1281 and 1629px: A D / S R / VEL, the fifth spanning the row,
    // centred across it rather than left-ragged.
    for (const width of [1440, 1629]) {
      expect(await shapeAt(page, width, PANELS.filterenv), `FILTER ENV at ${width}px`).toEqual([2, 2, 1]);
      const vel = rowsOf(await readKnobs(page, PANELS.filterenv), PANELS.filterenv)[2]![0]!;
      const rowCentre = vel.rowLeft + vel.rowWidth / 2;
      expect(Math.abs(vel.left + vel.width / 2 - rowCentre), `${width}px: VEL centred`).toBeLessThanOrEqual(1);
    }

    // From 1630px, and below 500px: A · D / VEL / S · R. VEL sits between the
    // rows, so grouping by offsetTop reads it as a middle "row" of one.
    for (const width of [1630, 1920, 499, 420, 360]) {
      await page.setViewportSize({ width, height: 900 });
      const rows = rowsOf(await readKnobs(page, PANELS.filterenv), PANELS.filterenv);
      expect(rows.map((r) => r.map((k) => k.id)), `FILTER ENV at ${width}px`).toEqual([
        ['env.fil.attack', 'env.fil.decay'],
        ['filter.velAmount'],
        ['env.fil.sustain', 'env.fil.release'],
      ]);
      const [a, d] = rows[0]!;
      const [vel] = rows[1]!;
      const [s, r] = rows[2]!;

      const rowCentre = vel!.rowLeft + vel!.rowWidth / 2;
      expect(Math.abs(vel!.left + vel!.width / 2 - rowCentre), `${width}px: VEL centred across`).toBeLessThanOrEqual(1);
      const cornersMid = (a!.top + a!.height / 2 + s!.top + s!.height / 2) / 2;
      expect(Math.abs(vel!.top + vel!.height / 2 - cornersMid), `${width}px: VEL centred between rows`).toBeLessThanOrEqual(1);

      // The corners keep to the outer columns — nothing reaches into VEL's.
      for (const left of [a!, s!]) {
        expect(left.left + left.width, `${width}px: ${left.label} clears VEL`).toBeLessThanOrEqual(vel!.left);
      }
      for (const right of [d!, r!]) {
        expect(vel!.left + vel!.width, `${width}px: VEL clears ${right.label}`).toBeLessThanOrEqual(right.left);
      }

      // The point of the wide change: no taller than the 2x2 AMP ENV beside it.
      // On a phone AMP ENV is one row, so there is nothing to match.
      if (width < 1630) continue;
      const span = (boxes: KnobBox[]) =>
        Math.max(...boxes.map((k) => k.top + k.height)) - Math.min(...boxes.map((k) => k.top));
      const ampenv = await readKnobs(page, PANELS.ampenv);
      const filterenv = rows.flat();
      expect(Math.abs(span(filterenv) - span(ampenv)), `${width}px: FILTER ENV as tall as AMP ENV`).toBeLessThanOrEqual(1);
    }

    // The reflow: one row of five, the span undone — down to 500px.
    expect(await shapeAt(page, 1280, PANELS.filterenv)).toEqual([5]);
    expect(await shapeAt(page, 500, PANELS.filterenv)).toEqual([5]);
  });

  // REQ-filter-hex-has-three-even-shapes: FILTER is the one panel with three shapes, and the middle one is a
  // *narrower* column count than the widths either side of it.
  test('the 6-knob FILTER panel takes each of its three shapes', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await gotoAndStart(page);

    expect(await shapeAt(page, 1920, PANELS.filter), 'wide monitor: 3 across').toEqual([3, 3]);
    expect(await shapeAt(page, 1400, PANELS.filter), 'narrow desktop panel: 2 across').toEqual([2, 2, 2]);
    expect(await shapeAt(page, 820, PANELS.filter), 'widened tablet panel: 3 across').toEqual([3, 3]);

    // The thresholds themselves, from either side.
    expect(await shapeAt(page, 1629, PANELS.filter)).toEqual([2, 2, 2]);
    expect(await shapeAt(page, 1630, PANELS.filter)).toEqual([3, 3]);
    expect(await shapeAt(page, 1280, PANELS.filter)).toEqual([3, 3]);
  });

  // REQ-ultrawide-panels-are-one-row: past 2560px the panels keep growing, so every knob group spreads
  // evenly and goes to one row once a row of boxes fits — FILTER's six last.
  test('an ultrawide lays each panel on one even row', async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await gotoAndStart(page);

    /** space-evenly: equal free space either side of every knob, the row's own
     *  4px gap on top of the space between (the tablet test's measure). ±1.5px:
     *  offsetLeft rounds each edge to a whole pixel, and the difference of two
     *  rounded distances can land a pixel either side. */
    const expectSpread = (row: KnobBox[], where: string) => {
      const lead = row[0]!.left - row[0]!.rowLeft;
      const between = row[1]!.left - (row[0]!.left + row[0]!.width);
      expect(lead, `${where}: spread, not clustered`).toBeGreaterThan(4);
      expect(Math.abs(between - lead - 4), `${where}: evenly`).toBeLessThanOrEqual(1.5);
    };

    // 2560 is untouched: the 1630px shapes.
    expect(await shapeAt(page, 2560, PANELS.subuni)).toEqual([2, 2]);
    expect(await shapeAt(page, 2560, PANELS.mixer)).toEqual([2, 2]);
    expect(await shapeAt(page, 2560, PANELS.filterenv)).toEqual([2, 1, 2]);
    expect(await shapeAt(page, 2560, PANELS.filter)).toEqual([3, 3]);

    // Between the steps: everything that fits is one row; FILTER's six do not yet.
    for (const width of [2800, 3199]) {
      await page.setViewportSize({ width, height: 1440 });
      const boxes = await readKnobs(page, ALL_IDS);
      expect(shape(boxes, PANELS.subuni), `SUB/UNI at ${width}px`).toEqual([4]);
      expect(shape(boxes, PANELS.ampenv), `AMP ENV at ${width}px`).toEqual([4]);
      expect(shape(boxes, PANELS.mixer), `MIX / FEEL at ${width}px`).toEqual([4]);
      expect(shape(boxes, PANELS.filterenv), `FILTER ENV at ${width}px`).toEqual([5]);
      expect(shape(boxes, PANELS.filter), `FILTER at ${width}px`).toEqual([3, 3]);
      for (const panel of [PANELS.osc1, PANELS.osc2]) {
        expectSpread(rowsOf(boxes, panel)[0]!, `${panel[0]} at ${width}px`);
      }
    }

    for (const width of [3200, 3440, 5120]) {
      await page.setViewportSize({ width, height: 1440 });
      const boxes = await readKnobs(page, ALL_IDS);
      for (const panel of Object.values(PANELS)) {
        expect(shape(boxes, panel), `${panel[0]}'s panel at ${width}px`).toEqual([panel.length]);
      }
      for (const panel of [PANELS.osc1, PANELS.osc2]) {
        expectSpread(rowsOf(boxes, panel)[0]!, `${panel[0]} at ${width}px`);
      }
    }
  });

  // Regression (REQ-ultrawide-panels-are-one-row): the square wave's WIDTH knob was a row of its own,
  // out of reach of the one-row rule, so it stayed below OCT/TUNE/LEVEL on an ultrawide.
  test('OSC WIDTH joins its row on an ultrawide', async ({ page }) => {
    await page.setViewportSize({ width: 2800, height: 1440 });
    await gotoAndStart(page);
    const withWidth = [...['osc2.octave', 'osc2.detune', 'osc2.level'], 'osc2.pulseWidth'] as const;
    await busSet(page, 'osc2.wave', 3); // square — WIDTH shows

    const rows = rowsOf(await readKnobs(page, withWidth), withWidth);
    expect(rows.map((r) => r.length), 'OSC 2 on square at 2800px').toEqual([4]);
    const [first, second] = rows[0]!;
    const lead = first!.left - first!.rowLeft;
    expect(lead, 'spread, not clustered').toBeGreaterThan(4);
    expect(Math.abs(second!.left - (first!.left + first!.width) - lead - 4), 'evenly').toBeLessThanOrEqual(1.5);

    // Up to 2560px the break holds: WIDTH alone and centred on the line below —
    // never 3+1 — and on the narrow desktop panel it stays the last line too.
    expect(await shapeAt(page, 2560, withWidth), 'OSC 2 on square at 2560px').toEqual([3, 1]);
    const width = rowsOf(await readKnobs(page, withWidth), withWidth)[1]![0]!;
    const rowCentre = width.rowLeft + width.rowWidth / 2;
    expect(Math.abs(width.left + width.width / 2 - rowCentre), 'WIDTH centred').toBeLessThanOrEqual(1);
    expect(await shapeAt(page, 1440, withWidth), 'OSC 2 on square at 1440px').toEqual([2, 1, 1]);

    // Off square, WIDTH and its break hide together: no empty line either side.
    await busSet(page, 'osc2.wave', 2); // saw
    const osc2 = withWidth.slice(0, 3);
    const rowHeight = (id: string) => page.evaluate((i) =>
      (document.querySelector(`[data-testid="knob-${i}"]`) as HTMLElement).parentElement!.offsetHeight, id);
    for (const w of [2560, 2800]) {
      expect(await shapeAt(page, w, osc2), `OSC 2 on saw at ${w}px`).toEqual([3]);
      // The LFO's row is one line: a stranded break would make OSC 2's taller.
      // (Not OSC 1 any more — FM and RING give it a second line at every width
      // below 3200px, cross-modulation.md REQ-the-modulator-controls-live-on-osc-1.)
      expect(await rowHeight('osc2.octave'), `no empty line at ${w}px`).toBe(await rowHeight('lfo.rate'));
    }
    await expect(page.getByTestId('knob-osc2.pulseWidth')).toBeHidden();
  });

  // cross-modulation.md REQ-the-modulator-controls-live-on-osc-1: FM and RING always sit behind
  // OSC 1's break, which holds until 3200px — where six knobs (with WIDTH) first fit one row.
  test('OSC 1 keeps FM and RING on a second line until six knobs fit', async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await gotoAndStart(page);
    const osc1 = ['osc1.octave', 'osc1.detune', 'osc1.level', 'osc1.fm', 'osc1.ring'] as const;
    const square = [...osc1, 'osc1.pulseWidth'] as const;

    for (const w of [2560, 2800, 3199]) {
      expect(await shapeAt(page, w, osc1), `OSC 1 on saw at ${w}px`).toEqual([3, 2]);
    }
    expect(await shapeAt(page, 3200, osc1), 'OSC 1 on saw at 3200px').toEqual([5]);

    await busSet(page, 'osc1.wave', 3); // square — WIDTH joins FM and RING
    expect(await shapeAt(page, 2800, square), 'OSC 1 on square at 2800px').toEqual([3, 3]);
    expect(await shapeAt(page, 3200, square), 'OSC 1 on square at 3200px').toEqual([6]);
  });

  // REQ-selectors-pin-to-the-panel-edges: the wave / model selectors open the
  // panel body and the mode controls close it, so both sets line up across a
  // faceplate row. Measured against the selector's own parent — the panel body,
  // which `panelZones` fills — since panels carry no testid.
  test('selectors line up on the panel edges', async ({ page }) => {
    // MIX / FEEL's glide switch opens its body since note priority moved beside
    // the wheels (voicing.md REQ-priority-sits-beside-the-wheels).
    const TOP = ['seg-osc1.wave', 'seg-osc2.wave', 'seg-sub.wave', 'seg-glide.mode', 'seg-filter.model', 'seg-lfo.wave'];
    const BOTTOM = ['seg-osc2.sync', 'dropdown-lfo.dest'];
    const edges = (ids: string[]) => page.evaluate((wanted) => wanted.map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
      const r = el.getBoundingClientRect();
      const body = el.parentElement!.getBoundingClientRect();
      return { id, top: r.top, bottom: r.bottom, bodyTop: body.top, bodyBottom: body.bottom };
    }), ids);

    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndStart(page);

    for (const width of [1440, 820, 400]) {
      await page.setViewportSize({ width, height: 900 });
      for (const e of await edges(TOP)) {
        expect(Math.abs(e.top - e.bodyTop), `${e.id} flush with its body's top at ${width}px`).toBeLessThanOrEqual(1);
      }
      for (const e of await edges(BOTTOM)) {
        expect(Math.abs(e.bottom - e.bodyBottom), `${e.id} flush with its body's bottom at ${width}px`).toBeLessThanOrEqual(1);
      }
    }

    // At 1440px all eight panels share one grid row, so the lines are shared too.
    await page.setViewportSize({ width: 1440, height: 900 });
    const tops = (await edges(TOP)).map((e) => e.top);
    const bottoms = (await edges(BOTTOM)).map((e) => e.bottom);
    expect(Math.max(...tops) - Math.min(...tops), 'the top selectors share one line').toBeLessThanOrEqual(1);
    expect(Math.max(...bottoms) - Math.min(...bottoms), 'the bottom controls share one line').toBeLessThanOrEqual(1);

    // The pulse-rate hint lives in the knob zone, so showing it moves nothing.
    const before = (await edges(['dropdown-lfo.dest']))[0]!.bottom;
    await busSet(page, 'lfo.dest', LFO_DEST_LABELS.indexOf('pulse'));
    await expect(page.getByTestId('pulse-hint-lfo')).toBeVisible();
    const after = (await edges(['dropdown-lfo.dest']))[0]!.bottom;
    expect(Math.abs(after - before), 'the destination holds its line with the hint shown').toBeLessThanOrEqual(1);
  });

  // voicing.md REQ-priority-sits-beside-the-wheels: LST / LO / HI stands right
  // of MOD in the wheels box, its segments stacked, inside the box at every width.
  test('note priority stacks beside the wheels', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await gotoAndStart(page);
    for (const width of [1920, 1281, 400]) {
      await page.setViewportSize({ width, height: 900 });
      const m = await page.evaluate(() => {
        const r = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
        const prio = r('seg-voicing.priority');
        const box = document.querySelector('[data-testid="seg-voicing.priority"]')!.parentElement!.parentElement!.getBoundingClientRect();
        return {
          prio: { left: prio.left, right: prio.right, top: prio.top, bottom: prio.bottom },
          box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
          mod: r('strip-master.modWheel').right,
          seg: [0, 1, 2].map((i) => r(`seg-voicing.priority-${i}`)).map((q) => ({ top: q.top, bottom: q.bottom })),
        };
      });
      expect(m.prio.left, `right of MOD at ${width}px`).toBeGreaterThan(m.mod);
      expect(m.prio.right, `inside the box at ${width}px`).toBeLessThanOrEqual(m.box.right);
      expect(m.prio.bottom, `inside the box at ${width}px`).toBeLessThanOrEqual(m.box.bottom);
      expect(m.seg[1]!.top, 'LOW under LAST').toBeGreaterThanOrEqual(m.seg[0]!.bottom);
      expect(m.seg[2]!.top, 'HIGH under LOW').toBeGreaterThanOrEqual(m.seg[1]!.bottom);
    }
  });

  // REQ-selectors-never-outgrow-their-panel: swept across both tightened ranges
  // and their edges. Width is the switch's border box against the body's content
  // box — the glide switch used to spill 14px a side past MIX / FEEL's border at 1281px.
  test('no switch outgrows its panel', async ({ page }) => {
    const SWITCHES = ['seg-osc1.wave', 'seg-osc2.wave', 'seg-sub.wave', 'seg-filter.model',
      'seg-lfo.wave', 'seg-osc2.sync', 'seg-glide.mode'];
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndStart(page);
    await expect(page.getByTestId('seg-glide.mode')).toHaveText(/off\s*on\s*legato/i);

    for (const width of [360, 400, 499, 500, 820, 993, 1280, 1281, 1366, 1440, 1536, 1629, 1630, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const fits = await page.evaluate((ids) => ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
        const body = el.parentElement!;
        const cs = getComputedStyle(body);
        const inner = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { id, width: el.getBoundingClientRect().width, inner };
      }), SWITCHES);
      for (const f of fits) {
        expect(f.width, `${f.id} fits its ${f.inner}px body at ${width}px`).toBeLessThanOrEqual(f.inner + 0.5);
      }
    }
  });

  // The filter model switch shows one category's models (filter-models.md
  // REQ-the-model-switch-shows-the-category): three long names in a narrow body.
  // Fitting the body is not enough — a squeezed button keeps its label at full
  // width, so the names run together. Every registered model's category, at
  // every width: no visible segment's label overflows its button.
  test('no filter model name overflows its segment', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndStart(page);
    const models = await page.evaluate(() => (window as any).__synth.bus.def('filter.model').labels.length as number);
    for (const width of [360, 400, 499, 500, 820, 1280, 1281, 1366, 1440, 1629, 1630, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (let m = 0; m < models; m++) {
        await busSet(page, 'filter.model', m);
        const over = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLButtonElement>('[data-testid="seg-filter.model"] button')]
            .filter((b) => !b.hidden && b.scrollWidth > b.clientWidth + 0.5)
            .map((b) => `${b.textContent} ${b.scrollWidth}>${b.clientWidth}`));
        expect(over, `model ${m}'s switch at ${width}px`).toEqual([]);
      }
    }
  });
});

/**
 * REQ-a-cell-is-never-narrower-than-a-knob — a measurement, not an eyeball. A knob's label may ink wider than its
 * box (the box is a fixed `--knob-size + 8px`), so two knobs whose boxes merely
 * sit side by side can still have their *labels* touch.
 *
 * Bounding boxes are the wrong instrument here and the spec says so: the dial's
 * glow ring has a negative inset and bleeds past the box, which would report a
 * collision on every row. Ink extent is `centre ± scrollWidth / 2`.
 */
test('no knob label ever reaches its neighbour', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoAndStart(page);

  // Strict for every panel at every width. SUB / UNI is the tightest: its 4-up
  // `.quad` cell drops to a 38px box on a phone, which is why its labels are
  // five characters or fewer (REQ-sub-uni-labels-are-short).
  const widths = [360, 414, 480, 600, 768, 820, 992, 1024, 1280, 1400, 1440, 1630, 1920, 2560,
    2561, 3200, 3440, 5120];
  const collisions: string[] = [];

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await readKnobs(page, ALL_IDS);
    expect(boxes.length, `every faceplate knob is laid out at ${width}px`).toBe(ALL_IDS.length);

    for (const panel of Object.values(PANELS)) {
      for (const row of rowsOf(boxes, panel)) {
        for (let i = 1; i < row.length; i++) {
          const a = row[i - 1]!;
          const b = row[i]!;
          const gap = (b.left + b.width / 2 - b.ink / 2) - (a.left + a.width / 2 + a.ink / 2);
          if (gap >= -0.5) continue; // touching is allowed; overlapping is not

          collisions.push(`${width}px: ${a.label}/${b.label} overlap by ${(-gap).toFixed(1)}px`);
        }
      }
    }
  }

  expect(collisions).toEqual([]);
});

/**
 * REQ-fx-panels-fit-their-knob-run — the FX rack sizes its panels to their knob runs.
 *
 * The rack holds panels of unequal content (PHASER, DELAY and DUCK carry four
 * knobs, the rest three), so equal columns size every panel for the widest or
 * for none. Two failures follow. Too narrow a column wraps a knob onto a second
 * row, and the rack grew 177px -> 255px, which on a faceplate that does not
 * scroll pushed the panel below it past the fold. A floor wider than the rack
 * spills: a grid cannot wrap, so when DELAY's CHAR made a third four-knob panel
 * DUCK ran 26px past the FX bar on an iPad Pro 13" (1376px).
 *
 * Measured rather than eyeballed, for the reason REQ-a-cell-is-never-narrower-than-a-knob is: this is rendered
 * geometry, and the failure is a wrap or a spill, not a class name. `.fxPanel` carries no
 * testid, so a panel is recovered as the cell of the rack's grid (the `fx`
 * section's last child) that holds its knobs — not as a fixed ancestor, since
 * the Phaser panel nests its knobs one level deeper, in a shared-slot view
 * (fx-slot-picker.md).
 */
const RACK = {
  dist: ['fx.dist.drive', 'fx.dist.tone', 'fx.dist.mix', 'fx.dist.level'],
  wah: ['fx.wah.rate', 'fx.wah.depth', 'fx.wah.q'],
  phaser: ['fx.phaser.rate', 'fx.phaser.depth', 'fx.phaser.feedback', 'fx.phaser.mix'],
  delay: ['fx.delay.time', 'fx.delay.feedback', 'fx.delay.char', 'fx.delay.mix'],
  reverb: ['fx.reverb.size', 'fx.reverb.damp', 'fx.reverb.mix'],
  // Page 1 of five (knob-pager.md REQ-a-panel-shows-four-knobs-at-a-time): ATK is a page
  // away below 1900px, and shows from there (REQ-a-wide-rack-shows-five-in-a-row).
  duck: ['fx.duck.amount', 'fx.duck.src', 'fx.duck.vel', 'fx.duck.release'],
} as const;

test('no FX rack panel wraps its knob run', async ({ page }) => {
  await gotoAndStart(page);
  // Engaged, not bypassed: a bypassed panel hides its knobs (fx-group REQ-bypassed-group-collapses-its-knobs)
  // and would measure nothing at all.
  for (const name of Object.keys(RACK)) await busSet(page, `fx.${name}.on`, 1);

  // Both of REQ-fx-panels-fit-their-knob-run's steps from each side: 1320px is
  // the 38px-knob tier's tightest width, 1376px an iPad Pro 13" in landscape
  // (where the rack spilled 26px past its bar once DELAY had four knobs), and
  // 1409/1410px the edge of the 42px tier. 1920px is where six equal columns
  // would also have fitted, so a regression that only restores the wide case
  // still fails here.
  // 1459/1460px is the edge of the 44px tier since Dirt's LEVEL made a fourth
  // four-knob panel (1410px starts the 42px one).
  for (const width of [1320, 1376, 1409, 1410, 1440, 1459, 1460, 1600, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const rack = await page.evaluate((panels) => {
      const out: Record<string, { rows: number; top: number; width: number; right: number }> = {};
      const section = document.querySelector('[data-testid="fx"]')!;
      const barRight = section.firstElementChild!.getBoundingClientRect().right;
      for (const [name, ids] of Object.entries(panels)) {
        const knobs = (ids as readonly string[]).map((id) => {
          const el = document.querySelector(`[data-testid="knob-${id}"]`) as HTMLElement | null;
          // Named rather than left to deref as null: a renamed param should read
          // as a stale test, not as a TypeError inside page.evaluate.
          if (!el) throw new Error(`no knob-${id} on the faceplate`);
          return el;
        });
        const grid = document.querySelector('[data-testid="fx"]')!.lastElementChild!;
        const panel = [...grid.children].find((c) => c.contains(knobs[0]!))!;
        out[name] = {
          rows: new Set(knobs.map((k) => k.offsetTop)).size,
          top: Math.round(panel.getBoundingClientRect().top),
          width: Math.round(panel.getBoundingClientRect().width),
          // How far the panel ends past the FX bar: a floor that does not fit spills.
          right: panel.getBoundingClientRect().right - barRight,
        };
      }
      return out;
    }, RACK);

    for (const [name, m] of Object.entries(rack)) {
      expect(m.rows, `${name} keeps its knobs on one row at ${width}px`).toBe(1);
      expect(m.right, `${name} ends inside the FX bar at ${width}px`).toBeLessThanOrEqual(0.5);
    }
    // One panel row: the rack never stacks, so its height is one panel's.
    expect(new Set(Object.values(rack).map((m) => m.top)).size,
      `the rack is a single row of panels at ${width}px`).toBe(1);
    // The rule itself, not just its symptom: a four-knob panel is never the
    // narrower one. `1fr` is an equal share with a `min-content` floor, so the
    // floor only bites while the share is too small: at the top of the 38px tier
    // (1409px) and from ~1570px the share clears a four-knob run unaided and the
    // rack is equal-width, which is why this is `>=` everywhere and `>` only
    // where the floor is doing the work.
    for (const [wide, narrow] of [['dist', 'wah'], ['phaser', 'wah'], ['delay', 'reverb'], ['duck', 'reverb']] as const) {
      const cmp = expect(rack[wide]!.width,
        `${wide.toUpperCase()} vs ${narrow.toUpperCase()} at ${width}px`);
      if (width < 1570 && width !== 1409) cmp.toBeGreaterThan(rack[narrow]!.width);
      else cmp.toBeGreaterThanOrEqual(rack[narrow]!.width);
    }
  }
});

/**
 * REQ-the-fx-bar-joins-its-top-row: unfolded, the FX bar and the rack's top row
 * are one surface, as a tab container's bar and content are. The top row is the
 * first N grid cells, N being the column count (6 wide, 2 at <=992px), so the
 * narrow case is where a selector that squared every panel would fail. The bar
 * is the `fx` section's first child and the grid its last, as above.
 */
test('the FX bar joins its top row of panels', async ({ page }) => {
  await gotoAndStart(page);

  const measure = () => page.evaluate(() => {
    const section = document.querySelector('[data-testid="fx"]')!;
    const bar = section.firstElementChild as HTMLElement;
    const grid = section.lastElementChild as HTMLElement;
    const barCs = getComputedStyle(bar);
    return {
      collapsed: section.classList.contains('collapsed'),
      barBottom: bar.getBoundingClientRect().bottom,
      barRadius: [barCs.borderBottomLeftRadius, barCs.borderBottomRightRadius],
      panels: [...grid.children].map((p) => {
        const cs = getComputedStyle(p);
        return {
          top: p.getBoundingClientRect().top,
          bottom: p.getBoundingClientRect().bottom,
          radius: [cs.borderTopLeftRadius, cs.borderTopRightRadius],
        };
      }),
    };
  });
  const unfold = async () => {
    if ((await measure()).collapsed) await page.locator('[data-testid="fx"] > :first-child').click();
    expect((await measure()).collapsed, 'the FX section is unfolded').toBe(false);
  };

  for (const [width, cols] of [[1400, 6], [900, 2]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await unfold();
    const m = await measure();
    expect(m.panels.length, 'six rack panels').toBe(6);
    expect(m.barRadius, `the unfolded bar's bottom corners are square at ${width}px`).toEqual(['0px', '0px']);
    m.panels.forEach((p, i) => {
      if (i < cols) {
        // One shared 1px rule: the panel's top border is the bar's bottom one.
        expect(p.top, `panel ${i + 1} meets the bar at ${width}px`).toBeCloseTo(m.barBottom - 1, 0);
        expect(p.radius, `panel ${i + 1}'s top corners are square at ${width}px`).toEqual(['0px', '0px']);
      } else {
        expect(p.radius, `panel ${i + 1}'s top corners stay rounded at ${width}px`).toEqual(['6px', '6px']);
        expect(p.top - m.panels[i - cols]!.bottom, `panel ${i + 1} keeps the rack's 2px row gap`).toBeCloseTo(2, 0);
      }
    });
  }

  await page.locator('[data-testid="fx"] > :first-child').click();
  const folded = await measure();
  expect(folded.collapsed, 'the FX section is folded').toBe(true);
  expect(folded.barRadius, 'the folded bar is fully rounded').toEqual(['6px', '6px']);
});

/** The DUCK panel's knobs in order: five, so the only paged FX panel (knob-pager.md). */
const DUCK = ['amount', 'src', 'vel', 'release', 'attack'] as const;
/** Page 2 of five: the last page ends on the last knob. */
const DUCK_PAGE_2 = ['src', 'vel', 'release', 'attack'];

/**
 * The DUCK panel as laid out: which knobs show, on how many rows, whether the
 * pager shows and what it reads, how many knob boxes fit across the row (with
 * its 4px gap), and the rack's row count and spill past the FX bar.
 */
const readDuck = (page: Page) => page.evaluate((params) => {
  const knobs = params.map((p) => document.querySelector<HTMLElement>(`[data-testid="knob-fx.duck.${p}"]`)!);
  const shown = knobs.filter((k) => k.checkVisibility());
  const pager = document.querySelector<HTMLElement>('[data-testid="fxpage-fx.duck"]')!;
  const section = document.querySelector('[data-testid="fx"]')!;
  const barRight = section.firstElementChild!.getBoundingClientRect().right;
  const panels = [...section.lastElementChild!.children];
  const box = shown[0]!.offsetWidth;
  return {
    shown: shown.map((k) => k.dataset.testid!.replace('knob-fx.duck.', '')),
    rows: new Set(shown.map((k) => k.offsetTop)).size,
    pager: pager.checkVisibility(),
    readout: pager.textContent,
    perRow: Math.floor((knobs[0]!.parentElement!.clientWidth + 4) / (box + 4)),
    rackRows: new Set(panels.map((p) => Math.round(p.getBoundingClientRect().top))).size,
    spill: Math.max(...panels.map((p) => p.getBoundingClientRect().right - barRight)),
  };
}, DUCK);

/**
 * knob-pager.md REQ-a-wrapped-panel-shows-what-two-rows-hold (issue #224). Below 1320px
 * the rack's knob rows wrap. Where the DUCK panel holds three knobs a row, a
 * four-knob panel takes two rows, room for six, so all five show and the pager
 * goes; holding four or more a row, or two, it pages by four. A container query
 * decides this, so it is only real in a browser: the expected mode is read off the
 * rendered row (how many knob boxes fit across it), and the visible knobs and the
 * pager must agree with it at every width, through resizes with no reload.
 */
test('a wrapped DUCK panel shows all five knobs only where it holds three a row', async ({ page }) => {
  await gotoAndStart(page);
  await busSet(page, 'fx.duck.on', 1);
  const read = () => readDuck(page);

  const seen = new Set<number>();
  for (const width of [360, 412, 480, 600, 768, 820, 992, 1024, 1100, 1200, 1280, 1300, 1319]) {
    await page.setViewportSize({ width, height: 900 });
    const m = await read();
    seen.add(Math.min(m.perRow, 4));
    if (m.perRow === 3) {
      expect(m.shown, `all five show on two rows of three at ${width}px`).toHaveLength(5);
      expect(m.rows, `two rows at ${width}px`).toBe(2);
      expect(m.pager, `no pager at ${width}px`).toBe(false);
    } else {
      expect(m.shown, `four show at ${width}px (${m.perRow} a row)`).toHaveLength(4);
      expect(m.rows, `rows at ${width}px`).toBe(m.perRow >= 4 ? 1 : 2);
      expect(m.pager, `the pager shows at ${width}px`).toBe(true);
    }
  }
  // Every mode was crossed, so no band went untested.
  expect([...seen].sort(), 'two, three and four a row were all seen').toEqual([2, 3, 4]);

  // The page is kept across the change.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-testid="fxpage-fx.duck-next"]').click();
  // Let the 500ms slide land (REQ-a-page-turn-slides) before the next resize.
  await expect.poll(async () => (await read()).shown).toEqual(DUCK_PAGE_2);
  await page.setViewportSize({ width: 360, height: 900 });
  expect((await read()).perRow, 'three a row at 360px').toBe(3);
  expect((await read()).shown, 'all five on two rows').toHaveLength(5);
  await page.setViewportSize({ width: 1440, height: 900 });
  const back = await read();
  expect(back.readout).toBe('2/2');
  expect(back.shown).toEqual(DUCK_PAGE_2);
});

/**
 * knob-pager.md REQ-a-wide-rack-shows-five-in-a-row: from 1900px six equal rack
 * columns hold a five-knob run, so DUCK shows all five in one row with no pager,
 * and the rack stays one row inside its bar. At 1899px it pages again, on the
 * page it was on.
 */
test('a wide rack shows the DUCK panel\'s five knobs in one row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoAndStart(page);
  for (const name of ['dist', 'wah', 'phaser', 'delay', 'reverb', 'duck']) await busSet(page, `fx.${name}.on`, 1);
  await page.locator('[data-testid="fxpage-fx.duck-next"]').click();
  const read = () => readDuck(page);

  // The 500ms slide lands before any measuring (REQ-a-page-turn-slides).
  await expect.poll(async () => (await read()).shown).toEqual(DUCK_PAGE_2);

  for (const width of [1900, 1920, 2560, 3440]) {
    await page.setViewportSize({ width, height: 900 });
    const m = await read();
    expect(m.shown, `all five show at ${width}px`).toEqual([...DUCK]);
    expect(m.rows, `one row at ${width}px`).toBe(1);
    expect(m.pager, `no pager at ${width}px`).toBe(false);
    expect(m.rackRows, `the rack is one row at ${width}px`).toBe(1);
    expect(m.spill, `the rack ends inside the FX bar at ${width}px`).toBeLessThanOrEqual(0.5);
  }

  await page.setViewportSize({ width: 1899, height: 900 });
  const m = await read();
  expect(m.pager, 'the pager is back at 1899px').toBe(true);
  expect(m.readout).toBe('2/2');
  expect(m.shown).toEqual(DUCK_PAGE_2);
});
