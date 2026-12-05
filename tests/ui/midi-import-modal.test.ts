// @vitest-environment jsdom
// midi-import.md REQ-the-review-shows-the-draft-before-it-lands, REQ-a-midi-file-opens-the-review.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { openMidiImport, type MidiImportOptions } from '../../src/ui/components/midi-import-modal';
import { notesFile, program, tempo } from '../fixtures/smf';
import { Presets } from '../../src/state/preset';

const S = 24;
const byId = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
/** The dialog opens once the factory bank has loaded (REQ-a-gm-program-suggests-a-sound). */
const tick = () => vi.waitFor(() => expect(byId('midi-import-modal')).not.toBeNull());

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

  it('reports the tempo track of a file whose tempo changes', async () => {
    open({ bytes: notesFile([[0, S, 60], [16 * S, S, 62]], 96, [[0, tempo(100)], [16 * S, tempo(120)]]) });
    await tick();
    expect(byId('midi-import-report')!.textContent).toMatch(/Tempo: 1 change on motion track A · 2 banks/);
  });

  // Regression: Import used to apply an empty song over the current one.
  it('disables Import when the parts that are on have nothing to play', async () => {
    // Channel 10 holds only cymbals, which no drum row plays.
    open({ bytes: notesFile([[0, S, 49, 9], [4 * S, S, 51, 9]]) });
    await tick();
    expect(byId('midi-import-drums')!.getAttribute('aria-pressed')).toBe('true');
    expect(byId('midi-import-confirm')!.disabled).toBe(true);
    expect(byId('midi-import-report')!.textContent).toMatch(/Nothing in the parts that are on can play/);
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

  // REQ-a-gm-program-suggests-a-sound
  it("offers the busiest channel's factory sound as an opt-in", async () => {
    const factory = await Presets.ready();
    // Channel 1 is an Electric Bass (finger): program 33 → pbass.
    const a = open({ bytes: notesFile([[0, S, 40, 0], [4 * S, S, 43, 0], [0, S, 36, 9]], 96, [[0, program(0, 33)]]) });
    await tick();
    expect(byId('midi-import-sound-keep')!.getAttribute('aria-pressed')).toBe('true');
    const suggest = byId('midi-import-sound-suggest')!;
    expect(suggest.getAttribute('aria-pressed')).toBe('false');
    expect(suggest.textContent).toContain('pbass');
    expect(suggest.textContent).toContain('Electric Bass (finger)');

    suggest.click();
    expect(suggest.getAttribute('aria-pressed')).toBe('true');
    expect(byId('midi-import-sound-keep')!.getAttribute('aria-pressed')).toBe('false');
    byId('midi-import-confirm')!.click();
    expect(await a.done).toBe(true);
    const song = (a.onImport.mock.calls[0] as unknown[])[0] as { params: Record<string, number> };
    for (const [k, v] of Object.entries(factory.pbass!)) expect(song.params[k], k).toBe(v);
    expect(song.params['filter.cutoff']).toBe(factory.pbass!['filter.cutoff']);
  });

  it('keeps the current sound by default, and hides the choice with only the drums on', async () => {
    const a = open();
    await tick();
    byId('midi-import-channel-1')!.click();
    expect(byId('midi-import-sound-suggest')!.parentElement!.hidden).toBe(true);
    byId('midi-import-channel-1')!.click();
    expect(byId('midi-import-sound-suggest')!.parentElement!.hidden).toBe(false);
    byId('midi-import-confirm')!.click();
    await a.done;
    const song = (a.onImport.mock.calls[0] as unknown[])[0] as { params: Record<string, number> };
    expect(song.params['filter.cutoff']).toBe(70);
  });
});
