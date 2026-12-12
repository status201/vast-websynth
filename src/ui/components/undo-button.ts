import { createButton } from './button';
import type { PatternUndo, UndoMachine } from '../../state/pattern-undo';

/**
 * Per-machine Undo button for the pattern panel headers (pattern-undo.md
 * REQ-each-panel-header-has-an-undo-button): testid `undo-<machine>`, disabled while that machine's stack is
 * empty (the shared switch `:disabled` look).
 */
export function createUndoButton(undo: PatternUndo, machine: UndoMachine): HTMLButtonElement {
  const btn = createButton({
    label: 'Undo',
    title: 'Undo the last grid edit (Ctrl+Z)',
    testId: `undo-${machine}`,
    onClick: () => undo.undo(machine),
  });
  const refresh = (): void => { btn.disabled = !undo.canUndo(machine); };
  refresh();
  undo.onChange(refresh);
  return btn;
}

/**
 * Its Redo sibling (pattern-undo.md REQ-each-panel-header-has-a-redo-button):
 * testid `redo-<machine>`, disabled while nothing undone is waiting. The one
 * redo route on touch, where Ctrl+Shift+Z does not exist.
 */
export function createRedoButton(undo: PatternUndo, machine: UndoMachine): HTMLButtonElement {
  const btn = createButton({
    label: 'Redo',
    title: 'Redo the last undone grid edit (Ctrl+Shift+Z)',
    testId: `redo-${machine}`,
    onClick: () => undo.redo(machine),
  });
  const refresh = (): void => { btn.disabled = !undo.canRedo(machine); };
  refresh();
  undo.onChange(refresh);
  return btn;
}
