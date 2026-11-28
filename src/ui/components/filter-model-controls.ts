import type { ParamBus } from '../../state/params';
import { Dropdown } from './dropdown';
import { Segmented } from './segmented';
import type { Knob } from './knob';
import { categoryOf, faceOf, offeredCategories, type FilterKnobId } from '../filter-model-faces';
import panelStyles from '../styles/panel.module.css';

/**
 * The FILTER panel's model controls (filter-models.md): the category dropdown
 * that is the panel's title, the in-category model switch, and the per-model
 * knob faces. Everything is derived from `filter.model`, so a preset or song load
 * repaints all three with no state of their own beyond the session's memory of
 * the last model used per category.
 */

/** The registered model labels (`FILTER_MODEL_LABELS`), read off the param so the UI follows the registry. */
function modelLabels(bus: ParamBus): string[] {
  return bus.def('filter.model')!.labels!;
}

/** How many models are registered. */
function registeredCount(bus: ParamBus): number {
  return modelLabels(bus).length;
}

/**
 * The title: a `FILTER` legend over the current category, opening the category
 * list (REQ-the-filter-title-is-the-category-dropdown). Picking a category
 * selects the model last used in it this session, or its first.
 */
export function filterCategoryTitle(bus: ParamBus): HTMLElement {
  const offered = offeredCategories(registeredCount(bus));
  const dd = new Dropdown(offered.map((c) => c.name), undefined, { legend: 'FILTER' });
  dd.el.dataset.testid = 'dropdown-filter.category';

  // Session UI state only — never saved (REQ-the-filter-title-is-the-category-dropdown).
  const lastUsed = new Map<string, number>();
  let current = '';

  dd.onChange((name) => {
    if (name === current) return;
    const cat = offered.find((c) => c.name === name);
    if (!cat) return;
    bus.set('filter.model', lastUsed.get(name) ?? cat.models[0]!);
  });

  bus.subscribe('filter.model', (v) => {
    const m = Math.round(v);
    const cat = categoryOf(m);
    if (!cat) return;
    lastUsed.set(cat.name, m);
    current = cat.name;
    dd.setValue(cat.name);
  });
  return dd.el;
}

/**
 * The model switch: the current category's models as segments, a lone model as a
 * static label in the same slot (REQ-the-model-switch-shows-the-category). Built
 * over every label, so each segment keeps its model-index testid.
 */
export function filterModelSwitch(bus: ParamBus): HTMLElement {
  const seg = new Segmented(bus, 'filter.model', modelLabels(bus));
  // Three model names in one switch: the narrow-body ranges tighten it further
  // than the other switches (responsive-synth-panels.md REQ-selectors-never-outgrow-their-panel).
  seg.el.classList.add(panelStyles.dense!);
  const offered = offeredCategories(registeredCount(bus));
  bus.subscribe('filter.model', (v) => {
    const name = categoryOf(Math.round(v))?.name;
    const cat = offered.find((c) => c.name === name);
    seg.showOnly(cat ? cat.models : null);
  });
  return seg.el;
}

/**
 * Re-face the FILTER knobs on every model change (REQ-each-model-has-a-knob-face):
 * each knob's label and readout as the model reads it, dimmed where the model
 * ignores it. Knobs are picked by param, never by position.
 */
export function applyFilterFaces(bus: ParamBus, knobs: readonly Knob[]): void {
  bus.subscribe('filter.model', (v) => {
    const m = Math.round(v);
    for (const k of knobs) {
      const face = faceOf(m, k.paramId as FilterKnobId);
      k.setFace({ label: face.label, format: face.format });
      k.setDisabled(face.unused === true);
    }
  });
}
