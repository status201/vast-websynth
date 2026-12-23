// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ParamBus } from '../../src/state/params';
import { installLocalStorageMock } from '../storage-mock';
import { noteRig } from './note-rig';

/**
 * voicing.md REQ-notes-let-go-together-fall-back-once (regression #279): keys one
 * gesture lets go of are released together, so a mono stack never strikes one of
 * them on its way out.
 */
beforeEach(() => { installLocalStorageMock(); });
afterEach(() => { Reflect.deleteProperty(navigator, 'requestMIDIAccess'); vi.restoreAllMocks(); });

const down = (n: number) => [0x90, n, 100];
const up = (n: number) => [0x80, n, 0];
const PEDAL_DOWN = [0xb0, 64, 127];
const PEDAL_UP = [0xb0, 64, 0];

describe('letting go of a chord in mono', () => {
  for (const [priority, winner] of [['last', 67], ['low', 60], ['high', 67]] as const) {
    it(`lifting the pedal strikes nothing (${priority})`, async () => {
      const r = await noteRig('mono', priority);
      r.input.receive(PEDAL_DOWN);
      // High needs the winner first, or it is simply the newest.
      const keys = priority === 'high' ? [67, 60, 64] : [60, 64, 67];
      for (const n of keys) r.input.receive(down(n));
      for (const n of keys) r.input.receive(up(n));
      r.take();
      r.input.receive(PEDAL_UP);
      expect(r.take()).toEqual([`off ${winner}`]);
      expect(r.sounding()).toBe(0);
    });
  }

  it('falls back once, to a key still held', async () => {
    const r = await noteRig('mono', 'low');
    r.input.receive(down(72));
    r.input.receive(PEDAL_DOWN);
    for (const n of [60, 64, 67]) { r.input.receive(down(n)); r.input.receive(up(n)); }
    r.take();
    r.input.receive(PEDAL_UP);
    expect(r.take()).toEqual(['on 72']);
  });

  it.each([['All Notes Off', [0xb0, 123, 0]], ['All Sound Off', [0xb0, 120, 0]]])('%s strikes nothing', async (_name, message) => {
    const r = await noteRig('mono', 'low');
    for (const n of [60, 64, 67]) r.input.receive(down(n));
    r.take();
    r.input.receive(message);
    expect(r.take()).toEqual(['off 60']);
  });

  it('an unplugged keyboard strikes nothing', async () => {
    const r = await noteRig('mono', 'low');
    for (const n of [60, 64, 67]) r.input.receive(down(n));
    r.take();
    r.midi.unplugInput(r.input.id);
    expect(r.take()).toEqual(['off 60']);
  });

  it('a key lifted on its own still falls back', async () => {
    const r = await noteRig('mono', 'low');
    for (const n of [60, 64]) r.input.receive(down(n));
    r.take();
    r.input.receive(up(60));
    expect(r.take()).toEqual(['on 64']);
  });
});

describe('ParamBus.noteBatch', () => {
  it('opens and closes once around nested calls, and closes after a throw', () => {
    const bus = new ParamBus();
    const seen: string[] = [];
    bus.onNoteBatch((open) => seen.push(open ? 'open' : 'close'));
    bus.onNote((_on, note) => seen.push(String(note)));
    bus.noteBatch(() => { bus.noteOff(60); bus.noteBatch(() => bus.noteOff(64)); });
    expect(seen).toEqual(['open', '60', '64', 'close']);
    seen.length = 0;
    expect(() => bus.noteBatch(() => { throw new Error('x'); })).toThrow('x');
    expect(seen).toEqual(['open', 'close']);
  });

  it('a note let go and struck in one batch ends up sounding', async () => {
    const r = await noteRig('mono');
    r.bus.noteOn(60);
    r.take();
    r.bus.noteBatch(() => { r.bus.noteOff(60); r.bus.noteOn(60); });
    expect(r.take()).toEqual(['off 60', 'on 60']);
    expect(r.sounding()).toBe(1);
  });
});
