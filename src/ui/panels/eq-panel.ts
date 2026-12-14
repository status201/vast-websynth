import type { ParamBus } from '../../state/params';
import type { StudioApi } from '../studio-api';
import { readEqSettings, eqIsFlat, eqCurveParamIds } from '../../state/eq';
import { outputOffsetDb } from '../../state/master-level';
import {
  EQ_PRESET_CUSTOM, applyEqPreset, eqPresetNames, matchEqPreset, resetEq,
} from '../../state/eq-presets';
import { TabContainer } from '../components/tabs';
import { Switch } from '../components/switch';
import { Knob } from '../components/knob';
import { Dropdown } from '../components/dropdown';
import { createButton } from '../components/button';
import type { EqGraph } from '../components/eq-graph';
import type { VuMeter } from '../components/vu-meter';
import { loadSurface } from '../components/lazy-load-toast';
import type { MachineState } from '../machine-status';
import styles from '../styles/eq.module.css';

/**
 * The EQUALIZER section — `specs/features/equalizer.md`.
 *
 * `EQUALIZER  ●SEQUENCER  ●DRUM MACHINE  ●SAMPLER`, folded by default, one
 * drawable EQ per lane. Almost nothing here is new machinery: `TabContainer`
 * already owns the fold, the persistence key, the LED-before-label and the
 * expand-then-activate click, so this is mostly a wiring file.
 *
 * The one thing worth reading twice is the LED (equalizer.md REQ-the-eq-tab-led-only-indicates). It is **inert** — the
 * component gives it `pointer-events: none` so a tab click always navigates —
 * and the real on/off is the `Switch` inside each page. It carries three states,
 * not two: `muted` means *engaged but flat*, which is otherwise invisible state
 * and so forbidden by ADR-014 law 5.
 */

interface Lane {
  /** TabContainer id. `eq-`-prefixed so `tab-<id>` cannot shadow the pattern
   *  row's `tab-seq` / `tab-drums` / `tab-sampler` (equalizer.md REQ-eq-tab-ids-are-namespaced, testids.md REQ-a-catalogue-id-is-not-renamed-alone). */
  id: string;
  /** Tab label. `.tab` uppercases it, so this is the one place it is title-case. */
  label: string;
  /** Param prefix. */
  prefix: string;
  /** Testid suffix. */
  key: string;
}

const LANES: readonly Lane[] = [
  { id: 'eq-seq', label: 'Sequencer', prefix: 'fx.eq', key: 'seq' },
  { id: 'eq-drums', label: 'Drum Machine', prefix: 'fx.drum.eq', key: 'drums' },
  { id: 'eq-sampler', label: 'Sampler', prefix: 'fx.sampler.eq', key: 'sampler' },
];

export interface EqPanel {
  el: HTMLElement;
  tabs: TabContainer;
  destroy(): void;
}

export function buildEqPanel(bus: ParamBus, engine: StudioApi): EqPanel {
  const disposers: Array<() => void> = [];
  const graphs = new Map<string, EqGraph>();
  /** Each page's graph box until the graphs land (REQ-the-graph-loads-on-first-unfold). */
  const slots = new Map<string, HTMLElement>();
  /** Each page's meter box; the one meter moves into the shown page's (vu-meter.md REQ-the-meter-sits-under-the-dock). */
  const vuSlots = new Map<string, HTMLElement>();
  let meter: VuMeter | null = null;

  const pages = LANES.map((lane) => ({
    id: lane.id,
    label: lane.label,
    indicator: true,
    content: buildLanePage(bus, lane, disposers, slots, vuSlots),
  }));

  const tabs = new TabContainer(pages, LANES[0]!.id, {
    title: { text: 'Equalizer', icon: 'sliders' },
    // Cancels the shell's own horizontal padding, so the graph can reach the
    // same x as the scope canvas above it (equalizer.md REQ-the-eq-page-mirrors-the-scope-row).
    pageClass: styles.pageShell!,
    collapsibleStoreKey: 'websynth.ui.collapsed.eq',
    // Unconditionally, unlike the pattern row's `isCompact`: this is a tool you
    // reach for, not a surface you live in (equalizer.md REQ-the-eq-section-is-a-folded-tab-container).
    collapsedByDefault: () => true,
  });
  tabs.el.dataset.testid = 'eq-section';

  // The lamp per lane. Recomputed from the two things that can change it — the
  // on/off and the curve — so "on but flat" can never be reported as "shaping".
  for (const lane of LANES) {
    const paint = (): void => {
      tabs.setIndicator(lane.id, eqState(bus, lane.prefix));
    };
    disposers.push(bus.subscribe(`${lane.prefix}.on`, paint));
    for (const id of eqCurveParamIds(lane.prefix)) disposers.push(bus.subscribe(id, paint));
  }

  // Off-screen means off-duty, and a fold counts as off screen
  // (runtime-performance REQ-no-work-for-offscreen-dom). `onViewChange` fires on both a tab switch and a
  // collapse, which is exactly the pair that decides this.
  //
  // The graphs themselves wait for the first lane to be shown
  // (REQ-the-graph-loads-on-first-unfold), then come in for all three at once —
  // with the level meter (vu-meter.md REQ-the-meter-loads-with-the-graphs).
  let loading = false;
  let destroyed = false;
  const loadGraphs = async (): Promise<void> => {
    if (loading || graphs.size) return;
    loading = true;
    const m = await loadSurface(
      'the equalizer graph',
      () => Promise.all([import('../components/eq-graph'), import('../components/vu-meter')]),
      () => void loadGraphs(),
    );
    loading = false;
    if (!m || destroyed || graphs.size) return;
    const [g, v] = m;
    for (const lane of LANES) {
      const graph = new g.EqGraph({
        bus,
        prefix: lane.prefix,
        lane: lane.key,
        // The response of a digital filter depends on the sample rate, so the
        // drawing must use the real one or it would disagree with the audio near
        // the top of the axis. `ctx` is already on StudioApi — no new member.
        sampleRate: engine.ctx.sampleRate,
        // Into the box the page already holds, so an info badge anchored on it keeps it.
        host: slots.get(lane.id),
      });
      graphs.set(lane.id, graph);
    }
    slots.clear();
    const vu = new v.VuMeter({ left: engine.analyserL, right: engine.analyserR });
    vu.el.classList.add(styles.vu!);
    meter = vu;
    // It reads the output, not the mix it taps (vu-meter.md REQ-the-meter-reads-the-output).
    const offset = (): void => vu.setOffsetDb(outputOffsetDb(bus.get('master.volume'), bus.get('master.expression')));
    const ceiling = (): void => vu.setCeiling(v.limitingStartsDb(
      bus.get('fx.master.limit.on') >= 0.5,
      bus.get('fx.master.limit.ceiling'),
      bus.get('fx.master.limit.drive'),
    ));
    disposers.push(
      bus.subscribe('master.volume', offset),
      bus.subscribe('master.expression', offset),
      bus.subscribe('fx.master.limit.on', ceiling),
      bus.subscribe('fx.master.limit.ceiling', ceiling),
      bus.subscribe('fx.master.limit.drive', ceiling),
    );
    syncVisibility();
  };
  const syncVisibility = (): void => {
    if (!graphs.size) {
      if (LANES.some((lane) => tabs.isVisible(lane.id))) void loadGraphs();
      return;
    }
    for (const lane of LANES) graphs.get(lane.id)?.setVisible(tabs.isVisible(lane.id));
    if (meter) {
      const shown = LANES.find((lane) => tabs.isVisible(lane.id));
      const box = shown && vuSlots.get(shown.id);
      if (box && meter.el.parentElement !== box) box.appendChild(meter.el);
      meter.setVisible(!!shown);
    }
  };
  disposers.push(tabs.onViewChange(syncVisibility));
  syncVisibility();

  return {
    el: tabs.el,
    tabs,
    destroy(): void {
      destroyed = true;
      for (const d of disposers) d();
      disposers.length = 0;
      for (const g of graphs.values()) g.destroy();
      graphs.clear();
      meter?.destroy();
      meter = null;
    },
  };
}

/** The lamp's three states (equalizer.md REQ-the-eq-tab-led-only-indicates). */
function eqState(bus: ParamBus, prefix: string): MachineState {
  if (bus.get(`${prefix}.on`) < 0.5) return 'off';
  return eqIsFlat(readEqSettings(bus, prefix)) ? 'muted' : 'on';
}

function buildLanePage(
  bus: ParamBus,
  lane: Lane,
  disposers: Array<() => void>,
  slots: Map<string, HTMLElement>,
  vuSlots: Map<string, HTMLElement>,
): HTMLElement {
  // The page IS the grid (equalizer.md REQ-the-eq-page-mirrors-the-scope-row): one gutter-wide column of controls, the
  // graph, and the meter — the wheels, the scope and the dock one row up.
  const page = document.createElement('div');
  page.className = styles.page!;

  const controls = document.createElement('div');
  controls.className = styles.controls!;

  // ON and RESET share the top row; together they just fit the column.
  const switchRow = document.createElement('div');
  switchRow.className = styles.switchRow!;
  // The only control that switches the EQ on or off (equalizer.md REQ-the-eq-tab-led-only-indicates). Every control
  // built here registers its own teardown, so `destroy()` is the whole truth
  // rather than most of it — `Dropdown` in particular holds *document*-level
  // click and keydown listeners for its whole life, not just while open.
  const onSwitch = new Switch(bus, `${lane.prefix}.on`, 'on');
  disposers.push(() => onSwitch.destroy());
  switchRow.appendChild(onSwitch.el);

  const presetWrap = document.createElement('div');
  presetWrap.className = styles.presetWrap!;
  // `Custom` is a *report*, never a choice: it appears in the list only while it
  // is what the curve is, and `setDisabledOptions` renders it unpickable
  // (dropdown.md REQ-an-option-can-be-unselectable). Picking it would have to mean something, and there is
  // nothing for it to mean.
  const preset = new Dropdown([...eqPresetNames(), EQ_PRESET_CUSTOM], eqPresetNames()[0]);
  preset.setDisabledOptions([EQ_PRESET_CUSTOM]);
  preset.el.dataset.testid = `eq-preset-${lane.key}`;
  preset.onChange((name) => applyEqPreset(bus, lane.prefix, name));
  disposers.push(() => preset.destroy());
  presetWrap.appendChild(preset.el);

  const reset = createButton({
    label: 'Reset',
    title: 'Flatten this EQ — leaves it switched on or off as it is',
    testId: `eq-reset-${lane.key}`,
    onClick: () => resetEq(bus, lane.prefix),
  });
  switchRow.appendChild(reset);

  controls.appendChild(switchRow);
  controls.appendChild(presetWrap);

  // The graph's box, with its class and testid; the graph builds into it when it
  // loads (REQ-the-graph-loads-on-first-unfold), so the page keeps its shape meanwhile.
  const graphSlot = document.createElement('div');
  graphSlot.className = styles.graphWrap!;
  graphSlot.dataset.testid = `eq-graph-${lane.key}`;
  slots.set(lane.id, graphSlot);

  // HP · LP · Q side by side, where the three wheels sit in the row above.
  // Size 28 is not a taste call: three knob roots (`knob-size + 8`) plus two
  // 2px gaps must fit the column's ~112px of usable width.
  //
  // The third knob is labelled Q but bound to `.width` (equalizer.md REQ-one-q-knob-over-the-bands): the value IS
  // the peaking Q, so up means narrower, and "WIDTH" said that backwards. The id
  // stays because every saved song and preset already names it.
  const knobs = document.createElement('div');
  knobs.className = styles.knobs!;
  // The row, not a knob, anchors the info badge: one topic speaks for all three
  // (info-badges.md REQ-the-equalizer-carries-seven-badges), and it must be per lane because only the visible
  // page's anchor has a box.
  knobs.dataset.help = `eq.knobs.${lane.key}`;
  for (const [suffix, label] of [['hp', 'HP'], ['lp', 'LP'], ['width', 'Q']] as const) {
    const knob = new Knob({ bus, paramId: `${lane.prefix}.${suffix}`, label, size: 28 });
    disposers.push(() => knob.destroy());
    knobs.appendChild(knob.el);
  }
  controls.appendChild(knobs);

  // The meter's box, under the dock (vu-meter.md REQ-the-meter-sits-under-the-dock).
  const vuSlot = document.createElement('div');
  vuSlot.className = styles.vuWrap!;
  vuSlot.dataset.testid = `eq-vu-${lane.key}`;
  vuSlots.set(lane.id, vuSlot);

  page.appendChild(controls);
  page.appendChild(graphSlot);
  page.appendChild(vuSlot);

  // Keep the dropdown honest: the moment the curve stops being the named shape
  // it says so, rather than naming a shape that is no longer on screen
  // (ADR-014 law 5 — the scratch presets' rule).
  const syncPreset = (): void => {
    preset.setValue(matchEqPreset(readEqSettings(bus, lane.prefix)));
  };
  for (const id of eqCurveParamIds(lane.prefix)) {
    disposers.push(bus.subscribe(id, syncPreset));
  }

  return page;
}
