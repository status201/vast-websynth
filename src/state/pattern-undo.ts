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
const cloneGrid = <T>(g: T[][]): T[][] => g.map((r) => r.map((c) => ({ ...c })));

/** A machine's history: [undo, redo]. `step(m, redo)` indexes it by the boolean. */
type Stacks = [UndoHistory<PatternMutation>, UndoHistory<PatternMutation>];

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
      return { ...m, before: cloneGrid(p.seqBank(m.bank)) };
    case 'drum-copy':
      return { ...m, before: cloneGrid(p.drumBank(m.bank)) };
    case 'sampler-copy':
      return { ...m, before: cloneGrid(p.samplerBank(m.bank)) };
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
  private readonly stacks = {} as Record<UndoMachine, Stacks>;
  private applying = false;
  /** Inside `step`: the two stack changes are announced once, at its end. */
  private quiet = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly patterns: PatternStore,
    opts?: { depth?: number; coalesceMs?: number },
  ) {
    for (const m of MACHINES) {
      const s: Stacks = [new UndoHistory(opts), new UndoHistory(opts)];
      for (const h of s) h.onChange(() => { if (!this.quiet) this.emit(); });
      this.stacks[m] = s;
    }

    patterns.onMutate((m) => {
      if (this.applying) return; // undo must never record undo (REQ-undo-ignores-its-own-mutations)
      const [undo, redo] = this.stacks[machineOf(m)];
      undo.push(m, coalesceKey(m));
      redo.clear(); // REQ-a-new-edit-forgets-redo
    });
    patterns.onBulkRestore(() => this.clearAll());
    // A bank can be empty *because it was cleared*, and a clear is undoable — so
    // history can still name a bank that has just been removed. Undoing into it
    // would restore through a clamped setter and land in the wrong bank, so the
    // unapplyable entries go (banks.md REQ-a-bank-is-removed-only-when-unused).
    // Only that machine's stack is touched, and only the entries naming that
    // bank: everything else is still perfectly undoable.
    patterns.onBankDrop((m, bank) => {
      for (const h of this.stacks[m]) h.drop((e) => e.bank === bank);
    });
  }

  /** Whether `step(m, redo)` would do anything. */
  can(m: UndoMachine, redo = false): boolean {
    return this.stacks[m][+redo]!.size > 0;
  }

  canUndo(m: UndoMachine): boolean { return this.can(m); }
  canRedo(m: UndoMachine): boolean { return this.can(m, true); }
  /** Revert the machine's most recent edit; no-op while its stack is empty. */
  undo(m: UndoMachine): void { this.step(m); }
  /** Re-apply the machine's most recently undone edit; no-op while there is none. */
  redo(m: UndoMachine): void { this.step(m, true); }

  clearAll(): void {
    for (const m of MACHINES) for (const h of this.stacks[m]) h.clear();
  }

  /**
   * Undo (or, with `redo`, redo) one step: pop it, keep what its address holds
   * now on the other stack, then apply it. The capture is pushed with no
   * coalesce key, so the next hand edit to the same cell starts a step of its
   * own (REQ-a-redone-step-never-coalesces). Listeners hear the press once.
   */
  step(m: UndoMachine, redo = false): void {
    const s = this.stacks[m];
    if (!this.can(m, redo)) return;
    this.quiet = this.applying = true;
    try {
      const entry = s[+redo]!.pop()!;
      s[+!redo]!.push(capture(this.patterns, entry));
      this.apply(entry);
    } finally {
      this.applying = this.quiet = false;
    }
    this.emit();
  }

  /** Fires whenever any machine's stack size changes (buttons repaint). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit(): void {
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
