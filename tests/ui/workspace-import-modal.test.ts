import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { loadSongValidator } from '../../src/state/song';
import { Presets } from '../../src/state/preset';
import { WorkspaceError, type WorkspaceFile } from '../../src/state/workspace';
import type { WorkspaceHere } from '../../src/state/workspace-store';

/** The import review (specs/features/workspace.md REQ-an-import-replaces-after-a-review). */

const mocks = vi.hoisted(() => ({ open: vi.fn(), here: vi.fn(), replace: vi.fn(), exportAll: vi.fn() }));
vi.mock('../../src/state/workspace', async (orig) => ({
  ...await orig<typeof import('../../src/state/workspace')>(), openWorkspace: mocks.open,
}));
vi.mock('../../src/state/workspace-store', () => ({ workspaceHere: mocks.here, replaceWorkspace: mocks.replace }));
vi.mock('../../src/ui/components/workspace-export', () => ({ exportWorkspace: mocks.exportAll, EXPORTING: 'Packing…' }));

const { openWorkspaceFile } = await import('../../src/ui/components/workspace-import-modal');

const EMPTY: WorkspaceHere = { songs: 0, sounds: 0, kits: 0, playlists: 0, samples: 0, unsaved: false };
const ws = (over: Partial<WorkspaceFile> = {}): WorkspaceFile => ({
  savedAt: new Date(2026, 11, 22, 10, 0), appVersion: '2.26.1',
  store: new Map([['websynth.song.A', '{}'], ['websynth.song.B', '{}']]),
  samples: 3, unreadableSongs: 0, openSongUnreadable: false, readClips: async () => [], ...over,
});

const byId = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.querySelector<T>(`[data-testid="${id}"]`);
const button = (id: string): HTMLButtonElement => byId<HTMLButtonElement>(id)!;
const status = (): string => byId('workspace-import-status')!.textContent!;
const reload = vi.fn();

async function show(here: WorkspaceHere = EMPTY, file = ws()): Promise<Promise<unknown>> {
  mocks.open.mockResolvedValue(file);
  mocks.here.mockResolvedValue(here);
  const done = openWorkspaceFile(new File(['x'], 'w.zip'), reload);
  await vi.waitFor(() => expect(byId('workspace-import-modal')).not.toBeNull());
  return { done } as never;
}

// Lazy chunks: a cold load outlasts `waitFor`, and its dialog then lands in the next test.
beforeAll(async () => { await Promise.all([loadSongValidator(), Presets.ready()]); }, 30_000);
beforeEach(() => { vi.clearAllMocks(); mocks.replace.mockResolvedValue(undefined); });
afterEach(() => { document.body.replaceChildren(); });

describe('the workspace review', () => {
  it('shows both sides, and a plain button when there is nothing to lose', async () => {
    await show();
    const rows = [...byId('workspace-import-table')!.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toEqual([
      ['', 'In this file', 'In this browser'],
      ['Songs', '2', '0'], ['Your own sounds', '0', '0'], ['Drum kits', '0', '0'], ['Playlists', '0', '0'], ['Samples', '3', '0'],
    ]);
    expect(button('workspace-replace').textContent).toBe('Open workspace');
    expect(byId('workspace-export-first')).toBeNull();
    expect(document.body.textContent).not.toContain('cannot be undone');
    expect(document.activeElement).toBe(button('workspace-replace'));
  });

  it.each([[{ songs: 1 }], [{ sounds: 1 }], [{ kits: 1 }], [{ playlists: 1 }], [{ unsaved: true }]])('warns over %o, and Enter does not replace', async (some) => {
    await show({ ...EMPTY, ...some });
    expect(button('workspace-replace').textContent).toBe('Replace');
    expect(byId('workspace-export-first')).not.toBeNull();
    expect(document.body.textContent).toContain('cannot be undone');
    expect(document.activeElement).toBe(button('workspace-cancel'));
  });

  it("samples alone are no work: a demo's fill the sampler too", async () => {
    await show({ ...EMPTY, samples: 4 });
    expect(button('workspace-replace').textContent).toBe('Open workspace');
  });

  it('replaces with the settings chosen, then reloads', async () => {
    await show();
    button('workspace-settings-mine').click();
    button('workspace-replace').click();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(mocks.replace).toHaveBeenCalledWith(expect.anything(), { settings: false });
  });

  it('takes the settings by default', async () => {
    await show();
    button('workspace-replace').click();
    await vi.waitFor(() => expect(mocks.replace).toHaveBeenCalledWith(expect.anything(), { settings: true }));
  });

  it('cannot be closed while the stores are being replaced', async () => {
    let finish = (): void => {};
    mocks.replace.mockReturnValue(new Promise<void>((r) => { finish = r; }));
    await show();
    button('workspace-replace').click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(button('workspace-cancel').disabled).toBe(true);
    expect(byId('workspace-import-modal')).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('says why a failed import failed, and can be tried again', async () => {
    mocks.replace.mockRejectedValue(new DOMException('x', 'QuotaExceededError'));
    await show();
    button('workspace-replace').click();
    await vi.waitFor(() => expect(status()).toContain('storage is full'));
    expect(status()).toContain('Nothing in this browser was changed');
    expect(reload).not.toHaveBeenCalled();
    expect(button('workspace-replace').disabled).toBe(false);
  });

  it('Export this one first exports and stays open', async () => {
    mocks.exportAll.mockResolvedValue({ ok: true, message: 'Exported 1 song.' });
    await show({ ...EMPTY, songs: 1 });
    button('workspace-export-first').click();
    await vi.waitFor(() => expect(status()).toBe('Exported 1 song.'));
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('names what will not come across', async () => {
    await show(EMPTY, ws({ unreadableSongs: 2, openSongUnreadable: true }));
    expect(document.body.textContent).toContain('2 songs in this file cannot be opened');
    expect(document.body.textContent).toContain('The song that was open cannot be read');
  });

  it('Cancel closes it and changes nothing', async () => {
    const { done } = await show() as unknown as { done: Promise<unknown> };
    button('workspace-cancel').click();
    expect(await done).toEqual({ kind: 'workspace' });
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

describe('a file that does not open', () => {
  it('is handed back when it is not a workspace', async () => {
    mocks.open.mockResolvedValue(null);
    expect(await openWorkspaceFile(new File(['x'], 'p.zip'))).toEqual({ kind: 'other' });
    expect(document.body.children).toHaveLength(0);
  });

  it('gives the reason when it is a workspace that must not be imported', async () => {
    mocks.open.mockRejectedValue(new WorkspaceError('made by a newer VAST'));
    const done = openWorkspaceFile(new File(['x'], 'w.zip'));
    await vi.waitFor(() => expect(document.body.textContent).toContain('made by a newer VAST'));
    expect(document.body.textContent).toContain('Nothing in this browser was changed');
    button('dialog-confirm').click();
    expect(await done).toEqual({ kind: 'workspace' });
  });
});
