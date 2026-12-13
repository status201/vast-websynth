// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createWidgetArea } from '../../src/ui/components/widget-area';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { PatternStore, SEQ_LENGTH } from '../../src/state/patterns';
import { WIDGETS_LAYOUT_KEY } from '../../src/state/widgets';
import { UiBridge } from '../../src/ui/ui-bridge';
import { TestClock } from '../audio/transport/test-clock';
import { Arrangement } from '../../src/audio/transport/arrangement';
import { TransportLoop } from '../../src/audio/transport/transport-loop';
import type { StudioApi } from '../../src/ui/studio-api';
import { installLocalStorageMock } from '../storage-mock';
import { PLAYLISTS_KEY } from '../../src/state/playlists';
import { resetPlaylistRuntime } from '../../src/ui/playlist/playlist-runtime';

/** specs/features/widget-area.md — the cards, their testids, edit mode. */

function mount(stored?: string[], playlists?: unknown[]) {
  document.body.innerHTML = '';
  installLocalStorageMock();
  resetPlaylistRuntime();
  if (playlists) localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(playlists));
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
    stepRouterSlot: () => () => {},
    sync: { onStatus: () => () => {} },
    recorder: { onPhase: () => () => {} },
    bankRender: { onState: () => () => {} },
    perf: { setFill: vi.fn(), setDrop: vi.fn(), setTapeStop: vi.fn(), setStutter: vi.fn(), onChange: () => () => {} },
  } as unknown as StudioApi;
  const bridge = new UiBridge();
  bridge.toggleTransport = vi.fn();
  const area = createWidgetArea({ engine, bus, bridge });
  document.body.appendChild(area.el);
  return { area, bridge, clock, bus };
}

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const cardIds = () => [...document.querySelectorAll<HTMLElement>('[data-testid="widget-grid"] > [data-testid^="widget-"]')]
  .map((c) => c.dataset.testid!.slice('widget-'.length));
/**
 * Lazy widgets fill on a resolved import; under a loaded full run that can take
 * longer than a few ticks, so wait for what each lazy widget mints.
 */
const LAZY_MARKS: Record<string, string> = { mod: 'modwd-row-0', 'list:abc': 'playlistwd-abc-now' };
const settle = async (): Promise<void> => {
  const want = [...document.querySelectorAll<HTMLElement>('[data-testid^="widget-"]')]
    .map((c) => LAZY_MARKS[c.dataset.testid!.slice('widget-'.length)])
    .filter((m): m is string => m !== undefined);
  await vi.waitFor(() => { for (const m of want) expect(q(m), m).not.toBeNull(); }, { timeout: 5000 });
};

describe('the widget area', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('shows Play, Transport and Live FX by default, under prefixes of their own (REQ-widgets-replace-the-scope, REQ-the-widget-catalogue)', async () => {
    mount();
    await settle();
    expect(cardIds()).toEqual(['play', 'transport', 'livefx']);
    expect(q('widget-play-toggle')).not.toBeNull();
    expect(q('transportwd-toggle')).not.toBeNull();
    expect(q('livefxwd-fill')).not.toBeNull();
    // Nothing the window would mint: a widget and its window can both be open.
    expect(q('transport-toggle')).toBeNull();
    expect(q('livefx-fill')).toBeNull();
  });

  it('drops a stored XY Pad: it is a window, not a widget (REQ-the-widget-catalogue)', () => {
    mount(['xypad', 'play']);
    expect(cardIds()).toEqual(['play']);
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

  // playlist.md REQ-a-playlist-shortcut-and-widget
  it('a playlist widget is named and coloured from its playlist, under its own prefix', async () => {
    mount(['list:abc'], [{ id: 'abc', name: 'Friday', color: 4 }]);
    await settle();
    const card = q('widget-list:abc')!;
    expect(card.getAttribute('aria-label')).toBe('Friday');
    expect(card.style.getPropertyValue('--playlist-color')).toBe('var(--playlist-5)');
    expect(q('playlistwd-abc-play')).not.toBeNull();
  });
});
