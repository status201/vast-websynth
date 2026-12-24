import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildKitPicker } from '../../src/ui/panels/drum-kit-picker';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { DrumKits } from '../../src/state/drum-kit-store';
import { DRUM_KITS, KIT_CUSTOM, applyKit, captureKit } from '../../src/state/drum-kits';
import { UiBridge } from '../../src/ui/ui-bridge';
import type { KitManagerOptions } from '../../src/ui/components/kit-manager-modal';
import { installLocalStorageMock } from '../storage-mock';

/** The Drums tab's kit controls (specs/features/drum-kits.md). */
const openKitManagerModal = vi.hoisted(() => vi.fn());
vi.mock('../../src/ui/components/kit-manager-modal', () => ({ openKitManagerModal }));

const byId = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const toggle = (): HTMLElement => byId('drum-kit').querySelector('button')!;
const shown = (): string => toggle().textContent!.trim();
const options = (): HTMLElement[] => {
  toggle().click();
  const els = [...byId('drum-kit').querySelectorAll<HTMLElement>('button')].slice(1);
  return els;
};
const pick = (name: string): void => options().find((o) => o.textContent === name)!.click();
const undo = (): HTMLElement | undefined =>
  [...(byId('kit-toast')?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Undo');

let bus: ParamBus;
let bridge: UiBridge;
function mount(): void {
  document.body.append(...buildKitPicker(bus, bridge));
}
/** The options the manager was last opened with. */
async function manager(): Promise<KitManagerOptions> {
  openKitManagerModal.mockClear();
  byId('drum-kits-open').click();
  await vi.waitFor(() => expect(openKitManagerModal).toHaveBeenCalled());
  return openKitManagerModal.mock.calls[0]![0] as KitManagerOptions;
}

beforeEach(() => {
  installLocalStorageMock();
  document.body.innerHTML = '';
  bus = new ParamBus();
  registerDefaults(bus);
  bridge = new UiBridge();
  // A kit of the player's: the 808 with a reverb.
  applyKit(bus, '808');
  bus.set('fx.drum.reverb.mix', 0.4);
  DrumKits.save('Dub', captureKit(bus));
  bus.resetDefaults();
});
afterEach(() => { document.body.innerHTML = ''; });

describe('the KIT picker', () => {
  it('lists saved kits first, then the factory ones, then Custom', () => {
    DrumKits.save('7', {});
    DrumKits.save('A kit', {});
    DrumKits.save('10', {});
    mount();
    expect(options().map((o) => o.textContent)).toEqual(['7', '10', 'A kit', 'Dub', ...Object.keys(DRUM_KITS), KIT_CUSTOM]);
  });

  it('names what is set: an edit, a turn back, a bulk load (REQ-the-picker-names-what-is-set)', () => {
    mount();
    pick('Dub');
    expect(shown()).toBe('Dub');
    const tone = bus.get('drum.t1.tone');
    bus.set('drum.t1.tone', tone + 0.1);
    expect(shown()).toBe(KIT_CUSTOM);
    bus.set('drum.t1.tone', tone);
    expect(shown()).toBe('Dub');
    bus.restore({ 'drum.t1.tone': tone + 0.1 });
    expect(shown()).toBe(KIT_CUSTOM);
    bus.resetDefaults();
    expect(shown()).toBe('Default');
  });

  it('keeps the shown kit when another is the same', () => {
    bus.set('drum.t0.tune', 1);
    DrumKits.save('A twin', captureKit(bus));
    DrumKits.save('B twin', captureKit(bus));
    mount();
    expect(shown()).toBe('A twin');
    pick('B twin');
    expect(shown()).toBe('B twin');
  });

  it('a motion lane does not rename the kit', () => {
    mount();
    bus.hold('motion', 'drum.t0.tune', 9);
    expect(shown()).toBe('Default');
  });

  it('a saved kit can be undone, until a load (REQ-picking-a-saved-kit-can-be-undone)', () => {
    mount();
    bus.set('fx.drum.delay.mix', 0.3);
    const before = captureKit(bus);
    pick('Dub');
    expect(bus.get('fx.drum.reverb.mix')).toBeCloseTo(0.4);
    expect(bus.get('fx.drum.delay.mix')).toBe(bus.def('fx.drum.delay.mix')!.default);
    undo()!.click();
    expect(captureKit(bus)).toEqual(before);

    pick('Dub');
    expect(undo()).toBeDefined();
    bus.restore({ 'transport.bpm': 90 });
    expect(undo()).toBeUndefined();
  });

  it('a factory kit offers no Undo and leaves the drum FX', () => {
    mount();
    bus.set('fx.drum.reverb.mix', 0.6);
    pick('909');
    expect(bus.get('fx.drum.reverb.mix')).toBeCloseTo(0.6);
    expect(undo()).toBeUndefined();
  });
});

describe('Kits…', () => {
  it('knows the kit the sound came from, until something replaces it (REQ-saving-over-another-kit-asks)', async () => {
    mount();
    expect((await manager()).started).toBeNull();
    pick('Dub');
    bus.set('drum.t1.tone', 0.9); // an edit of it is still from it
    expect((await manager()).started).toBe('Dub');
    pick('808');
    expect((await manager()).started).toBeNull();
    pick('Dub');
    byId('drum-randomize').click();
    expect((await manager()).started).toBeNull();
    pick('Dub');
    bus.restore({ 'transport.bpm': 90 });
    expect((await manager()).started).toBeNull();
  });

  it('shows a kit just saved, and forgets one deleted', async () => {
    mount();
    const opts = await manager();
    bus.set('drum.t0.tune', 4);
    DrumKits.save('New', captureKit(bus));
    opts.onSaved('New');
    opts.onKitsChanged();
    expect(shown()).toBe('New');
    expect((await manager()).started).toBe('New');
    DrumKits.remove('New');
    opts.onKitsChanged();
    expect(shown()).toBe(KIT_CUSTOM);
    expect((await manager()).started).toBeNull();
  });

  it('takes a kit file from the window or a paste (REQ-every-door-knows-a-kit-file)', async () => {
    mount();
    openKitManagerModal.mockClear();
    const parse = { ok: true as const, name: 'x', kits: {} };
    bridge.openKitImport(parse);
    await vi.waitFor(() => expect(openKitManagerModal).toHaveBeenCalled());
    expect(openKitManagerModal.mock.calls[0]![0].initialImport).toBe(parse);
  });
});
