// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { mountSongPanel } from './song-panel-harness';

/** arrangement.md REQ-a-removed-chain-bar-can-be-undone — ✕ removes at once and offers the bar back. */

const q = (testid: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
const click = (testid: string): void => q(testid)!.click();

afterEach(() => { document.body.innerHTML = ''; });

describe('the chain ✕', () => {
  it('removes at once with no dialog, and Undo puts the bar back with its transpose', () => {
    const { arrangement } = mountSongPanel();
    arrangement.setSeqChain([0, 1, 2], true, [0, 3, 0]);
    click('chain-chip-seq-1');
    click('chain-remove-seq');

    expect(q('dialog-confirm')).toBeNull();
    expect(arrangement.seq.steps).toEqual([0, 2]);
    const toast = q('chain-remove-toast-seq');
    expect(toast?.textContent).toContain('Removed bar 2 from the Sequencer chain');

    click('toast-action');
    expect(arrangement.seq.steps).toEqual([0, 1, 2]);
    expect(arrangement.seq.transpose).toEqual([0, 3, 0]);
  });

  it('Undo keeps what was added after the removal', () => {
    const { arrangement } = mountSongPanel();
    arrangement.setSeqChain([0, 1, 2], true);
    click('chain-chip-seq-1');
    click('chain-remove-seq');
    click('chain-add-seq-3'); // D, after the removal
    expect(arrangement.seq.steps).toEqual([0, 2, 3]);

    click('toast-action');
    expect(arrangement.seq.steps).toEqual([0, 1, 2, 3]);
  });

  it('a bar removed from the end goes back at the end of a lane that has since shrunk', () => {
    const { arrangement } = mountSongPanel();
    arrangement.setDrumChain([0, 1, 2], true);
    click('chain-chip-drum-2');
    click('chain-remove-drum');
    arrangement.setDrumChain([0], true); // shorter than where the bar was
    click('toast-action');
    expect(arrangement.drum.steps).toEqual([0, 2]);
  });
});
