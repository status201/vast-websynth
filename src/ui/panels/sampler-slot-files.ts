import { oversizedFileMessage } from '../../state/import-cap';
import { SAMPLER_SLOT_COUNT, slotTag } from '../../state/patterns';
import { alertDialog } from '../components/dialog';
import { showToast } from '../components/toast';
import { buildFailureReportFor } from '../failure-report';
import type { StudioApi } from '../studio-api';
import { ejectSamplerFile, samplerSlotFilled, snapshotSamplerSlot, writeSamplerSlot } from './step-panel-scaffold';

/** What a slot is called: its file, or its tag while it is empty. */
export const slotName = (engine: StudioApi, slot: number): string =>
  engine.patterns.sampleNames[slot] ?? slotTag(slot);

/** The ways a sound gets into and out of a slot, sharing one "newest action wins" ticket. */
export interface SlotFiles {
  /** Load a picked file. */
  load(slot: number, f: File): Promise<unknown>;
  /** Load a dropped file, with an Undo when it replaced something. */
  drop(slot: number, f: File): Promise<void>;
  /** Take the file out, with an Undo; the steps stay. */
  remove(slot: number): void;
}

export function createSlotFiles(engine: StudioApi, refreshLabel: (slot: number) => void): SlotFiles {
  /** Per slot, the newest Load's ticket (sampler.md REQ-slots-are-filled-by-load-or-record). */
  const loadTickets: number[] = Array(SAMPLER_SLOT_COUNT).fill(0);

  /**
   * The one Load path (sampler-slot-drop.md REQ-a-dropped-sound-takes-the-load-path): the
   * row's file picker and a file dropped on the row both come through here, so
   * they size, race and refuse alike. Resolves to the written buffer and the
   * slot as it was, or `null` when the file was refused or a newer action won.
   */
  const loadSlotFile = async (
    slot: number, f: File,
  ): Promise<{ buf: AudioBuffer; restore: () => void; replaced: boolean } | null> => {
    // Sized before it is read (untrusted-input.md REQ-a-file-is-sized-before-it-is-read):
    // `arrayBuffer()` would buffer a 2 GB pick whole before decode could refuse it.
    const oversized = oversizedFileMessage(f);
    if (oversized) {
      await alertDialog({
        title: 'Load failed',
        message: oversized,
        copyable: buildFailureReportFor('Load failed', oversized, f.name),
        copyLabel: 'Copy error',
      });
      return null;
    }
    // The last file picked wins, not the last decode to finish
    // (sampler.md REQ-slots-are-filled-by-load-or-record): a second Load before the first decoded
    // used to be overwritten by it if the first happened to finish later.
    const ticket = ++loadTickets[slot]!;
    try {
      const buf = await engine.ctx.decodeAudioData(await f.arrayBuffer());
      if (loadTickets[slot] !== ticket) return null;
      // Snapshotted at the write, not the drop: what a drop's Undo gives back is
      // what this write replaced (sampler-slot-drop.md REQ-a-drop-on-a-filled-slot-can-be-undone).
      const replaced = samplerSlotFilled(engine, slot);
      const restore = snapshotSamplerSlot(engine, slot);
      writeSamplerSlot(engine, slot, buf, f.name);
      return { buf, restore, replaced };
    } catch {
      if (loadTickets[slot] !== ticket) return null; // a newer pick owns the slot and its error
      await alertDialog({
        title: 'Load failed',
        message: 'Unsupported or corrupt audio file.',
        copyable: buildFailureReportFor('Load failed', 'Unsupported or corrupt audio file.', f.name),
        copyLabel: 'Copy error',
      });
      return null;
    }
  };

  /** A sound dropped on a slot's row (sampler-slot-drop.md REQ-a-slot-row-takes-a-dropped-sound). */
  const dropIntoSlot = async (slot: number, f: File): Promise<void> => {
    const done = await loadSlotFile(slot, f);
    if (!done?.replaced) return; // an empty slot's label changing is the feedback, as for Load
    showToast({
      message: `Loaded ${f.name} into ${slotTag(slot)}`,
      actionLabel: 'Undo',
      testId: 'sampler-drop-toast',
      onAction: () => {
        // Only while the slot still holds the dropped sound: a later Load, drop
        // or recording stays (REQ-a-drop-on-a-filled-slot-can-be-undone).
        if (engine.sampler.buffers[slot] !== done.buf) return;
        ++loadTickets[slot]!;
        done.restore();
        refreshLabel(slot);
      },
    });
  };

  const remove = (slot: number): void => {
    const removed = slotName(engine, slot); // read before the eject clears the name
    // The newest action wins: a decode still in flight must not refill the slot.
    ++loadTickets[slot]!;
    const restore = ejectSamplerFile(engine, slot);
    refreshLabel(slot);
    if (!restore) return;
    showToast({
      message: `Removed ${removed}`,
      actionLabel: 'Undo',
      testId: 'sampler-del-toast',
      onAction: () => {
        // Only into a slot still empty: a file loaded or recorded since stays.
        if (samplerSlotFilled(engine, slot)) return;
        ++loadTickets[slot]!;
        restore();
        refreshLabel(slot);
      },
    });
  };

  return { load: loadSlotFile, drop: dropIntoSlot, remove };
}
