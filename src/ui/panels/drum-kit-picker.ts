/**
 * The kit controls that lead the Drums tab's sound-design row: the KIT picker, Random
 * and Kits… (drum-kits.md REQ-kit-controls-sit-below-the-grid). The picker's name is
 * derived from the bus, never stored; all it remembers is which saved kit the player
 * started from, so saving over that one need not ask.
 */
import type { ParamBus } from '../../state/params';
import {
  DRUM_KITS, KIT_CUSTOM, applyKitValues, captureKit, factoryKitValues, isKitParam, matchKit, randomizeKit,
  savedKitValues, type NamedKit,
} from '../../state/drum-kits';
import { DrumKits } from '../../state/drum-kit-store';
import type { KitsParse } from '../../state/drum-kit-file';
import type { KitManagerOptions } from '../components/kit-manager-modal';
import type { UiBridge } from '../ui-bridge';
import { aiPromptRoutes, createAiPromptOpener } from '../components/ai-prompt';
import { createButton } from '../components/button';
import { Dropdown } from '../components/dropdown';
import { loadSurface } from '../components/lazy-load-toast';
import { showToast, type ToastHandle } from '../components/toast';
import { UI_ICONS } from '../components/ui-icons';
import styles from '../styles/drum.module.css';

/** The manager loads on the click, or on the kit file, that opens it (REQ-one-door-for-kits). */
async function openManager(opts: () => KitManagerOptions): Promise<void> {
  const m = await loadSurface(
    'the drum kits', () => import('../components/kit-manager-modal'), () => void openManager(opts));
  m?.openKitManagerModal(opts());
}

export function buildKitPicker(bus: ParamBus, bridge: UiBridge): HTMLElement[] {
  const label = document.createElement('span');
  label.className = styles.kitLabel!;
  label.textContent = 'KIT';

  const factoryNames = Object.keys(DRUM_KITS);
  const factory: NamedKit[] = factoryNames.map((name) => ({ name, values: factoryKitValues(bus, name)! }));
  /** Every kit in the picker's order. Rebuilt when the saved ones change, so a knob drag reads no storage. */
  let kits: NamedKit[] = [];
  /** The saved kit last picked or saved, while nothing replaced it (REQ-saving-over-another-kit-asks). */
  let started: string | null = null;
  let undoToast: ToastHandle | null = null;

  const picker = new Dropdown(factoryNames);
  picker.el.dataset.testid = 'drum-kit';
  picker.setDisabledOptions([KIT_CUSTOM]);
  let shown = '';

  /** Name what is set now, the shown kit first (REQ-the-picker-names-what-is-set). */
  function refresh(): void {
    const current = kits.find((k) => k.name === shown);
    shown = matchKit(bus, current ? [current, ...kits] : kits);
    picker.setValue(shown);
  }

  /** Re-read the saved kits (REQ-saved-kits-lead-the-list). */
  function reload(): void {
    // Over the list, not over a map of kits: an object puts a kit named "7" first.
    const saved = DrumKits.list().flatMap((name) => {
      const kit = DrumKits.load(name);
      return kit ? [{ name, values: savedKitValues(bus, kit) }] : [];
    });
    kits = [...saved, ...factory];
    if (!saved.some((k) => k.name === started)) started = null;
    picker.setOptions([...kits.map((k) => k.name), KIT_CUSTOM], { dividerAfter: saved.length });
    refresh();
  }

  // Writing a whole kit is one change to name, not one per param.
  let writing = false;
  function write(fn: () => void): void {
    writing = true;
    try { fn(); } finally { writing = false; }
    refresh();
  }

  function pick(name: string): void {
    const kit = kits.find((k) => k.name === name);
    if (!kit) return;
    undoToast?.dismiss();
    shown = name;
    if (factory.includes(kit)) {
      started = null;
      write(() => applyKitValues(bus, kit.values));
      return;
    }
    const before = { values: captureKit(bus), started };
    started = name;
    write(() => applyKitValues(bus, kit.values));
    // It also replaced the song's drum FX (REQ-picking-a-saved-kit-can-be-undone).
    undoToast = showToast({
      message: `Drum kit "${name}" set, with its drum FX`,
      actionLabel: 'Undo',
      onAction: () => {
        started = before.started;
        write(() => applyKitValues(bus, before.values));
      },
      testId: 'kit-toast',
    });
  }

  picker.onChange(pick);
  bus.onChange((id) => { if (!writing && isKitParam(id)) refresh(); });
  bus.onBulkApply(() => {
    undoToast?.dismiss();
    undoToast = null;
    started = null;
    refresh();
  });

  const random = createButton({
    label: 'Random',
    iconBefore: UI_ICONS.dice,
    testId: 'drum-randomize',
    onClick: () => {
      started = null;
      write(() => randomizeKit(bus));
    },
  });

  const openAiPrompt = createAiPromptOpener('kit', bus, aiPromptRoutes(bridge));
  const open = (initialImport?: KitsParse): void => void openManager(() => ({
    bus,
    started,
    onSaved: (name) => {
      started = name;
      shown = name;
    },
    onKitsChanged: reload,
    openAiPrompt,
    ...(initialImport ? { initialImport } : {}),
  }));
  const manage = createButton({
    label: 'Kits…',
    title: 'Drum kits — save, export, import, AI prompt, delete',
    testId: 'drum-kits-open',
    onClick: () => open(),
  });
  // A dropped or pasted kit file (REQ-every-door-knows-a-kit-file).
  bridge.openKitImport = open;

  reload();
  return [label, picker.el, random, manage];
}
