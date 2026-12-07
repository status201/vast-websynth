// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createWidgetArea } from '../../src/ui/components/widget-area';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, SEQ_LENGTH } from '../../src/state/patterns';
import { XyPadStore } from '../../src/state/xy-pad';
import { createEffectiveXy } from '../../src/state/xy-effective';
import { WIDGETS_LAYOUT_KEY } from '../../src/state/widgets';
import { UiBridge } from '../../src/ui/ui-bridge';
import { TestClock } from '../audio/transport/test-clock';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { TransportLoop } from '../../src/audio/transport/transport-loop';
import type { StudioApi } from '../../src/ui/studio-api';
import { installLocalStorageMock } from '../storage-mock';

/** specs/features/widget-area.md — the cards, their testids, edit mode. */

function mount(stored?: string[]) {
  document.body.innerHTML = '';
  installLocalStorageMock();
  if (stored) localStorage.setItem(WIDGETS_LAYOUT_KEY, JSON.stringify(stored));
  const bus = new ParamBus();
  registerDefaults(bus);
  const clock = new TestClock();
  const patterns = new PatternStore();
  const engine = {
    clock,
    ctx: { currentTime: 0 },
    patterns,
    arrangement: new Arrangement(patterns, clock),
    loop: new TransportLoop(),
    barTicks: SEQ_LENGTH,
    seekTo: () => true,
    canSeek: () => true,
    sync: { onStatus: () => () => {} },
    recorder: { onPhase: () => () => {} },
    bankRender: { onState: () => () => {} },
    perf: { setFill: vi.fn(), setDrop: vi.fn(), setTapeStop: vi.fn(), setStutter: vi.fn(), onChange: () => () => {} },
  } as unknown as StudioApi;
  const bridge = new UiBridge();
  bridge.toggleTransport = vi.fn();
  const xy = new XyPadStore();
  const effectiveXy = createEffectiveXy(xy, patterns, engine.arrangement, bus);
  const area = createWidgetArea({ engine, bus, bridge, xy, effectiveXy });
  document.body.appendChild(area.el);
  return { area, bridge, clock };
}

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const cardIds = () => [...document.querySelectorAll<HTMLElement>('[data-testid="widget-grid"] > [data-testid^="widget-"]')]
  .map((c) => c.dataset.testid!.slice('widget-'.length));
/** Lazy widgets fill on a resolved import. */
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('the widget area', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('shows Play, Transport and XY Pad by default, under prefixes of their own (REQ-widgets-replace-the-scope, REQ-the-widget-catalogue)', async () => {
    mount();
    await settle();
    expect(cardIds()).toEqual(['play', 'transport', 'xypad']);
    expect(q('widget-play-toggle')).not.toBeNull();
    expect(q('transportwd-toggle')).not.toBeNull();
    expect(q('xypadwd-surface')).not.toBeNull();
    // Nothing the window would mint: a widget and its window can both be open.
    expect(q('transport-toggle')).toBeNull();
    expect(q('xypad-surface')).toBeNull();
    // The pad's gear lives in its card's title bar.
    expect(q('widget-xypad')!.firstElementChild!.contains(q('xypadwd-gear'))).toBe(true);
  });

  it('the Play widget toggles the transport and lights while it runs (REQ-the-widget-catalogue)', () => {
    const { bridge, clock } = mount(['play']);
    const play = q('widget-play-toggle') as HTMLButtonElement;
    play.click();
    expect(bridge.toggleTransport).toHaveBeenCalledTimes(1);
    expect(play.classList.contains('on')).toBe(false);
    clock.start();
    expect(play.classList.contains('on')).toBe(true);
    expect(play.getAttribute('aria-label')).toBe('Stop');
  });

  it('builds the Live FX and the matrix under their own prefixes', async () => {
    mount(['livefx', 'mod']);
    await settle();
    expect(q('livefxwd-fill')).not.toBeNull();
    expect(q('modwd-row-0')).not.toBeNull();
    expect(q('mod-row-0')).toBeNull();
  });

  it('edit mode makes the content inert and moves a card (REQ-widget-edit-mode-moves-and-removes)', async () => {
    mount(['play', 'transport', 'mod']);
    await settle();
    q('widget-edit')!.click();
    expect(q('widget-edit')!.getAttribute('aria-pressed')).toBe('true');
    for (const id of cardIds()) {
      const body = q(`widget-${id}`)!.children[1] as HTMLElement;
      expect(body.inert).toBe(true);
    }
    // The keyboard twin of the drag (tile-board): Play two places later.
    const play = q('widget-play')!;
    play.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    q('widget-play')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(cardIds()).toEqual(['transport', 'mod', 'play']);
    expect(JSON.parse(localStorage.getItem(WIDGETS_LAYOUT_KEY)!)).toEqual(['transport', 'mod', 'play']);

    q('widget-edit')!.click();
    expect((q('widget-mod')!.children[1] as HTMLElement).inert).toBe(false);
  });

  it('a removed widget comes back as the same one (REQ-a-widget-is-built-when-shown)', async () => {
    mount(['play', 'mod']);
    await settle();
    const row = q('modwd-row-0');
    q('widget-edit')!.click();
    q('widget-remove-mod')!.click();
    expect(cardIds()).toEqual(['play']);
    expect(JSON.parse(localStorage.getItem(WIDGETS_LAYOUT_KEY)!)).toEqual(['play']);
    q('widget-toast')?.querySelector('button')?.click(); // Undo
    expect(cardIds()).toEqual(['play', 'mod']);
    expect(q('modwd-row-0')).toBe(row);
  });
});
