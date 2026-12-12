import type { PatternStore, PatternMutation } from './patterns';
import type { MotionTrack } from './pattern-model';
import { UndoHistory } from './undo';

/**
 * Per-machine step-grid undo (`specs/features/pattern-undo.md`): four
 * independent stacks (seq/drum/sampler/motion) recording the pre-state of
 * every `PatternStore` mutation via its `onMutate` hook, so every caller —
 * panel clicks, StepSettingsEditor drags, the seq note dial, motion pads,
 * BankBar copies — is covered at one choke point. `restore()` (song load /
 * import / New / session-undo) fires `onBulkRestore`, which clears all
 * stacks: stale bank history must never survive a load.
 *
 * Undo applies into the bank the change was made in — switching the edit
 * bank back first when needed — through the standard setters, so panels
 * repaint and the session autosave arms exactly as for a hand edit.
 *
 * Each machine also keeps a redo stack (REQ-each-machine-has-a-redo-stack):
 * undo and redo both capture what the entry's address holds now before
 * applying it, and push that capture onto the other stack. A new recorded
 * edit forgets the machine's redo (REQ-a-new-edit-forgets-redo).
 */
export type UndoMachine = 'seq' | 'drum' | 'sampler' | 'motion';

const MACHINES: readonly UndoMachine[] = ['seq', 'drum', 'sampler', 'motion'];

const cloneTrack = (t: MotionTrack): MotionTrack => ({ ...t, steps: t.steps.map((s) => ({ ...s })) });

/**
 * What `m`'s address holds in the store right now, as the same kind of
 * mutation — the entry that reverses applying `m`. Reads the bank by index, so
 * the edit bank stays put until `apply` moves it (REQ-each-machine-has-a-redo-stack).
 */
function capture(p: PatternStore, m: PatternMutation): PatternMutation {
  switch (m.kind) {
    case 'seq':
      return { ...m, before: { ...p.seqBank(m.bank)[m.track]![m.index]! } };
    case 'drum':
      return { ...m, before: { ...p.drumBank(m.bank)[m.track]![m.step]! } };
    case 'sampler':
      return { ...m, before: { ...p.samplerBank(m.bank)[m.slot]![m.step]! } };
    case 'motion':
      return { ...m, before: { ...p.motionBank(m.bank)[m.index]! } };
    case 'motion-assign': {
      const a = p.motionAssign(m.bank);
      return { ...m, before: a ? { ...a } : null };
    }
    case 'motion-track':
      return { ...m, before: { ...p.motionTracks(m.bank)[m.track]!.steps[m.index]! } };
    case 'motion-track-param':
      return { ...m, before: p.motionTracks(m.bank)[m.track]!.param };
    case 'seq-copy':
      return { ...m, before: p.seqBank(m.bank).map((r) => r.map((s) => ({ ...s }))) };
    case 'drum-copy':
      return { ...m, before: p.drumBank(m.bank).map((r) => r.map((c) => ({ ...c }))) };
    case 'sampler-copy':
      return { ...m, before: p.samplerBank(m.bank).map((r) => r.map((c) => ({ ...c }))) };
    case 'motion-copy': {
      const a = p.motionAssign(m.bank);
      return {
        ...m,
        before: p.motionBank(m.bank).map((s) => ({ ...s })),
        beforeAssign: a ? { ...a } : null,
        beforeTracks: p.motionTracks(m.bank).map(cloneTrack),
      };
    }
  }
}

function machineOf(m: PatternMutation): UndoMachine {
  switch (m.kind) {
    case 'seq': case 'seq-copy': return 'seq';
    case 'drum': case 'drum-copy': return 'drum';
    case 'sampler': case 'sampler-copy': return 'sampler';
    default: return 'motion';
  }
}

/** Same-target key so a drag coalesces into one undo step; copies never do. */
function coalesceKey(m: PatternMutation): string | undefined {
  switch (m.kind) {
    case 'seq': return `seq:${m.bank}:${m.track}:${m.index}`;
    case 'drum': return `drum:${m.bank}:${m.track}:${m.step}`;
    case 'sampler': return `sampler:${m.bank}:${m.slot}:${m.step}`;
    case 'motion': return `motion:${m.bank}:${m.index}`;
    case 'motion-assign': return `motion-assign:${m.bank}`;
    case 'motion-track': return `motion-track:${m.bank}:${m.track}:${m.index}`;
    case 'motion-track-param': return `motion-track-param:${m.bank}:${m.track}`;
    default: return undefined;
  }
}

export class PatternUndo {
  private readonly stacks: Record<UndoMachine, UndoHistory<PatternMutation>>;
  private readonly redoStacks: Record<UndoMachine, UndoHistory<PatternMutation>>;
  private applying = false;
  /** Inside `step`: stack changes are noted, and announced once at the end. */
  private batching = false;
  private pending = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly patterns: PatternStore,
    opts?: { depth?: number; coalesceMs?: number },
  ) {
    this.stacks = {
      seq: new UndoHistory(opts),
      drum: new UndoHistory(opts),
      sampler: new UndoHistory(opts),
      motion: new UndoHistory(opts),
    };
    this.redoStacks = {
      seq: new UndoHistory(opts),
      drum: new UndoHistory(opts),
      sampler: new UndoHistory(opts),
      motion: new UndoHistory(opts),
    };
    for (const m of MACHINES) {
      this.stacks[m].onChange(() => this.changed());
      this.redoStacks[m].onChange(() => this.changed());
    }

    patterns.onMutate((m) => {
      if (this.applying) return; // undo must never record undo (REQ-undo-ignores-its-own-mutations)
      const machine = machineOf(m);
      this.stacks[machine].push(m, coalesceKey(m));
      this.redoStacks[machine].clear(); // REQ-a-new-edit-forgets-redo
    });
    patterns.onBulkRestore(() => this.clearAll());
    // A bank can be empty *because it was cleared*, and a clear is undoable — so
    // history can still name a bank that has just been removed. Undoing into it
    // would restore through a clamped setter and land in the wrong bank, so the
    // unapplyable entries go (banks.md REQ-a-bank-is-removed-only-when-unused).
    // Only that machine's stack is touched, and only the entries naming that
    // bank: everything else is still perfectly undoable.
    patterns.onBankDrop((m, bank) => {
      this.stacks[m].drop((e) => e.bank === bank);
      this.redoStacks[m].drop((e) => e.bank === bank);
    });
  }

  canUndo(m: UndoMachine): boolean {
    return this.stacks[m].size > 0;
  }

  canRedo(m: UndoMachine): boolean {
    return this.redoStacks[m].size > 0;
  }

  /** Revert the machine's most recent edit; no-op while its stack is empty. */
  undo(machine: UndoMachine): void {
    this.step(this.stacks[machine], this.redoStacks[machine]);
  }

  /** Re-apply the machine's most recently undone edit; no-op while there is none. */
  redo(machine: UndoMachine): void {
    this.step(this.redoStacks[machine], this.stacks[machine]);
  }

  clearAll(): void {
    for (const m of MACHINES) {
      this.stacks[m].clear();
      this.redoStacks[m].clear();
    }
  }

  /**
   * Pop `from`, keep what its address holds now on `to`, then apply it. The
   * capture is pushed with no coalesce key, so the next hand edit to the same
   * cell starts a step of its own (REQ-a-redone-step-never-coalesces).
   */
  private step(
    from: UndoHistory<PatternMutation>, to: UndoHistory<PatternMutation>,
  ): void {
    if (from.size === 0) return;
    // One press moves an entry between two stacks: listeners hear it once.
    this.batching = true;
    try {
      const entry = from.pop()!;
      const inverse = capture(this.patterns, entry);
      this.applying = true;
      try {
        this.apply(entry);
      } finally {
        this.applying = false;
      }
      to.push(inverse);
    } finally {
      this.batching = false;
    }
    if (this.pending) this.emit();
  }

  private changed(): void {
    if (this.batching) this.pending = true;
    else this.emit();
  }

  /** Fires whenever any machine's stack size changes (buttons repaint). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(): void {
    this.pending = false;
    for (const l of this.listeners) l();
  }

  /**
   * Write an entry's pre-state back through the standard setters. Mutations
   * always target the edit bank, so first navigate the edit bank to the
   * entry's bank (REQ-undo-applies-into-its-own-bank) — the revert is then visible where it happens.
   */
  private apply(entry: PatternMutation): void {
    const p = this.patterns;
    switch (entry.kind) {
      case 'seq':
        p.setSeqEditBank(entry.bank);
        p.setSeqStep(entry.track, entry.index, { ...entry.before });
        break;
      case 'drum':
        p.setDrumEditBank(entry.bank);
        p.setDrumCell(entry.track, entry.step, { ...entry.before });
        break;
      case 'sampler':
        p.setSamplerEditBank(entry.bank);
        p.setSamplerCell(entry.slot, entry.step, { ...entry.before });
        break;
      case 'motion':
        p.setMotionEditBank(entry.bank);
        p.setMotionStep(entry.index, { ...entry.before });
        break;
      case 'motion-assign':
        p.setMotionEditBank(entry.bank);
        p.setMotionAssign(entry.before ? { ...entry.before } : null);
        break;
      case 'seq-copy':
        p.setSeqEditBank(entry.bank);
        entry.before.forEach((row, t) => row.forEach((s, i) => p.setSeqStep(t, i, { ...s })));
        break;
      case 'drum-copy':
        p.setDrumEditBank(entry.bank);
        entry.before.forEach((row, t) => row.forEach((c, s) => p.setDrumCell(t, s, { ...c })));
        break;
      case 'sampler-copy':
        p.setSamplerEditBank(entry.bank);
        entry.before.forEach((row, t) => row.forEach((c, s) => p.setSamplerCell(t, s, { ...c })));
        break;
      case 'motion-track':
        p.setMotionEditBank(entry.bank);
        p.setMotionTrackStep(entry.track, entry.index, { ...entry.before });
        break;
      case 'motion-track-param':
        p.setMotionEditBank(entry.bank);
        p.setMotionTrackParam(entry.track, entry.before ?? null);
        break;
      case 'motion-copy':
        p.setMotionEditBank(entry.bank);
        entry.before.forEach((s, i) => p.setMotionStep(i, { ...s }));
        p.setMotionAssign(entry.beforeAssign ? { ...entry.beforeAssign } : null);
        // The extra tracks ride in the same entry, so one press restores the
        // whole bank — anchors, axis override and tracks (REQ-extra-single-param-tracks-per-bank).
        entry.beforeTracks.forEach((t, ti) => {
          p.setMotionTrackParam(ti, t.param ?? null);
          t.steps.forEach((s, i) => p.setMotionTrackStep(ti, i, { ...s }));
        });
        break;
    }
  }
}
