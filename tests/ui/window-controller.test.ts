// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createWindowController, windowDoor } from '../../src/ui/components/window-controller';
import { FloatingWindow } from '../../src/ui/components/floating-window';

/** floating-window.md REQ-one-controller-many-doors. */
beforeEach(() => { document.body.innerHTML = ''; });

const windows = () => document.querySelectorAll('[data-testid="w"]');
const closeX = () => document.querySelector<HTMLButtonElement>(`[data-testid="w"] .${FloatingWindow.closeBtnClass}`)!;

describe('createWindowController', () => {
  it('two doors share one window and both follow its state', () => {
    const build = vi.fn((closed: () => void) => new FloatingWindow({ title: 'W', testId: 'w', onClose: closed }));
    const ctl = createWindowController(build);
    const a = windowDoor(ctl, document.createElement('button'));
    const b = windowDoor(ctl, document.createElement('button'));
    document.body.append(a, b);

    a.click();
    expect(ctl.isOpen()).toBe(true);           // a synchronous build opens on the press
    expect(windows()).toHaveLength(1);
    expect(a.classList.contains('on')).toBe(true);
    expect(b.classList.contains('on')).toBe(true);

    closeX().click();
    expect(ctl.isOpen()).toBe(false);
    expect(a.classList.contains('on')).toBe(false);
    expect(b.classList.contains('on')).toBe(false);

    b.click();                                  // the other door reopens the same window
    expect(build).toHaveBeenCalledTimes(1);
    expect(a.classList.contains('on')).toBe(true);
  });

  it('a door made while the window is open starts lit', () => {
    const ctl = createWindowController((closed) => new FloatingWindow({ title: 'W', testId: 'w', onClose: closed }));
    void ctl.toggle();
    const late = windowDoor(ctl, document.createElement('button'));
    expect(late.classList.contains('on')).toBe(true);
  });

  it('a toggle during a pending lazy build builds once', async () => {
    let resolve!: (w: FloatingWindow) => void;
    const build = vi.fn((closed: () => void) => new Promise<FloatingWindow>((r) => {
      resolve = () => r(new FloatingWindow({ title: 'W', testId: 'w', onClose: closed }));
    }));
    const ctl = createWindowController(build);
    const first = ctl.toggle();
    const second = ctl.toggle();
    resolve(undefined as never);
    await Promise.all([first, second]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(ctl.isOpen()).toBe(false);           // opened by the first, closed by the second
    await ctl.toggle();
    expect(ctl.isOpen()).toBe(true);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('a failed build leaves nothing open and may be retried', async () => {
    const build = vi.fn<(closed: () => void) => Promise<FloatingWindow | null>>(async () => null);
    const ctl = createWindowController(build);
    await ctl.toggle();
    expect(ctl.isOpen()).toBe(false);
    build.mockImplementation(async (closed) => new FloatingWindow({ title: 'W', testId: 'w', onClose: closed }));
    await ctl.toggle();
    expect(ctl.isOpen()).toBe(true);
    expect(build).toHaveBeenCalledTimes(2);
  });
});
