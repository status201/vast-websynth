import { createButton } from './button';
import type { PatternUndo, UndoMachine } from '../../state/pattern-undo';

/**
 * A machine's Undo and Redo buttons for its panel header (pattern-undo.md
 * REQ-each-panel-header-has-an-undo-button, REQ-each-panel-header-has-a-redo-button):
 * testids `undo-<machine>` / `redo-<machine>`, each disabled while its stack is
 * empty (the shared switch `:disabled` look). Redo is the one redo route on
 * touch, where Ctrl+Shift+Z does not exist. One factory for both, because the
 * entry chunk pays for every byte (runtime-performance.md).
 */
export function createUndoButtons(undo: PatternUndo, machine: UndoMachine): HTMLButtonElement[] {
  return [false, true].map((redo) => {
    const btn = createButton({
      label: redo ? 'Redo' : 'Undo',
      title: redo ? 'Redo the last undone grid edit (Ctrl+Shift+Z)' : 'Undo the last grid edit (Ctrl+Z)',
      testId: `${redo ? 'redo' : 'undo'}-${machine}`,
      onClick: () => undo.step(machine, redo),
    });
    const refresh = (): void => { btn.disabled = !undo.can(machine, redo); };
    refresh();
    undo.onChange(refresh);
    return btn;
  });
}
