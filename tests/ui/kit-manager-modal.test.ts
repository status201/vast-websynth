import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openKitManagerModal, type KitManagerOptions } from '../../src/ui/components/kit-manager-modal';
import { buildKitsFile, parseKitsPayload } from '../../src/state/drum-kit-file';
import { DrumKits } from '../../src/state/drum-kit-store';
import { captureKit } from '../../src/state/drum-kits';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { installLocalStorageMock } from '../storage-mock';

/** The drum-kit manager (specs/features/drum-kits.md); its shared steps are preset-manager-modal.test.ts's. */
const downloadJson = vi.hoisted(() => vi.fn());
vi.mock('../../src/utils/download', async (orig) => ({
  ...await orig<typeof import('../../src/utils/download')>(), downloadJson,
}));

const byId = <T extends HTMLElement = HTMLButtonElement>(id: string): T | null =>
  document.querySelector<T>(`[data-testid="${id}"]`);
const until = <T extends HTMLElement = HTMLButtonElement>(id: string): Promise<T> => vi.waitFor(() => {
  const el = byId<T>(id);
  expect(el).not.toBeNull();
  return el!;
});

let bus: ParamBus;
let onSaved: ReturnType<typeof vi.fn<(name: string) => void>>;
let onKitsChanged: ReturnType<typeof vi.fn<() => void>>;
const open = (over: Partial<KitManagerOptions> = {}): void =>
  openKitManagerModal({ bus, started: null, onSaved, onKitsChanged, openAiPrompt: vi.fn(), ...over });

/** Press Save and confirm `name`. */
async function save(name: string): Promise<void> {
  byId('kit-mgr-save')!.click();
  (await until<HTMLInputElement>('dialog-input')).value = name;
  byId('dialog-confirm')!.click();
  await vi.waitFor(() => expect(byId('dialog-input')).toBeNull());
}

beforeEach(() => {
  installLocalStorageMock();
  document.body.innerHTML = '';
  downloadJson.mockClear();
  bus = new ParamBus();
  registerDefaults(bus);
  onSaved = vi.fn<(name: string) => void>();
  onKitsChanged = vi.fn<() => void>();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('saving a kit', () => {
  it('stores what is set, and says the name it got (REQ-a-saved-kit-never-takes-a-factory-name)', async () => {
    open();
    bus.set('drum.t0.tune', 4);
    await save('808');
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith('808 2'));
    expect(DrumKits.load('808 2')!['drum.t0.tune']).toBe(4);
    expect(byId('kit-toast')!.textContent).toContain('808 2');
    expect(onKitsChanged).toHaveBeenCalled();
  });

  it('asks before it replaces another kit, not the one started from (REQ-saving-over-another-kit-asks)', async () => {
    DrumKits.save('Mine', { 'drum.t0.tune': 1 });
    DrumKits.save('Other', { 'drum.t0.tune': 2 });
    bus.set('drum.t0.tune', 4);
    open({ started: 'Mine' });
    await save('Mine');
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith('Mine'));
    expect(DrumKits.load('Mine')!['drum.t0.tune']).toBe(4);

    await save('Other');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Replace your saved kit?'));
    byId('dialog-cancel')!.click();
    await vi.waitFor(() => expect(document.body.textContent).not.toContain('Replace your saved kit?'));
    expect(DrumKits.load('Other')).toEqual({ 'drum.t0.tune': 2 });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('a refused write is reported and changes nothing', async () => {
    open();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await save('Dub');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Kit not saved'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(DrumKits.list()).toEqual([]);
  });
});

describe('kit files', () => {
  it('exports the live sound, or every saved kit', () => {
    DrumKits.save('Dub', { 'drum.choke': 1 });
    bus.set('drum.t0.tune', 4);
    open({ started: 'Dub' });
    byId('kit-mgr-export-kit')!.click();
    expect(downloadJson).toHaveBeenLastCalledWith('Dub.kits.websynth.json', buildKitsFile('Dub', { Dub: captureKit(bus) }));
    byId('kit-mgr-export-all')!.click();
    expect(downloadJson.mock.lastCall![1]).toMatchObject({ kits: { Dub: { 'drum.choke': 1 } } });
  });

  it('has nothing to export or delete before a first save', () => {
    open();
    expect(byId('kit-mgr-export-all')!.disabled).toBe(true);
    expect(byId('kit-mgr-delete')!.disabled).toBe(true);
    expect(byId('kit-mgr-export-kit')!.disabled).toBe(false);
  });

  it('reviews a file, writes on confirm, and never touches the sound', () => {
    DrumKits.save('Dub', { 'drum.choke': 0 });
    const heard = captureKit(bus);
    open({ initialImport: parseKitsPayload(JSON.stringify(
      buildKitsFile('x', { Dub: { 'drum.choke': 1 }, New: { 'drum.t0.tune': 4 } })), bus) });
    expect(byId('kit-import-confirm')!.textContent).toBe('Import 2 kits');
    expect(DrumKits.list()).toEqual(['Dub']);
    byId('kit-import-confirm')!.click();
    expect(DrumKits.list()).toEqual(['Dub', 'Dub 2', 'New']);
    expect(captureKit(bus)).toEqual(heard);
    expect(onKitsChanged).toHaveBeenCalled();
  });

  it('AI Prompt closes the window before it opens its own (drum-kit-authoring.md REQ-the-kits-window-has-an-ai-prompt)', () => {
    const closed = (): boolean => byId('kit-manager')?.closest('.hidden') !== null;
    const closedFirst: boolean[] = [];
    open({ openAiPrompt: () => closedFirst.push(closed()) });
    expect(closed()).toBe(false);
    byId('kit-mgr-ai')!.click();
    expect(closedFirst).toEqual([true]);
  });

  it('a refused file lists its reasons and writes nothing', () => {
    open({ initialImport: parseKitsPayload(JSON.stringify({
      format: 'websynth-drum-kits', version: 1, kits: { A: { 'drum.choke': 'x' }, B: 4 },
    }), bus) });
    expect(byId('kit-import-errors')!.textContent).toContain('2 problems');
    expect(DrumKits.list()).toEqual([]);
  });
});

it('deletes a kit after asking', async () => {
  DrumKits.save('Dub', { 'drum.choke': 1 });
  open();
  byId('kit-mgr-delete')!.click();
  byId<HTMLElement>('kit-delete-row')!.querySelector('button')!.click();
  (await until('dialog-confirm')).click();
  await vi.waitFor(() => expect(DrumKits.list()).toEqual([]));
  expect(onKitsChanged).toHaveBeenCalled();
});
