import { describe, it, expect, beforeEach } from 'vitest';
import {
  parseWidgets, readWidgets, writeWidgets, readWidgetsMode, writeWidgetsMode, unitGrid,
  WIDGET_DEFAULTS, WIDGET_IDS, WIDGETS_MODE_KEY,
} from '../../src/state/widgets';
import { MAX_PLAYLISTS, MAX_WIDGETS } from '../../src/state/limits';
import { installLocalStorageMock } from '../storage-mock';

/** widget-area.md REQ-the-widget-catalogue, REQ-the-mode-is-remembered-per-device, REQ-widgets-pack-on-a-unit-grid. */
describe('the widget layout', () => {
  beforeEach(() => { installLocalStorageMock(); });

  it('defaults to Play, Transport and Live FX', () => {
    expect(readWidgets()).toEqual(['play', 'transport', 'livefx']);
  });

  it('drops unknown and duplicate ids', () => {
    expect(parseWidgets('["mod","nope","mod","play","__proto__"]')).toEqual(['mod', 'play']);
    expect(parseWidgets('nope')).toEqual(WIDGET_DEFAULTS);
    expect(parseWidgets('[]')).toEqual([]);
  });

  it('cuts an overlong layout at MAX_WIDGETS (#277, regression)', () => {
    const many = Array.from({ length: 500 }, (_, i) => `list:p${i}`);
    expect(parseWidgets(JSON.stringify(many))).toEqual(many.slice(0, MAX_WIDGETS));
  });

  it('has room for every fixed widget and every playlist', () => {
    expect(MAX_WIDGETS).toBeGreaterThanOrEqual(WIDGET_IDS.length + MAX_PLAYLISTS);
  });

  it('round-trips the layout and the mode', () => {
    writeWidgets(['mod']);
    expect(readWidgets()).toEqual(['mod']);
    expect(readWidgetsMode()).toBe(false);
    writeWidgetsMode(true);
    expect(localStorage.getItem(WIDGETS_MODE_KEY)).toBe('on');
    expect(readWidgetsMode()).toBe(true);
    writeWidgetsMode(false);
    expect(localStorage.getItem(WIDGETS_MODE_KEY)).toBeNull();
  });
});

describe('unitGrid', () => {
  it('fits 64 x 96 px units with an 8 px gap, never fewer than one', () => {
    expect(unitGrid(400, 210)).toEqual({ cols: 5, rows: 2 });
    expect(unitGrid(10, 10)).toEqual({ cols: 1, rows: 1 });
    expect(unitGrid(136, 199)).toEqual({ cols: 2, rows: 1 });
    expect(unitGrid(136, 200)).toEqual({ cols: 2, rows: 2 });
  });
});

describe('the catalogue', () => {
  it('lists every sized widget once, in the Add dialog order', async () => {
    const { WIDGET_SIZES } = await import('../../src/state/widgets');
    expect([...WIDGET_IDS]).toEqual(Object.keys(WIDGET_SIZES));
  });
});
