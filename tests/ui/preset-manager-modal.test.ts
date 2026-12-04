import { describe, it, expect, beforeEach, vi, beforeAll, afterEach } from 'vitest';
import { openPresetManagerModal } from '../../src/ui/components/preset-manager-modal';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PresetSession } from '../../src/state/preset-session';
import { parsePresetPayload } from '../../src/state/preset-file';
import { installLocalStorageMock } from '../storage-mock';
import { Presets } from '../../src/state/preset';
import { MAX_SONG_JSON_BYTES } from '../../src/state/limits';
import styles from '../../src/ui/styles/preset-manager.module.css';

// The factory sounds load lazily (presets.md REQ-the-factory-bank-loads-after-boot).
beforeAll(() => Presets.ready());

// presets.md REQ-the-preset-wizard-reports-every-problem. The wizard's error strip used to render `errors[0]` and
// drop the rest before they reached the DOM — and this strip is the only place
// they are ever shown, since the paste door raises no dialog of its own.

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const shown = (id: string) => {
  const el = byId(id);
  return el !== null && el.style.display !== 'none';
};
/** The message rows only — not the box that holds them. */
const rowsIn = (id: string, cls: string) =>
  Array.from(byId(id)?.querySelectorAll('.' + cls) ?? []).map((d) => d.textContent ?? '');

function bus(): ParamBus {
  const b = new ParamBus();
  registerDefaults(b);
  return b;
}

/** Open the manager already on the outcome of parsing `payload`. */
function openWith(payload: unknown, b = bus()): void {
  openPresetManagerModal({
    bus: b,
    session: new PresetSession(),
    onPresetsChanged: () => {},
    initialImport: parsePresetPayload(JSON.stringify(payload), b),
  });
}

/** A bank whose every preset trips a different structural error. */
function tenBadPresets(): Record<string, unknown> {
  const presets: Record<string, unknown> = {};
  for (let i = 0; i < 10; i++) presets[`bad ${i}`] = { 'filter.cutoff': `not-a-number-${i}` };
  return { format: 'websynth-preset-bank', version: 1, name: 'Broken', presets };
}

describe('preset manager import errors', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
  });

  it('renders every message, not just the first (REQ-the-preset-wizard-reports-every-problem)', () => {
    openWith(tenBadPresets());
    expect(shown('preset-import-errors')).toBe(true);
    const rows = rowsIn('preset-import-errors', styles.errorRow!);
    // One row per message, plus the count line — the bug was exactly one row.
    expect(rows.filter((t) => t.includes('must be a finite number'))).toHaveLength(10);
    expect(rows.some((t) => t.includes('bad 9'))).toBe(true);
    expect(byId('preset-import-errors')!.textContent).toContain('10 problems');
  });

  it('copies the whole list, built from the array and not the rows (REQ-the-preset-wizard-reports-every-problem)', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    openWith(tenBadPresets());

    (byId('preset-import-copy') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const report = writeText.mock.calls[0]![0] as unknown as string;
    expect(report).toContain('— Preset import failed');
    expect(report).toContain('10 errors:');
    expect(report).toContain('bad 0');
    expect(report).toContain('bad 9');    // the nine that used to be dropped
    expect(report).toContain('file: pasted text');
  });

  it('falls back to a sentence when the parse gave no message', () => {
    // Reached through the empty-array guard, not any real parse.
    openPresetManagerModal({
      bus: bus(),
      session: new PresetSession(),
      onPresetsChanged: () => {},
      initialImport: { ok: false, errors: [] },
    });
    expect(byId('preset-import-errors')!.textContent).toContain('Could not read that file.');
    // The copy control is hidden with its row when there is nothing to copy.
    expect(byId('preset-import-copy')!.parentElement!.style.display).toBe('none');
  });

  it('shows no error strip on a clean file', () => {
    openWith({
      format: 'websynth-preset', version: 1, name: 'Fine',
      params: { 'filter.cutoff': 90 },
    });
    expect(shown('preset-import-errors')).toBe(false);
    expect(shown('preset-import-review')).toBe(true);
  });

  it('refuses an oversized picked file without reading it (untrusted-input.md REQ-a-file-is-sized-before-it-is-read)', async () => {
    openPresetManagerModal({ bus: bus(), session: new PresetSession(), onPresetsChanged: () => {} });
    const input = byId('preset-mgr-file') as HTMLInputElement;
    const file = new File(['{}'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: MAX_SONG_JSON_BYTES + 1 });
    const read = vi.spyOn(file, 'text');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(shown('preset-import-errors')).toBe(true));
    expect(read).not.toHaveBeenCalled();
    expect(rowsIn('preset-import-errors', styles.errorRow!).join(' ')).toContain('"huge.json" is larger than the 8 MB limit');
  });
});

describe('preset manager AI Prompt row', () => {
  it('closes the manager, then opens the sound window (ai-prompt.md REQ-one-window-serves-songs-and-sounds)', () => {
    installLocalStorageMock();
    document.body.innerHTML = '';
    const closed = () => byId('preset-manager')!.closest('.hidden') !== null;
    const closedFirst: boolean[] = [];
    openPresetManagerModal({
      bus: bus(), session: new PresetSession(), onPresetsChanged: () => {},
      openAiPrompt: () => closedFirst.push(closed()),
    });
    expect(closed()).toBe(false);
    byId('preset-mgr-ai')!.click();
    expect(closedFirst).toEqual([true]);
  });
});

describe('preset manager import warnings', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
  });

  it('shows a song setting as a warning on the review step, and still imports', () => {
    openWith({
      format: 'websynth-preset', version: 1, name: 'Tempo Thief',
      params: { 'filter.cutoff': 90, 'transport.bpm': 128 },
    });
    expect(shown('preset-import-review')).toBe(true);
    expect(shown('preset-import-warnings')).toBe(true);
    expect(byId('preset-import-warnings')!.textContent).toContain('transport.bpm');
    // A warning says what will not survive — it must never block the import.
    expect((byId('preset-import-confirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('warns about an out-of-range value instead of refusing the file (REQ-modified-is-computed-not-tracked)', () => {
    openWith({
      format: 'websynth-preset', version: 1, name: 'Too Hot',
      params: { 'filter.cutoff': 9000 },
    });
    expect(shown('preset-import-errors')).toBe(false);
    expect(shown('preset-import-review')).toBe(true);
    expect(byId('preset-import-warnings')!.textContent).toContain('filter.cutoff');
  });

  it('shows no warning block for a clean file', () => {
    openWith({
      format: 'websynth-preset', version: 1, name: 'Fine',
      params: { 'filter.cutoff': 90 },
    });
    expect(shown('preset-import-warnings')).toBe(false);
  });
});

// presets.md REQ-a-stored-preset-can-be-deleted — step 3 of the manager.
describe('preset manager delete / revert', () => {
  beforeEach(async () => {
    installLocalStorageMock();
    document.body.innerHTML = '';
    await Presets.ensureFactoryPresets();
  });

  const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="preset-delete-row"]'));
  const confirm = async (): Promise<void> => {
    await vi.waitFor(() => expect(byId('dialog-confirm')).toBeTruthy());
    byId('dialog-confirm')!.click();
  };

  function open(session = new PresetSession(), b = bus()) {
    const changed = vi.fn();
    openPresetManagerModal({ bus: b, session, onPresetsChanged: changed });
    byId('preset-mgr-delete')!.click();
    return { session, b, changed };
  }

  it('lists only presets with something to undo, each with the action that undoes it', () => {
    const factoryName = Object.keys(Presets.factory())[0]!;
    Presets.save('My Lead', { 'filter.cutoff': 50 });
    Presets.save(factoryName, { ...Presets.factory()[factoryName]!, 'filter.cutoff': 12.5 });
    open();
    expect(shown('preset-delete-step')).toBe(true);
    const listed = rows().map((r) => [r.dataset.preset, r.querySelector('button')!.textContent]);
    expect(listed).toContainEqual(['My Lead', 'Delete']);
    expect(listed).toContainEqual([factoryName, 'Revert']);
    expect(listed).toHaveLength(2);   // no unedited factory preset
  });

  it('deletes after a confirm, never touching the live sound', async () => {
    Presets.save('My Lead', { 'filter.cutoff': 50 });
    const b = bus();
    b.set('filter.cutoff', 77);
    const { changed } = open(new PresetSession(), b);
    rows().find((r) => r.dataset.preset === 'My Lead')!.querySelector('button')!.click();
    await confirm();
    await vi.waitFor(() => expect(Presets.list()).not.toContain('My Lead'));
    expect(changed).toHaveBeenCalled();
    expect(b.get('filter.cutoff')).toBe(77);
    expect(rows()).toHaveLength(0);
    expect(byId('preset-delete-step')!.textContent).toContain('Nothing to delete');
  });

  it('marks the session edited when the active preset is removed', async () => {
    Presets.save('My Lead', { 'filter.cutoff': 50 });
    const session = new PresetSession();
    session.setActive('My Lead');
    open(session);
    rows()[0]!.querySelector('button')!.click();
    await confirm();
    await vi.waitFor(() => expect(session.display).toBe('My Lead *'));
  });

  it('Back returns to the home step', () => {
    open();
    byId('preset-delete-back')!.click();
    expect(shown('preset-delete-step')).toBe(false);
  });
});

// presets.md REQ-the-factory-bank-loads-after-boot — the manager opened after the
// bank failed to load. Simulated by hiding every unstored factory sound but the
// boot patch, which is exactly what load() gives before the bank lands.
describe('preset manager without the factory bank', () => {
  beforeEach(() => {
    installLocalStorageMock();
    document.body.innerHTML = '';
    const real = Presets.load.bind(Presets);
    vi.spyOn(Presets, 'load').mockImplementation((name) =>
      (Presets.isFactory(name) && name !== 'basic' && localStorage.getItem(`websynth.preset.${name}`) === null
        ? null
        : real(name)));
  });
  afterEach(() => vi.restoreAllMocks());

  // Regression: the clash check skipped unread factory names, so 'bass' planned
  // as new and the import silently shadowed factory bass.
  it('an imported factory name is a conflict, renamed under the default policy', () => {
    openWith({
      format: 'websynth-preset-bank', version: 1, name: 'Mine',
      presets: { bass: { 'filter.cutoff': 70 } },
    });
    const row = byId('preset-import-row-bass')!;
    expect(row.textContent).toContain('bass 2');
    expect(byId('preset-import-confirm')!.textContent).toContain('1');
  });

  // Regression: 'All' listed 31 names while the file held only the readable ones.
  it("'All' lists only what it can export, and says what is missing", () => {
    Presets.save('My Lead', { 'filter.cutoff': 50 });
    openPresetManagerModal({ bus: bus(), session: new PresetSession(), onPresetsChanged: () => {} });
    byId('preset-mgr-bank-scope-all')!.click();
    const home = byId('preset-manager')!.textContent ?? '';
    const missing = Presets.list().filter((n) => Presets.isFactory(n) && n !== 'basic').length;
    expect(home).toContain('2 presets: My Lead, basic');
    expect(home).toContain(`${missing} presets could not be loaded and are left out.`);
  });
});
