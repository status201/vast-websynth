import type { ParamBus } from '../../state/params';
import { Dropdown } from './dropdown';
import { Segmented } from './segmented';

/** A named group of a discrete param's values, in switch order. UI-only: no file stores one. */
export interface ParamFamily {
  readonly name: string;
  readonly members: readonly number[];
}

/**
 * A panel title that is a family dropdown: `legend` over the current family. The
 * param alone decides which one shows, so a preset load moves it. Picking a family
 * selects the value last used in it this session, or its first. FILTER's
 * (filter-models.md REQ-the-filter-title-is-the-category-dropdown) and the
 * oscillators' (custom-waves.md REQ-the-osc-title-is-the-family-dropdown).
 */
export function familyTitle(
  bus: ParamBus, paramId: string, families: readonly ParamFamily[], legend: string, testId: string,
): HTMLElement {
  const dd = new Dropdown(families.map((f) => f.name), undefined, { legend });
  dd.el.dataset.testid = testId;

  // Session UI state only — never saved.
  const lastUsed = new Map<string, number>();
  let current = '';

  dd.onChange((name) => {
    if (name === current) return;
    const f = families.find((x) => x.name === name);
    if (f) bus.set(paramId, lastUsed.get(name) ?? f.members[0]!);
  });

  bus.subscribe(paramId, (v) => {
    const i = Math.round(v);
    const f = families.find((x) => x.members.includes(i));
    if (!f) return;
    lastUsed.set(f.name, i);
    current = f.name;
    dd.setValue(f.name);
  });
  return dd.el;
}

/**
 * The switch under it: the current family's values as segments, a lone one as a
 * static label. Built over every label, so each segment keeps its index testid.
 */
export function familySwitch(
  bus: ParamBus, paramId: string, families: readonly ParamFamily[], labels: string[], icons?: string[],
): Segmented {
  const seg = new Segmented(bus, paramId, labels, icons);
  bus.subscribe(paramId, (v) => {
    const i = Math.round(v);
    seg.showOnly(families.find((f) => f.members.includes(i))?.members ?? null);
  });
  return seg;
}
