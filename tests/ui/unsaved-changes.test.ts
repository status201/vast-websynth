// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { mountSongPanel } from './song-panel-harness';
import { DEMO_SONGS } from '../../src/state/song';

/**
 * unsaved-changes.md through the real Song panel: a load over a saved session
 * goes ahead, a load over an edited one asks first. Demos are picked by kind
 * (the bundled ones), never by name.
 */

const builtIns = Object.keys(DEMO_SONGS);
const first = builtIns[0]!;
const second = builtIns[1] ?? first;

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const q = (testid: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

/** Wait for a dialog to open; null if none did. */
async function dialog(): Promise<HTMLElement | null> {
  for (let i = 0; i < 20; i++) {
    await tick();
    const d = q('dialog-confirm');
    if (d) return d.closest<HTMLElement>('[role="dialog"]') ?? d.parentElement!;
  }
  return null;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('a load over the session (REQ-a-load-over-unsaved-work-asks-first)', () => {
  it('goes ahead without a dialog when the session is saved', async () => {
    const { panel } = mountSongPanel();
    await panel.loadDemo(first);
    expect(q('dialog-confirm')).toBeNull();
    expect(panel.loadedDemo()).toBe(first);
  });

  it('asks when the session was edited, and Keep editing keeps it (REQ-a-declined-load-leaves-no-trace)', async () => {
    const { panel, bus, baseline } = mountSongPanel();
    await panel.loadDemo(first);
    bus.set('filter.cutoff', bus.get('filter.cutoff') + 9);
    const edited = bus.get('filter.cutoff');
    expect(baseline.isUnsaved()).toBe(true);

    const pending = panel.loadDemo(second);
    const d = await dialog();
    expect(d?.textContent).toContain('Replace your unsaved changes?');
    expect(d?.textContent).toContain(second);
    q('dialog-cancel')!.click();
    await pending;

    expect(panel.loadedDemo()).toBe(first);
    expect(bus.get('filter.cutoff')).toBe(edited);
    expect(baseline.isUnsaved()).toBe(true);
  });

  it('Load anyway loads, and Undo brings back the unsaved session (REQ-the-baseline-moves-on-load-save-and-export)', async () => {
    const { panel, bus, baseline } = mountSongPanel();
    await panel.loadDemo(first);
    bus.set('filter.cutoff', bus.get('filter.cutoff') + 9);
    const edited = bus.get('filter.cutoff');

    const pending = panel.loadDemo(second);
    await dialog();
    q('dialog-confirm')!.click();
    await pending;
    expect(panel.loadedDemo()).toBe(second);
    expect(baseline.isUnsaved()).toBe(false); // what just loaded is the saved version

    q('toast-action')!.click(); // the load's Undo
    expect(bus.get('filter.cutoff')).toBe(edited);
    expect(baseline.isUnsaved()).toBe(true);
  });

  it('New leaves a saved session behind', async () => {
    const { bus, baseline } = mountSongPanel();
    bus.set('filter.cutoff', bus.get('filter.cutoff') + 9);
    q('song-new')!.click();
    (await dialog()) && q('dialog-confirm')!.click(); // New keeps its own confirm
    await tick();
    expect(baseline.isUnsaved()).toBe(false);
  });
});
