import { describe, it, expect, vi } from 'vitest';
import { PatternStore, MIN_BANK_COUNT } from '../../src/state/patterns';
import { PatternUndo } from '../../src/state/pattern-undo';

function build(opts?: { depth?: number; coalesceMs?: number }) {
  const patterns = new PatternStore();
  const undo = new PatternUndo(patterns, opts);
  return { patterns, undo };
}

describe('PatternUndo', () => {
  it('undoes a drum cell toggle', () => {
    const { patterns, undo } = build();
    expect(patterns.drum[0]![3]!.on).toBe(false);
    patterns.setDrumCell(0, 3, { on: true });
    expect(undo.canUndo('drum')).toBe(true);
    undo.undo('drum');
    expect(patterns.drum[0]![3]!.on).toBe(false);
    expect(undo.canUndo('drum')).toBe(false);
  });

  it('undoes seq / sampler / motion edits on their own stacks', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 2, { on: true, note: 71 });
    patterns.setSamplerCell(1, 4, { on: true });
    patterns.setMotionStep(5, { on: true, x: 0.1, y: 0.9 });
    expect(undo.canUndo('seq')).toBe(true);
    expect(undo.canUndo('sampler')).toBe(true);
    expect(undo.canUndo('motion')).toBe(true);
    expect(undo.canUndo('drum')).toBe(false);
    undo.undo('seq');
    expect(patterns.seq[0]![2]!.on).toBe(false);
    undo.undo('sampler');
    expect(patterns.sampler[1]![4]!.on).toBe(false);
    undo.undo('motion');
    expect(patterns.motion[5]!.on).toBe(false);
  });

  it('a same-cell drag coalesces into one undo step (oldest before wins)', () => {
    const { patterns, undo } = build();
    const before = patterns.drum[0]![0]!.velocity;
    // A StepSettingsEditor drag: many set() calls on one cell in quick succession.
    for (let v = 10; v <= 100; v += 10) patterns.setDrumCell(0, 0, { velocity: v / 100 });
    undo.undo('drum');
    expect(patterns.drum[0]![0]!.velocity).toBe(before);
    expect(undo.canUndo('drum')).toBe(false);
  });

  it('edits to different cells do not coalesce', () => {
    // Track 3 (open hat) is empty in the seeded default groove.
    const { patterns, undo } = build();
    patterns.setDrumCell(3, 0, { on: true });
    patterns.setDrumCell(3, 1, { on: true });
    undo.undo('drum');
    expect(patterns.drum[3]![1]!.on).toBe(false);
    expect(undo.canUndo('drum')).toBe(true);
    undo.undo('drum');
    expect(patterns.drum[3]![0]!.on).toBe(false);
  });

  it('undo navigates back to the bank the edit was made in', () => {
    const { patterns, undo } = build();
    patterns.setSeqEditBank(1);
    patterns.setSeqStep(0, 0, { on: true, note: 60 });
    patterns.setSeqEditBank(2);
    undo.undo('seq');
    expect(patterns.seqEditBank).toBe(1);
    expect(patterns.seqBanks[1]![0]![0]!.on).toBe(false);
  });

  it('undoes a bank copy (destination contents restore)', () => {
    const { patterns, undo } = build();
    // Bank B (1) holds something worth losing.
    patterns.setDrumEditBank(1);
    patterns.setDrumCell(2, 7, { on: true });
    patterns.setDrumEditBank(0);
    patterns.copyDrumBank(0, 1); // A → B wipes B's cell (A's default groove differs)
    expect(patterns.drumBanks[1]![2]![7]!.on).toBe(false);
    undo.undo('drum');
    expect(patterns.drumBanks[1]![2]![7]!.on).toBe(true);
    expect(patterns.drumEditBank).toBe(1); // undo shows where it reverted
  });

  it('undoes a motion bank copy including the axis override', () => {
    const { patterns, undo } = build();
    patterns.setMotionEditBank(1);
    patterns.setMotionAssign({ x: 'filter.cutoff' });
    patterns.setMotionEditBank(0);
    patterns.copyMotionBank(0, 1); // B's override becomes A's (null)
    expect(patterns.motionAssign(1)).toBeNull();
    undo.undo('motion'); // the copy, not the setMotionAssign
    expect(patterns.motionAssign(1)).toEqual({ x: 'filter.cutoff' });
  });

  it('restore() clears every stack (song load / import / New)', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 0, { on: true });
    patterns.setDrumCell(0, 0, { on: true });
    patterns.setSamplerCell(0, 0, { on: true });
    patterns.setMotionStep(0, { on: true });
    patterns.restore({});
    for (const m of ['seq', 'drum', 'sampler', 'motion'] as const) {
      expect(undo.canUndo(m)).toBe(false);
    }
  });

  it('undo application does not record itself', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(0, 3, { on: true });
    undo.undo('drum');
    // If the undo's own setDrumCell had been recorded, this would revert it.
    expect(undo.canUndo('drum')).toBe(false);
  });

  it('captured before-state is isolated from later in-place mutation', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(3, 3, { on: true });       // captures before {on:false, vel:0.85}
    patterns.setDrumCell(3, 3, { velocity: 0.3 });  // same key — coalesces onto that entry
    patterns.setDrumCell(3, 5, { on: true });       // mutates a DIFFERENT cell in place
    undo.undo('drum'); // the 3,5 edit
    undo.undo('drum'); // the whole 3,3 gesture — its before must be untouched
    expect(patterns.drum[3]![3]!.on).toBe(false);
    expect(patterns.drum[3]![3]!.velocity).toBe(0.85);
  });

  it('respects the depth cap', () => {
    const { patterns, undo } = build({ depth: 2, coalesceMs: 0 });
    patterns.setDrumCell(0, 0, { on: true });
    patterns.setDrumCell(0, 1, { on: true });
    patterns.setDrumCell(0, 2, { on: true });
    undo.undo('drum');
    undo.undo('drum');
    expect(undo.canUndo('drum')).toBe(false); // the first edit fell off
    expect(patterns.drum[0]![0]!.on).toBe(true);
  });

  it('onChange fires as stacks grow and shrink', () => {
    const { patterns, undo } = build();
    const fn = vi.fn();
    undo.onChange(fn);
    patterns.setDrumCell(0, 0, { on: true });
    undo.undo('drum');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('setSampleName is not captured (pattern-undo.md REQ-sample-name-is-not-captured)', () => {
    const { patterns, undo } = build();
    patterns.setSampleName(0, 'kick.wav');
    expect(undo.canUndo('sampler')).toBe(false);
  });
});

describe('PatternUndo — bulk clears (step-grid-editing.md REQ-one-bulk-action-one-undo-entry)', () => {
  it('one Undo press restores a whole cleared drum bank', () => {
    // Bank A boots with the seeded groove, so nothing has to be edited first —
    // the stack starts empty and its final size is the entry count of the clear.
    const { patterns, undo } = build();
    const before = patterns.drumBanks[0]!.map((r) => r.map((c) => ({ ...c })));
    expect(before.some((r) => r.some((c) => c.on))).toBe(true);
    patterns.clearDrumBank();
    expect(patterns.drum.every((r) => r.every((c) => !c.on))).toBe(true);

    undo.undo('drum');
    expect(patterns.drumBanks[0]).toEqual(before);
    expect(undo.canUndo('drum')).toBe(false); // exactly one entry was pushed
  });

  it('a row clear also costs one entry and restores the row', () => {
    const { patterns, undo } = build();
    const before = patterns.drumBanks[0]![0]!.map((c) => ({ ...c }));
    patterns.clearDrumTrack(0);
    expect(patterns.drum[0]!.some((c) => c.on)).toBe(false);
    undo.undo('drum');
    expect(patterns.drumBanks[0]![0]).toEqual(before);
    expect(undo.canUndo('drum')).toBe(false);
  });

  it('undo of a seq bank clear brings back notes and settings together', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 2, { on: true, note: 67, ratchet: 4 });
    patterns.setSeqStep(0, 9, { on: true, note: 71 });
    patterns.clearSeqBank();
    undo.undo('seq');
    expect(patterns.seq[0]![2]).toMatchObject({ on: true, note: 67, ratchet: 4 });
    expect(patterns.seq[0]![9]).toMatchObject({ on: true, note: 71 });
  });

  it('clearing an empty bank pushes nothing, so Undo still targets the prior edit', () => {
    const { patterns, undo } = build();
    patterns.setSeqEditBank(1);
    patterns.setSeqStep(0, 0, { on: true, note: 60 });
    patterns.clearSeqBank();     // one entry
    patterns.clearSeqBank();     // no-op: bank is already empty
    undo.undo('seq');
    expect(patterns.seq[0]![0]!.on).toBe(true);
  });

  it('a motion bank clear restores anchors without disturbing the override', () => {
    const { patterns, undo } = build();
    patterns.setMotionAssign({ y: 'filter.cutoff' });
    patterns.setMotionStep(4, { on: true, x: 0.2, y: 0.8 });
    patterns.clearMotionBank();
    undo.undo('motion');
    expect(patterns.motion[4]).toMatchObject({ on: true, x: 0.2, y: 0.8 });
    expect(patterns.motionAssign(0)).toEqual({ y: 'filter.cutoff' });
  });
});

describe('PatternUndo — extra motion tracks (motion-sequencer.md REQ-extra-single-param-tracks-per-bank)', () => {
  it('undoes a track step and a track param independently', () => {
    const { patterns, undo } = build();
    patterns.setMotionTrackParam(0, 'fx.delay.mix');
    patterns.setMotionTrackStep(0, 4, { on: true, v: 0.7 });

    undo.undo('motion');
    expect(patterns.motionTrack(0)!.steps[4]!.on).toBe(false);
    undo.undo('motion');
    expect(patterns.motionTrack(0)!.param).toBeUndefined();
  });

  it('one Undo after Clear bank restores anchors, override AND tracks', () => {
    const { patterns, undo } = build();
    patterns.setMotionStep(0, { on: true, x: 0.1, y: 0.2 });
    patterns.setMotionAssign({ x: 'lfo.rate' });
    patterns.setMotionTrackParam(1, 'fx.reverb.mix');
    patterns.setMotionTrackStep(1, 6, { on: true, v: 0.55 });

    patterns.clearMotionBank();
    expect(patterns.motion[0]!.on).toBe(false);

    undo.undo('motion');
    expect(patterns.motion[0]!.on).toBe(true);
    expect(patterns.motionAssign(0)).toEqual({ x: 'lfo.rate' });
    expect(patterns.motionTrack(1)!.param).toBe('fx.reverb.mix');
    expect(patterns.motionTrack(1)!.steps[6]).toEqual({ on: true, v: 0.55 });
  });

  it('one Undo after Clear track restores that track', () => {
    const { patterns, undo } = build();
    patterns.setMotionTrackParam(0, 'fx.delay.mix');
    patterns.setMotionTrackStep(0, 2, { on: true, v: 0.9 });
    patterns.clearMotionTrack(0);
    expect(patterns.motionTrack(0)!.steps[2]!.on).toBe(false);

    undo.undo('motion');
    expect(patterns.motionTrack(0)!.steps[2]).toEqual({ on: true, v: 0.9 });
  });
});

describe('PatternUndo — scoped motion clears (step-grid-editing.md REQ-clear-menu-clears-in-bulk/REQ-one-bulk-action-one-undo-entry)', () => {
  it('one Undo after Clear bank restores every motion lane', () => {
    const { patterns, undo } = build();
    patterns.setMotionStep(1, { on: true, x: 0.2, y: 0.4 });
    patterns.setMotionTrackStep(0, 3, { on: true, v: 0.8 });
    patterns.setMotionTrackStep(1, 5, { on: true, v: 0.6 });

    patterns.clearMotionBank();
    undo.undo('motion');

    expect(patterns.motion[1]!.on).toBe(true);
    expect(patterns.motionTrack(0)!.steps[3]).toEqual({ on: true, v: 0.8 });
    expect(patterns.motionTrack(1)!.steps[5]).toEqual({ on: true, v: 0.6 });
  });

  it('a lane-scoped clear still costs exactly one undo entry', () => {
    const { patterns, undo } = build();
    patterns.setMotionTrackStep(1, 2, { on: true, v: 0.5 });
    patterns.setMotionTrackStep(1, 9, { on: true, v: 0.9 });
    const depth = () => undo.canUndo('motion');
    expect(depth()).toBe(true);

    patterns.clearMotionTrack(1);
    undo.undo('motion');            // reverses the whole clear
    expect(patterns.motionTrack(1)!.steps[2]!.on).toBe(true);
    expect(patterns.motionTrack(1)!.steps[9]!.on).toBe(true);
  });
});

describe('removing a bank prunes its history (banks.md REQ-a-bank-is-removed-only-when-unused)', () => {
  it('drops entries naming the removed bank and keeps the rest', () => {
    const { patterns, undo } = build();
    // One edit in bank A, then an edit in a freshly added bank E that we clear
    // again — so E is empty (removable) while undo history still names it.
    patterns.setSeqStep(0, 1, { on: true });
    patterns.addBank('seq');
    patterns.setSeqEditBank(MIN_BANK_COUNT);
    patterns.setSeqStep(0, 2, { on: true });
    patterns.clearSeqBank();
    expect(undo.canUndo('seq')).toBe(true);

    expect(patterns.removeBank('seq')).toBe(true);

    // The bank-E entries are gone; the bank-A edit is still undoable.
    undo.undo('seq');
    expect(patterns.seqBanks[0]![0]![1]!.on).toBe(false);
    expect(undo.canUndo('seq')).toBe(false);
    expect(patterns.seqBanks).toHaveLength(MIN_BANK_COUNT);
  });

  it('leaves the other machines alone', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(0, 3, { on: true });
    patterns.addBank('seq');
    patterns.removeBank('seq');
    expect(undo.canUndo('drum')).toBe(true);
  });

  it('never leaves an undo that would restore into a bank that is gone', () => {
    const { patterns, undo } = build();
    patterns.addBank('seq');
    patterns.setSeqEditBank(MIN_BANK_COUNT);
    patterns.setSeqStep(0, 0, { on: true });
    patterns.clearSeqBank();
    patterns.removeBank('seq');
    // Whatever is left must apply without throwing and without touching a bank
    // index past the count.
    while (undo.canUndo('seq')) undo.undo('seq');
    expect(patterns.seqBanks).toHaveLength(MIN_BANK_COUNT);
    expect(() => patterns.seq).not.toThrow();
  });
});

describe('PatternUndo — redo (pattern-undo.md REQ-each-machine-has-a-redo-stack)', () => {
  it('redoes an undone drum toggle, and the redone edit is undoable again', () => {
    const { patterns, undo } = build();
    expect(undo.canRedo('drum')).toBe(false);
    patterns.setDrumCell(3, 5, { on: true });
    undo.undo('drum');
    expect(undo.canRedo('drum')).toBe(true);

    undo.redo('drum');
    expect(patterns.drum[3]![5]!.on).toBe(true);
    expect(undo.canRedo('drum')).toBe(false);
    expect(undo.canUndo('drum')).toBe(true);
    undo.undo('drum');
    expect(patterns.drum[3]![5]!.on).toBe(false);
  });

  it('walks a run of edits back and forward in order, on every machine', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 2, { on: true, note: 71 });
    patterns.setSeqStep(0, 3, { on: true, note: 64 });
    patterns.setSamplerCell(1, 4, { on: true });
    patterns.setMotionStep(5, { on: true, x: 0.1, y: 0.9 });
    undo.undo('seq');
    undo.undo('seq');
    undo.undo('sampler');
    undo.undo('motion');
    expect(patterns.seq[0]![2]!.on).toBe(false);

    undo.redo('seq');
    expect(patterns.seq[0]![2]).toMatchObject({ on: true, note: 71 });
    expect(patterns.seq[0]![3]!.on).toBe(false);
    undo.redo('seq');
    expect(patterns.seq[0]![3]).toMatchObject({ on: true, note: 64 });
    undo.redo('sampler');
    expect(patterns.sampler[1]![4]!.on).toBe(true);
    undo.redo('motion');
    expect(patterns.motion[5]).toMatchObject({ on: true, x: 0.1, y: 0.9 });
  });

  it('a redone drag lands at its end value', () => {
    const { patterns, undo } = build();
    for (let v = 10; v <= 100; v += 10) patterns.setDrumCell(0, 0, { velocity: v / 100 });
    undo.undo('drum');
    undo.redo('drum');
    expect(patterns.drum[0]![0]!.velocity).toBe(1);
  });

  it('redo follows the change to its bank', () => {
    const { patterns, undo } = build();
    patterns.setSeqEditBank(1);
    patterns.setSeqStep(0, 0, { on: true, note: 60 });
    undo.undo('seq');
    patterns.setSeqEditBank(2);
    undo.redo('seq');
    expect(patterns.seqEditBank).toBe(1);
    expect(patterns.seqBanks[1]![0]![0]!.on).toBe(true);
    expect(patterns.seqBanks[2]![0]![0]!.on).toBe(false);
  });

  it('a redone bank copy restores the whole destination bank', () => {
    const { patterns, undo } = build();
    patterns.setDrumEditBank(1);
    patterns.setDrumCell(2, 7, { on: true });
    patterns.setDrumEditBank(0);
    const a = patterns.drumBanks[0]!.map((r) => r.map((c) => ({ ...c })));
    patterns.copyDrumBank(0, 1);
    undo.undo('drum');
    expect(patterns.drumBanks[1]![2]![7]!.on).toBe(true);
    undo.redo('drum');
    expect(patterns.drumBanks[1]).toEqual(a);
  });

  it('a redone motion copy brings back anchors, axis override and tracks', () => {
    const { patterns, undo } = build();
    patterns.setMotionStep(0, { on: true, x: 0.3, y: 0.4 });
    patterns.setMotionAssign({ x: 'lfo.rate' });
    patterns.setMotionTrackParam(1, 'fx.reverb.mix');
    patterns.setMotionTrackStep(1, 6, { on: true, v: 0.55 });
    patterns.setMotionEditBank(1);
    patterns.setMotionAssign({ y: 'filter.cutoff' });
    patterns.setMotionEditBank(0);
    patterns.copyMotionBank(0, 1);
    undo.undo('motion');
    expect(patterns.motionAssign(1)).toEqual({ y: 'filter.cutoff' });
    expect(patterns.motionTracks(1)[1]!.param).toBeUndefined();

    undo.redo('motion');
    expect(patterns.motionBank(1)[0]).toMatchObject({ on: true, x: 0.3, y: 0.4 });
    expect(patterns.motionAssign(1)).toEqual({ x: 'lfo.rate' });
    expect(patterns.motionTracks(1)[1]!.param).toBe('fx.reverb.mix');
    expect(patterns.motionTracks(1)[1]!.steps[6]).toEqual({ on: true, v: 0.55 });
  });

  it('redoes a bulk clear, a track param and a track step', () => {
    const { patterns, undo } = build();
    patterns.setMotionTrackParam(0, 'fx.delay.mix');
    patterns.setMotionTrackStep(0, 4, { on: true, v: 0.7 });
    undo.undo('motion');
    undo.undo('motion');
    undo.redo('motion');
    expect(patterns.motionTrack(0)!.param).toBe('fx.delay.mix');
    undo.redo('motion');
    expect(patterns.motionTrack(0)!.steps[4]).toEqual({ on: true, v: 0.7 });

    patterns.setDrumCell(3, 0, { on: true });
    patterns.clearDrumBank();
    undo.undo('drum');
    expect(patterns.drum[3]![0]!.on).toBe(true);
    undo.redo('drum');
    expect(patterns.drum.every((r) => r.every((c) => !c.on))).toBe(true);
  });

  it('captured redo state is isolated from later in-place mutation', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(0, 3, { on: true, velocity: 0.5 });
    undo.undo('drum');
    // Redo must hold its own copy, not a reference the store keeps writing.
    undo.redo('drum');
    patterns.setDrumCell(0, 3, { velocity: 0.9 });
    undo.undo('drum');
    expect(patterns.drum[0]![3]!.velocity).toBe(0.5);
  });

  it('respects the depth cap on the redo stack', () => {
    const { patterns, undo } = build({ depth: 3 });
    for (let s = 0; s < 3; s++) patterns.setDrumCell(3, s, { on: true });
    while (undo.canUndo('drum')) undo.undo('drum');
    let n = 0;
    while (undo.canRedo('drum')) { undo.redo('drum'); n++; }
    expect(n).toBe(3);
  });

  it('onChange fires when the redo stack changes', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(0, 3, { on: true });
    const fn = vi.fn();
    undo.onChange(fn);
    undo.undo('drum');
    expect(fn).toHaveBeenCalled();
    fn.mockClear();
    undo.redo('drum');
    expect(fn).toHaveBeenCalled();
  });

  it('redo with nothing undone is a no-op', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(0, 3, { on: true });
    undo.redo('drum');
    expect(patterns.drum[0]![3]!.on).toBe(true);
    expect(undo.canUndo('drum')).toBe(true);
  });
});

describe('PatternUndo — a new edit forgets redo (pattern-undo.md REQ-a-new-edit-forgets-redo)', () => {
  it('a new edit clears its own machine\'s redo, and only that one', () => {
    const { patterns, undo } = build();
    patterns.setDrumCell(3, 0, { on: true });
    patterns.setSeqStep(0, 0, { on: true });
    undo.undo('drum');
    undo.undo('seq');

    patterns.setDrumCell(3, 1, { on: true });
    expect(undo.canRedo('drum')).toBe(false);
    expect(undo.canRedo('seq')).toBe(true);
    undo.redo('seq');
    expect(patterns.seq[0]![0]!.on).toBe(true);
  });

  it('an edit right after a redo is its own undo step', () => {
    const { patterns, undo } = build();
    const v0 = patterns.drum[0]![0]!.velocity;
    patterns.setDrumCell(0, 0, { velocity: 0.3 });
    undo.undo('drum');
    undo.redo('drum');
    // Same cell, well inside the coalesce window.
    patterns.setDrumCell(0, 0, { velocity: 0.8 });

    undo.undo('drum');
    expect(patterns.drum[0]![0]!.velocity).toBe(0.3);
    undo.undo('drum');
    expect(patterns.drum[0]![0]!.velocity).toBe(v0);
  });

  it('restore() clears every redo stack', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 0, { on: true });
    patterns.setDrumCell(0, 0, { on: true });
    patterns.setSamplerCell(0, 0, { on: true });
    patterns.setMotionStep(0, { on: true });
    for (const m of ['seq', 'drum', 'sampler', 'motion'] as const) undo.undo(m);
    patterns.restore({});
    for (const m of ['seq', 'drum', 'sampler', 'motion'] as const) {
      expect(undo.canRedo(m)).toBe(false);
    }
  });

  it('removing a bank drops the redo entries that name it and keeps the rest', () => {
    const { patterns, undo } = build();
    patterns.setSeqStep(0, 1, { on: true });
    patterns.addBank('seq');
    patterns.setSeqEditBank(MIN_BANK_COUNT);
    patterns.setSeqStep(0, 2, { on: true });
    undo.undo('seq'); // bank E is empty again, its edit waits on redo
    patterns.setSeqEditBank(0);
    undo.undo('seq'); // bank A's edit waits on redo too
    expect(patterns.removeBank('seq')).toBe(true);

    undo.redo('seq');
    expect(patterns.seqBanks[0]![0]![1]!.on).toBe(true);
    expect(undo.canRedo('seq')).toBe(false);
    expect(patterns.seqBanks).toHaveLength(MIN_BANK_COUNT);
  });
});
