import { describe, it, expect, beforeEach } from 'vitest';
import { createModMatrixWindowController } from '../../src/ui/components/mod-matrix-window';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { MOD_SRC, MOD_DST, MOD_ROWS, MOD_SOURCE_LABELS, MOD_DEST_LABELS } from '../../src/state/mod-routing';
import dropdownStyles from '../../src/ui/styles/dropdown.module.css';
import { openDd } from './open-dropdown';

/**
 * specs/features/mod-matrix.md — the window.
 *
 * The controller builds lazily on first open, so every test opens it first. That is
 * the behaviour, not a workaround: a window nobody has opened must cost nothing.
 */
// A FloatingWindow mounts itself into `document.body`, which jsdom shares across
// tests in a file — without this every `build()` would leave its window behind and
// `querySelector` would keep finding the first one.
beforeEach(() => { document.body.innerHTML = ''; });

async function build() {
  const bus = new ParamBus();
  registerDefaults(bus);
  const win = createModMatrixWindowController(bus);
  await win.toggle();                 // builds + opens
  const root = document.querySelector<HTMLElement>('[data-testid="mod-window"]')!;
  return { bus, win, root };
}

const byId = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

/** An option button inside a row's destination picker, by label. */
function destOption(root: HTMLElement, row: number, label: string): HTMLButtonElement {
  return [...openDd(byId(root, `mod-dst-${row}`)).querySelectorAll<HTMLButtonElement>('button')]
    .find((b) => b.textContent === label)!;
}

describe('mod matrix window', () => {
  it('builds nothing until it is first opened', async () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const win = createModMatrixWindowController(bus);
    expect(document.querySelector('[data-testid="mod-window"]')).toBeNull();
    expect(win.isOpen()).toBe(false);
    await win.toggle();
    expect(document.querySelector('[data-testid="mod-window"]')).not.toBeNull();
  });

  it('shows eight rows: the two LFOs, then the six free ones (REQ-eight-rows-two-grandfathered)', async () => {
    const { root } = await build();
    for (let r = 0; r < MOD_ROWS + 2; r++) expect(byId(root, `mod-row-${r}`), `row ${r}`).toBeTruthy();
    expect(root.querySelector('[data-testid="mod-row-8"]')).toBeNull();
  });

  it('stands the two macro knobs above the rows (REQ-a-macro-is-a-value-with-no-target)', async () => {
    const { bus, root } = await build();
    const macros = byId(root, 'mod-macros');
    expect(macros.querySelector('[data-testid="knob-macro.a"]')).not.toBeNull();
    expect(macros.querySelector('[data-testid="knob-macro.b"]')).not.toBeNull();
    expect(macros.compareDocumentPosition(byId(root, 'mod-row-0')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    bus.hold('motion', 'macro.a', 0.5); // what a lane is doing shows on the knob
    expect(macros.querySelector('[data-testid="knob-macro.a"] [role="slider"]')!.getAttribute('aria-valuenow')).toBe('0.5');
  });

  it('gives the LFO rows no source picker, because their source cannot change', async () => {
    const { root } = await build();
    // A dropdown with one option is a control that lies about being a choice.
    expect(root.querySelector('[data-testid="mod-src-0"]')).toBeNull();
    expect(root.querySelector('[data-testid="mod-src-1"]')).toBeNull();
    expect(byId(root, 'mod-src-2')).toBeTruthy();
  });

  it('binds the LFO rows to their OWN params, not to mod.* (REQ-eight-rows-two-grandfathered)', async () => {
    const { root } = await build();
    // This is the whole back-compat story: no migration, because nothing moved.
    expect(root.querySelector('[data-testid="knob-lfo.amount"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="knob-lfo2.amount"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="knob-mod.0.amt"]')).not.toBeNull();
  });

  it('writes a chosen source through to the bus', async () => {
    const { bus, root } = await build();
    const opt = [...openDd(byId(root, 'mod-src-2')).querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === MOD_SOURCE_LABELS[MOD_SRC.lfo1]!)!;
    opt.click();
    expect(bus.get('mod.0.src')).toBe(MOD_SRC.lfo1);
  });

  it('repaints from the bus, so a preset load is reflected without a click', async () => {
    const { bus, root } = await build();
    bus.set('mod.0.src', MOD_SRC.random);
    // The toggle draws its own caret, so match the label rather than the whole text.
    const shown = byId(root, 'mod-src-2').querySelector('button')!.textContent!;
    expect(shown).toContain(MOD_SOURCE_LABELS[MOD_SRC.random]!);
  });
});

describe('mod matrix window — the per-voice rule (REQ-per-voice-sources-cannot-drive-bus-destinations)', () => {
  const PAN = MOD_DEST_LABELS[MOD_DST.pan]!;

  it('greys pan while the source is per-voice, and says why', async () => {
    const { bus, root } = await build();
    expect(destOption(root, 2, PAN).disabled).toBe(false);

    bus.set('mod.0.src', MOD_SRC.filEnv);
    expect(destOption(root, 2, PAN).disabled).toBe(true);
    // Greyed, never removed — the list must not reflow — and the reason is readable
    // without hover.
    expect(destOption(root, 2, PAN).isConnected).toBe(true);
    expect(byId(root, 'mod-dst-2').title).toContain('per-voice');
  });

  it('frees pan again for a global source', async () => {
    const { bus, root } = await build();
    bus.set('mod.0.src', MOD_SRC.velocity);
    expect(destOption(root, 2, PAN).disabled).toBe(true);
    bus.set('mod.0.src', MOD_SRC.lfo2);
    expect(destOption(root, 2, PAN).disabled).toBe(false);
    expect(byId(root, 'mod-dst-2').title).toBe('');
  });

  it('leaves every other destination selectable under a per-voice source', async () => {
    const { bus, root } = await build();
    bus.set('mod.0.src', MOD_SRC.ampEnv);
    for (const label of MOD_DEST_LABELS.filter((l) => l !== PAN)) {
      expect(destOption(root, 2, label).disabled, label).toBe(false);
    }
  });
});

describe('mod matrix window — idle rows (motion-panel.md REQ-single-param-lanes-below-the-xy-lane)', () => {
  it('never dims the row itself, or its own pickers become unreachable', async () => {
    const { root } = await build();
    const row = byId(root, 'mod-row-2');
    // The row carries the idle class, but the SOURCE picker must stay full-strength:
    // it is the one control you need in order to leave the idle state.
    const src = byId(root, 'mod-src-2');
    expect(src.getAttribute('disabled')).toBeNull();
    expect(row.contains(src)).toBe(true);
  });

  it('marks an assigned row as no longer idle', async () => {
    const { bus, root } = await build();
    const row = byId(root, 'mod-row-2');
    const idle = row.className;
    bus.set('mod.0.src', MOD_SRC.lfo1);
    expect(row.className).not.toBe(idle);
  });

  // mod-matrix.md v5 regression: the idle fade used to land on the destination
  // picker's ROOT, which faded its open option list with it (dropdown.md
  // REQ-a-dropdown-can-be-dimmed). The dim must ride the toggle instead.
  it.each([
    ['free row', 'mod-dst-2', 'mod.0.src', MOD_SRC.lfo1],
    ['LFO row', 'mod-dst-1', 'lfo2.dest', 1],
  ])('dims an idle %s’s destination on its toggle, never its root', async (_kind, id, param, assigned) => {
    const { bus, root } = await build();
    const dst = byId(root, id);
    const toggle = dst.querySelector('button')!;
    const rootClasses = dst.className;

    expect(toggle.classList.contains(dropdownStyles.dimmed!)).toBe(true);
    expect(dst.classList.contains(dropdownStyles.dimmed!)).toBe(false);

    bus.set(param, assigned);
    expect(toggle.classList.contains(dropdownStyles.dimmed!)).toBe(false);
    expect(dst.className).toBe(rootClasses);
  });

  it('treats an LFO row with no destination as idle too', async () => {
    const { bus, root } = await build();
    const row = byId(root, 'mod-row-0');
    const idle = row.className;
    bus.set('lfo.dest', 1);            // cutoff
    expect(row.className).not.toBe(idle);
  });
});

describe('mod matrix window — the boundary is stated (ADR-017)', () => {
  it('says where to go for the params the matrix does not reach', async () => {
    const { root } = await build();
    const hint = byId(root, 'mod-hint').textContent!;
    // Without this the short destination list reads as a missing feature.
    expect(hint).toMatch(/Motion/);
    expect(hint).toMatch(/XY Pad/);
  });
});
