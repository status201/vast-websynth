// @vitest-environment jsdom
// midi-import.md REQ-the-review-shows-the-draft-before-it-lands, REQ-a-midi-file-opens-the-review.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { openMidiImport, type MidiImportOptions } from '../../src/ui/components/midi-import-modal';
import { notesFile } from '../fixtures/smf';

const S = 24;
const byId = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Channel 1 (busier), channel 2 and drums on channel 10. */
const bytes = notesFile([
  [0, S, 60, 0], [4 * S, S, 62, 0], [8 * S, S, 64, 0],
  [0, 8 * S, 40, 1],
  [0, S, 36, 9], [4 * S, S, 38, 9], [0, S, 49, 9],
]);

function open(extra: Partial<MidiImportOptions> = {}) {
  const onImport = vi.fn(async () => true);
  const onErrors = vi.fn(async () => {});
  const done = openMidiImport({
    bytes, fileName: 'Groove.mid', patch: () => ({ 'filter.cutoff': 70 }), onImport, onErrors, ...extra,
  });
  return { done, onImport, onErrors };
}

afterEach(() => { document.body.replaceChildren(); });

describe('midi-import-modal', () => {
  it('lists the parts, turns on the busiest channel and the drums, and reports the draft', async () => {
    open();
    await tick();
    expect(byId('midi-import-summary')!.textContent).toContain('Groove.mid');
    expect(byId('midi-import-channel-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(byId('midi-import-channel-2')!.getAttribute('aria-pressed')).toBe('false');
    expect(byId('midi-import-drums')!.getAttribute('aria-pressed')).toBe('true');
    const report = byId('midi-import-report')!.textContent!;
    expect(report).toMatch(/Synth: 1\/16, 1 bar per bank, 1 bank/);
    expect(report).toMatch(/Drums:/);
    expect(byId('midi-import-drum-map')!.textContent).toContain('Crash Cymbal 1 → not played');
  });

  it('re-drafts on a toggle and disables Import with every part off', async () => {
    open();
    await tick();
    byId('midi-import-channel-1')!.click();
    byId('midi-import-drums')!.click();
    expect(byId('midi-import-confirm')!.disabled).toBe(true);
    expect(byId('midi-import-report')!.textContent).toMatch(/Turn on a part/);
    byId('midi-import-channel-2')!.click();
    expect(byId('midi-import-confirm')!.disabled).toBe(false);
  });

  it('hands the draft to onImport and resolves true; Cancel imports nothing', async () => {
    const a = open();
    await tick();
    byId('midi-import-confirm')!.click();
    expect(await a.done).toBe(true);
    expect(a.onImport).toHaveBeenCalledTimes(1);
    const song = (a.onImport.mock.calls[0] as unknown[])[0] as { name: string; params: Record<string, number> };
    expect(song.name).toBe('Groove');
    expect(song.params['filter.cutoff']).toBe(70);

    document.body.replaceChildren();
    const b = open();
    await tick();
    byId('midi-import-cancel')!.click();
    expect(await b.done).toBe(false);
    expect(b.onImport).not.toHaveBeenCalled();
  });

  it('opens no dialog for a file the parser refuses', async () => {
    const { done, onErrors } = open({ bytes: new Uint8Array([1, 2, 3]) });
    expect(await done).toBe(false);
    expect(onErrors).toHaveBeenCalledTimes(1);
    expect(byId('midi-import-modal')).toBeNull();
  });
});
