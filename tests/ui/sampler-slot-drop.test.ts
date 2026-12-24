// @vitest-environment jsdom
// sampler-slot-drop.md — a sound dropped on a sampler slot's row, against the real
// panel and the real window drop.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fakeBuffer, harness, pick, settle } from './sampler-panel-harness';
import { attachFileDropTarget, installFileDrop, type DropRoutes } from '../../src/ui/file-drop';
import { MAX_ZIP_TOTAL_BYTES, MAX_SONG_JSON_BYTES } from '../../src/state/limits';

/** jsdom has no DragEvent; the handlers read `dataTransfer` only. */
function drag(el: EventTarget, type: string, opts: { files?: File[]; itemType?: string } = {}): Event {
  const files = opts.files ?? [];
  const itemType = opts.itemType ?? files[0]?.type ?? '';
  const e = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(e, 'dataTransfer', {
    value: { types: ['Files'], files, items: [{ kind: 'file', type: itemType }], dropEffect: 'none' },
  });
  el.dispatchEvent(e);
  return e;
}

const wav = (name: string): File => new File([new Uint8Array(8)], name, { type: 'audio/wav' });
/** name -> its controls cluster -> the row. */
const rowOf = (slot: number): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-testid="sampler-name-${slot}"]`)!.parentElement!.parentElement!;
const overlay = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="file-drop-overlay"]')!;
const toastText = (id: string): string => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? '';

function routes(): DropRoutes & { songs: string[] } {
  const songs: string[] = [];
  return {
    songs,
    onSong: vi.fn(async (_b: Uint8Array, name: string) => { songs.push(name); return true; }),
    onZip: vi.fn(async () => true),
    onPresets: vi.fn(),
    onKits: vi.fn(),
  };
}

/** Drop `file` on slot `slot`'s row the way a browser does: enter, over, drop. */
function dropOn(slot: number, file: File): Event {
  const row = rowOf(slot);
  drag(row, 'dragenter', { files: [file] });
  drag(row, 'dragover', { files: [file] });
  return drag(row, 'drop', { files: [file] });
}

let uninstall: () => void = () => {};
beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => {
  uninstall();
  // A refusal's dialog is a modal, and an open modal makes every drop stand down:
  // close it, or it leaks into the next test.
  document.querySelectorAll<HTMLButtonElement>('[data-testid="dialog-confirm"]').forEach((b) => b.click());
  document.body.innerHTML = '';
});

describe('a sound dropped on a slot row', () => {
  it('loads into that slot and nowhere else (REQ-a-slot-row-takes-a-dropped-sound)', async () => {
    const h = harness();
    const r = routes();
    uninstall = installFileDrop(r);
    const drop = dropOn(2, wav('kick.wav'));
    expect(drop.defaultPrevented).toBe(true);
    await settle();
    const buf = fakeBuffer(0.5);
    h.decodes[0]!(buf);
    await settle();
    expect(h.buffers[2]).toBe(buf);
    expect(h.patterns.sampleNames[2]).toBe('kick.wav');
    expect(h.buffers.filter(Boolean)).toHaveLength(1);
    expect(toastText('file-drop-toast')).toBe('');   // the window did not route it too
    expect(toastText('sampler-drop-toast')).toBe(''); // an empty slot needs no toast
    expect(r.songs).toEqual([]);
  });

  it('is refused as a pick is: sized before it is read (REQ-a-dropped-sound-takes-the-load-path)', async () => {
    const h = harness();
    const big = wav('huge.wav');
    Object.defineProperty(big, 'size', { value: Math.max(MAX_ZIP_TOTAL_BYTES, MAX_SONG_JSON_BYTES) + 1 });
    const read = vi.spyOn(big, 'arrayBuffer');
    dropOn(0, big);
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(h.decodes).toHaveLength(0);
    expect(document.body.textContent).toContain('"huge.wav" is larger than');
  });

  it('an undecodable drop gets the picker\'s own message (REQ-a-dropped-sound-takes-the-load-path)', async () => {
    const h = harness();
    (h.engine.ctx as unknown as { decodeAudioData: () => Promise<never> }).decodeAudioData =
      () => Promise.reject(new Error('EncodingError'));
    dropOn(0, wav('junk.wav'));
    await settle();
    await settle();
    expect(document.body.textContent).toContain('Unsupported or corrupt audio file.');
    expect(h.buffers[0]).toBeNull();
  });

  it('replaces a filled slot, and Undo gives the old sound back (REQ-a-drop-on-a-filled-slot-can-be-undone)', async () => {
    const h = harness();
    const kick = fakeBuffer(0.5);
    pick(0, 'kick.wav');
    await settle();
    h.decodes[0]!(kick);
    await settle();
    dropOn(0, wav('snare.wav'));
    await settle();
    const snare = fakeBuffer(0.3);
    h.decodes[1]!(snare);
    await settle();
    expect(h.buffers[0]).toBe(snare);
    expect(toastText('sampler-drop-toast')).toContain('snare.wav');
    document.querySelector<HTMLButtonElement>('[data-testid="sampler-drop-toast"] button')!.click();
    expect(h.buffers[0]).toBe(kick);
    expect(h.patterns.sampleNames[0]).toBe('kick.wav');
  });

  it('Undo leaves alone a sound loaded since (REQ-a-drop-on-a-filled-slot-can-be-undone, edge)', async () => {
    const h = harness();
    pick(0, 'kick.wav');
    await settle();
    h.decodes[0]!(fakeBuffer(0.5));
    await settle();
    dropOn(0, wav('snare.wav'));
    await settle();
    h.decodes[1]!(fakeBuffer(0.3));
    await settle();
    const undo = document.querySelector<HTMLButtonElement>('[data-testid="sampler-drop-toast"] button')!;
    pick(0, 'clap.wav');
    await settle();
    const clap = fakeBuffer(0.2);
    h.decodes[2]!(clap);
    await settle();
    undo.click();
    expect(h.buffers[0]).toBe(clap);
    expect(h.patterns.sampleNames[0]).toBe('clap.wav');
  });

  it('a Del while the drop decodes wins (REQ-a-dropped-sound-takes-the-load-path, edge)', async () => {
    const h = harness();
    h.patterns.setSampleName(1, 'old.wav'); // a name, so Del is showing
    dropOn(1, wav('late.wav'));
    await settle();
    document.querySelector<HTMLButtonElement>('[data-testid="sampler-del-1"]')!.click();
    h.decodes[0]!(fakeBuffer(0.5));
    await settle();
    expect(h.buffers[1]).toBeNull();
    expect(h.patterns.sampleNames[1]).toBeNull();
  });
});

describe('what a row takes', () => {
  it('lights for a sound and hides the window overlay (REQ-a-row-lights-for-a-sound-it-will-take)', () => {
    harness();
    uninstall = installFileDrop(routes());
    const row = rowOf(3);
    const f = wav('kick.wav');
    drag(row, 'dragenter', { files: [f] });
    const over = drag(row, 'dragover', { files: [f] });
    expect(over.defaultPrevented).toBe(true);
    expect(row.className).toMatch(/dropping/);
    expect(overlay().hidden).toBe(true);
    drag(row, 'dragleave', { files: [f] });
    expect(row.className).not.toMatch(/dropping/);
  });

  it('a MIDI drag does not light it; an untyped one does', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const off = attachFileDropTarget(el, { kind: 'audio', activeClass: 'lit', onFile: vi.fn() });
    drag(el, 'dragenter', { itemType: 'audio/midi' });
    expect(el.classList.contains('lit')).toBe(false);
    drag(el, 'dragleave');
    drag(el, 'dragenter', { itemType: '' });
    expect(el.classList.contains('lit')).toBe(true);
    off();
  });

  it('a song file falls through to the window route (REQ-a-non-sound-falls-through-to-the-window)', async () => {
    const h = harness();
    const r = routes();
    uninstall = installFileDrop(r);
    const row = rowOf(0);
    const song = new File([JSON.stringify({ format: 'websynth-song-author', version: 1, name: 'S', params: {} })],
      's.json', { type: 'application/json' });
    drag(row, 'dragenter', { files: [song] });
    expect(row.className).not.toMatch(/dropping/);
    expect(overlay().hidden).toBe(false);
    drag(row, 'dragover', { files: [song] });
    const drop = drag(row, 'drop', { files: [song] });
    expect(drop.defaultPrevented).toBe(true); // claimed by the window, as anywhere
    // The reader is a lazy chunk (paste-import.md REQ-the-drop-reader-loads-on-drop).
    await vi.waitFor(() => expect(r.songs).toEqual(['s.json']));
    expect(h.decodes).toHaveLength(0);
  });

  it('an untyped file that is not a sound is still the window\'s (edge)', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const onFile = vi.fn();
    const off = attachFileDropTarget(el, { kind: 'audio', activeClass: 'lit', onFile });
    drag(el, 'drop', { files: [new File(['x'], 'notes.pdf')] });
    drag(el, 'drop', { files: [new File(['x'], 'pad.flac')] }); // untyped, but a sound by name
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile.mock.calls[0]![0].name).toBe('pad.flac');
    off();
  });
});
