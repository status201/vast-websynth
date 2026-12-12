# Per-machine pattern undo

```yaml
id: pattern-undo
status: implemented
version: 2
owner: websynth
related:
  - architecture
  - song-mode          # loads clear the stacks (bulk restore)
  - banks              # bank copies are undoable
  - session-autosave   # song-level undo; complementary, never overlapping
source:
  - src/state/patterns.ts        # onMutate / onBulkRestore hooks
  - src/state/undo.ts            # generic UndoHistory<T>
  - src/state/pattern-undo.ts    # PatternUndo controller
  - src/ui/components/undo-button.ts   # Undo + Redo buttons
  - src/ui/panels/seq-panel.ts
  - src/ui/panels/drum-panel.ts
  - src/ui/panels/sampler-panel.ts
  - src/ui/panels/motion-panel.ts
  - src/ui/shortcuts.ts          # Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y routing
  - src/ui/ui-bridge.ts          # undoActiveMachine / redoActiveMachine
  - src/ui/shell/pattern-row.ts  # tab → machine routing
  - src/ui/components/tabs.ts    # activeId getter
```

## Background / Why

Editing a step grid was irreversible: a mis-click, a fat-fingered paint over a
per-step setting, or a bank Copy over the wrong slot silently destroyed work.
Each machine (seq / drum / sampler / motion) now carries an undo stack for its
grid edits, and a redo stack beside it — panel Undo and Redo buttons plus
Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z scoped to the active machine tab. Anyone who
has undo expects redo: without it an undo pressed once too often costs the
edit it was meant to keep. Song-level destruction (loads) is covered separately by the
`session-autosave` toast; the two layers never overlap: a load *clears* the
machine stacks.

## Requirements

- **REQ-four-independent-undo-stacks** — Four independent undo stacks
  (seq/drum/sampler/motion), depth 50, each paired with its own redo stack
  (REQ-each-machine-has-a-redo-stack).
- **REQ-capture-happens-at-the-mutation-entry** — Capture happens at the
  `PatternStore` mutation entry points via a new `onMutate` hook, so every
  caller (panel clicks, `StepSettingsEditor`, the seq note dial, motion pads,
  `BankBar` copies) is covered without per-call-site wiring. Captured `before`
  state is always a **clone** — the store mutates cells in place.
- **REQ-cloning-is-skipped-without-a-listener** — Pre-state cloning is skipped
  entirely when no `onMutate` listener is registered (zero cost for
  headless/store-only users).
- **REQ-same-target-edits-coalesce** — Same-target edits within a refreshing 400
  ms window coalesce into one undo step (oldest `before` wins) — a slider drag,
  note-dial drag, or motion-pad drag is ONE undo. Known quirk: double-toggling
  one cell within the window coalesces to a net no-op entry. Bank copies never
  coalesce.
- **REQ-undo-applies-into-its-own-bank** — Undo applies into the **bank the
  change was made in**: if the edit bank moved since, undo switches it back
  first, so the revert is always visible. Application goes through the standard
  setters (normal listeners repaint panels and arm the session autosave).
- **REQ-undo-restores-a-copied-bank** — Bank Copy is undoable: the destination
  bank's full prior contents restore (motion copies also restore the per-bank
  axis override).
- **REQ-restore-fires-a-bulk-hook** — `PatternStore.restore()` fires a new
  `onBulkRestore` hook; `PatternUndo` clears **all** stacks on it. Song load /
  import / New / boot recovery / session-undo therefore reset machine undo
  (stale banks would otherwise lie).
- **REQ-undo-ignores-its-own-mutations** — `PatternUndo` ignores mutations it
  applies itself (an `applying` latch), so undo never records undo.
- **REQ-each-panel-header-has-an-undo-button** — UI: an Undo button per machine
  panel header (testids `undo-seq` / `undo-drum` / `undo-sampler` /
  `undo-motion`), disabled while that stack is empty.
- **REQ-ctrl-z-undoes-the-active-machine** — Ctrl/Cmd+Z triggers undo for the
  **active machine tab** only (tab ids seq/drums/sampler/motion); inert on the
  Arp/Song tabs, inside editable fields (native text undo preserved), and with
  Shift/Alt held. `preventDefault` only when an undo actually ran.
- **REQ-sample-name-is-not-captured** — `setSampleName` is deliberately NOT
  captured: undoing a slot name without its decoded buffer would lie about what
  plays. Sample identity rides the session-level undo (session-autosave.md
  REQ-undo-restores-the-stashed-file).
- **REQ-each-machine-has-a-redo-stack** — Undo first captures what the entry's
  address holds **now** — the same mutation kind over the same cells, as a
  clone — then applies the entry and pushes the capture onto the machine's redo
  stack (depth 50). Redo is the mirror: capture, apply, push the capture back
  onto the undo stack. Redo applies into its own bank exactly as undo does
  (REQ-undo-applies-into-its-own-bank), and a redone bank copy restores the
  whole bank, axis override and tracks included. Neither direction records
  through `onMutate` (REQ-undo-ignores-its-own-mutations).
- **REQ-a-new-edit-forgets-redo** — Any mutation `PatternUndo` records clears
  that machine's redo stack, and only that machine's: an undone drum edit
  stays redoable while the sequencer is edited. Whatever clears or prunes the
  undo stacks does the same to the redo stacks — a bulk restore
  (REQ-restore-fires-a-bulk-hook) and a removed bank (banks.md
  REQ-a-bank-is-removed-only-when-unused).
- **REQ-a-redone-step-never-coalesces** — The entry a redo pushes back onto the
  undo stack carries no coalesce key, so an edit to the same cell right after a
  redo is a step of its own (REQ-same-target-edits-coalesce never merges a new
  edit into a redone one).
- **REQ-each-panel-header-has-a-redo-button** — A Redo button sits right after
  each machine's Undo button (testids `redo-seq` / `redo-drum` /
  `redo-sampler` / `redo-motion`), disabled while that machine's redo stack is
  empty. It is the only route on touch, where there is no keyboard.
- **REQ-ctrl-shift-z-redoes-the-active-machine** — Ctrl/Cmd+Shift+Z, and
  Ctrl+Y, redo for the active machine tab, scoped and gated exactly as Ctrl+Z
  (REQ-ctrl-z-undoes-the-active-machine): inert on Arp/Song, inside editable
  fields and with Alt held, `preventDefault` only when a redo ran. Cmd+Y is not
  bound — macOS browsers open History on it.
- **REQ-redo-carries-steps-only** — Like undo, redo carries steps and never a
  sample. The sampler's slot Clear row ejects the file too and owns its own
  reversal (step-grid-editing.md REQ-one-bulk-action-one-undo-entry); redoing
  after that row's Undo clears the slot's steps again but leaves the file
  loaded.

## Technical design

### Contract / public interface

```ts
// state/patterns.ts (additions)
export type PatternMutation =
  | { kind: 'seq';     bank: number; track: number; index: number; before: SeqStep }
  | { kind: 'drum';    bank: number; track: number; step: number; before: DrumCell }
  | { kind: 'sampler'; bank: number; slot: number;  step: number; before: SamplerStep }
  | { kind: 'motion';  bank: number; index: number; before: MotionStep }
  | { kind: 'motion-assign'; bank: number; before: MotionAssign | null }
  | { kind: 'motion-track';       bank: number; track: number; index: number; before: MotionTrackStep }
  | { kind: 'motion-track-param'; bank: number; track: number; before: string | undefined }
  | { kind: 'seq-copy';     bank: number; before: SeqStep[][] }
  | { kind: 'drum-copy';    bank: number; before: DrumCell[][] }
  | { kind: 'sampler-copy'; bank: number; before: SamplerStep[][] }
  | { kind: 'motion-copy';  bank: number; before: MotionStep[]; beforeAssign: MotionAssign | null;
                            beforeTracks: MotionTrack[] };
onMutate(fn: (m: PatternMutation) => void): () => void;
onBulkRestore(fn: () => void): () => void;   // fired at the start of restore()

// state/undo.ts
export class UndoHistory<T> {
  constructor(opts?: { depth?: number /* 50 */; coalesceMs?: number /* 400 */ });
  push(entry: T, coalesceKey?: string, now?: number): void;
  pop(): T | undefined;      // resets the coalesce window
  clear(): void;
  get size(): number;
  onChange(fn: () => void): () => void;   // fires when size changes
}

// state/pattern-undo.ts
export type UndoMachine = 'seq' | 'drum' | 'sampler' | 'motion';
export class PatternUndo {
  constructor(patterns: PatternStore, opts?: { depth?: number; coalesceMs?: number });
  canUndo(m: UndoMachine): boolean;
  undo(m: UndoMachine): void;   // no-op when empty
  canRedo(m: UndoMachine): boolean;
  redo(m: UndoMachine): void;   // no-op when empty
  can(m: UndoMachine, redo?: boolean): boolean;   // canUndo / canRedo by flag
  step(m: UndoMachine, redo?: boolean): void;     // undo / redo by flag
  clearAll(): void;
  onChange(fn: () => void): () => void;   // either stack of any machine
}

// ui/components/undo-button.ts
export function createUndoButtons(undo: PatternUndo, machine: UndoMachine): HTMLButtonElement[];  // [Undo, Redo]

// ui/ui-bridge.ts — each returns whether it ran
undoActiveMachine = (): boolean => false;
redoActiveMachine = (): boolean => false;
```

### Layer touchpoints & ordering

- `main.ts` constructs `PatternUndo(engine.patterns)` next to the other pure
  state (session/xy) — it is NOT part of `StudioApi` — and threads it through
  `mountApp` → `buildPatternRow` → the four machine panels; it also joins the
  dev-only `__synth` bridge for E2E.
- `shell/pattern-row.ts` (`buildPatternRow`) assigns `bridge.undoActiveMachine`
  and `bridge.redoActiveMachine`, both mapping `TabContainer.activeId` →
  machine; `shortcuts.ts` handles Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y
  **before** its generic modifier bail-out.
- The redo capture reads the live banks through the store's by-bank readers
  (`seqBank(i)`, `drumBank(i)`, `samplerBank(i)`, `motionBank(i)`,
  `motionAssign(i)`, `motionTracks(i)`), so it needs no new `PatternStore`
  surface and leaves the edit bank where it is until the apply moves it.
- Coalesce keys: `seq:<bank>:<track>:<index>`, `drum:<bank>:<track>:<step>`,
  `sampler:<bank>:<slot>:<step>`, `motion:<bank>:<index>`,
  `motion-assign:<bank>`, `motion-track:<bank>:<track>:<index>`,
  `motion-track-param:<bank>:<track>`; copies pass no key. Every key names the
  full address of the cell, so two edits coalesce only when they are the *same*
  cell — a drag across a row is one entry per cell, and the same cell nudged
  twice is one.
- `restore()` fires `onBulkRestore` and never emits `onMutate` (it writes
  cells directly, bypassing the setters) — that separation is what keeps
  song loads out of machine undo by construction.

### Persistence

None. Undo and redo stacks are session-only, in-memory, and cleared by any bulk
restore. Deliberately not persisted.

## Scenarios (BDD)

```gherkin
Scenario: a mis-clicked step is one Undo away
  Given a drum cell toggled on by mistake
  When the user clicks the drum panel's Undo (or Ctrl+Z on the drum tab)
  Then the cell returns to its prior state
# pinned by: tests/state/pattern-undo.test.ts, e2e/pattern-undo.spec.ts

Scenario: a slider drag is a single undo step
  Given a StepSettingsEditor velocity drag emitting many set() calls
  When the user undoes once
  Then the cell's settings return to their pre-drag values
# pinned by: tests/state/pattern-undo.test.ts (coalescing)

Scenario: undo follows the change to its bank
  Given an edit made in bank A and the edit bank now on B
  When the user undoes
  Then the edit bank switches back to A and the cell reverts there
# pinned by: tests/state/pattern-undo.test.ts, e2e/pattern-undo.spec.ts

Scenario: bank copy is undoable
  Given bank B holding a pattern and Copy A→B performed
  When the user undoes
  Then bank B's prior pattern (and, for motion, its axis override) is back
# pinned by: tests/state/pattern-undo.test.ts

Scenario: a song load clears machine undo
  Given non-empty undo stacks
  When any song apply runs PatternStore.restore()
  Then every machine stack is empty and the Undo buttons disable
# pinned by: tests/state/pattern-undo.test.ts, e2e/pattern-undo.spec.ts

Scenario: Ctrl+Z in a text field keeps native undo
  Given focus inside the sampler's name input
  When the user presses Ctrl+Z
  Then the field's native undo runs and no pattern undo fires
# pinned by: tests/ui/shortcuts.test.ts

Scenario: an undo pressed once too often is one Redo away
  Given a drum cell toggled on and then undone
  When the user clicks the drum panel's Redo (or Ctrl+Shift+Z / Ctrl+Y on the drum tab)
  Then the cell is on again and the edit is undoable once more
# pinned by: tests/state/pattern-undo.test.ts, e2e/pattern-undo.spec.ts

Scenario: redo follows the change to its bank
  Given an edit made in bank A, undone, and the edit bank now on B
  When the user redoes
  Then the edit bank switches back to A and the edit is back there
# pinned by: tests/state/pattern-undo.test.ts

Scenario: a redone bank copy restores the whole bank
  Given Copy A→B performed and undone
  When the user redoes
  Then bank B holds A's pattern again (for motion: its anchors, axis override and tracks)
# pinned by: tests/state/pattern-undo.test.ts

Scenario: a new edit forgets redo on its own machine only
  Given an undone drum edit and an undone seq edit
  When the user edits a drum cell
  Then drum Redo disables and seq Redo still redoes
# pinned by: tests/state/pattern-undo.test.ts

Scenario: an edit right after a redo is its own undo step
  Given a cell edited, undone and redone
  When the same cell is edited again within the coalesce window
  Then one undo reverts only the new edit, and a second reverts the redone one
# pinned by: tests/state/pattern-undo.test.ts

Scenario: a song load or a removed bank clears redo too
  Given undone edits waiting on the redo stacks
  When a song apply runs PatternStore.restore() (or the bank they name is removed)
  Then the redo stacks are empty (or lose just that bank's entries)
# pinned by: tests/state/pattern-undo.test.ts

Scenario: Ctrl+Shift+Z is scoped like Ctrl+Z
  Given the Arp tab active, or focus in a text field, or Alt held
  When the user presses Ctrl+Shift+Z or Ctrl+Y
  Then no pattern redo fires and the key is left to the browser
# pinned by: tests/ui/shortcuts.test.ts
```

## Tests & verification

- Unit: `tests/state/undo.test.ts`, `tests/state/pattern-undo.test.ts`,
  `tests/state/patterns.test.ts` (onMutate/onBulkRestore),
  `tests/ui/shortcuts.test.ts` — `npm test`
- E2E: `e2e/pattern-undo.spec.ts` — `npm run e2e`
- Typecheck: `npm run typecheck`
- Dev-bridge assertions: `window.__synth.patternUndo.canUndo('drum')` /
  `canRedo('drum')` (DEV only)

## Open questions / future

- Undo for arrangement-chain edits (per-lane) — separate surface, separate
  spec if wanted.
