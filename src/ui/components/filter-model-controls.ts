import type { ParamBus } from '../../state/params';
import { familySwitch, familyTitle, type ParamFamily } from './family-picker';
import type { Knob } from './knob';
import { faceOf, offeredCategories, type FilterKnobId } from '../filter-model-faces';
import panelStyles from '../styles/panel.module.css';

/**
 * The FILTER panel's model controls (filter-models.md): the category dropdown
 * that is the panel's title, the in-category model switch, and the per-model
 * knob faces. Everything is derived from `filter.model`, so a preset or song load
 * repaints all three; the title and switch are the shared `family-picker`.
 */

/** The registered model labels (`FILTER_MODEL_LABELS`), read off the param so the UI follows the registry. */
function modelLabels(bus: ParamBus): string[] {
  return bus.def('filter.model')!.labels!;
}

/** How many models are registered. */
function registeredCount(bus: ParamBus): number {
  return modelLabels(bus).length;
}

/** The categories as the shared family picker takes them. */
function families(bus: ParamBus): ParamFamily[] {
  return offeredCategories(registeredCount(bus)).map((c) => ({ name: c.name, members: c.models }));
}

/** The title: a `FILTER` legend over the current category (REQ-the-filter-title-is-the-category-dropdown). */
export function filterCategoryTitle(bus: ParamBus): HTMLElement {
  return familyTitle(bus, 'filter.model', families(bus), 'FILTER', 'dropdown-filter.category');
}

/** The current category's models as segments (REQ-the-model-switch-shows-the-category). */
export function filterModelSwitch(bus: ParamBus): HTMLElement {
  const seg = familySwitch(bus, 'filter.model', families(bus), modelLabels(bus));
  // Three model names in one switch: the narrow-body ranges tighten it further
  // than the other switches (responsive-synth-panels.md REQ-selectors-never-outgrow-their-panel).
  seg.el.classList.add(panelStyles.dense!);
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
