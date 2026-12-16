// midi-program-change.md REQ-taught-sounds-are-stored-by-name — the stored
// assignments are untrusted.
import { describe, it, expect, beforeEach } from 'vitest';
import { parseMidiSounds, readMidiSounds, writeMidiSounds } from '../../src/state/midi-sounds';
import { installLocalStorageMock } from '../storage-mock';

beforeEach(() => { installLocalStorageMock(); });

describe('the sounds taught to programs', () => {
  it('come back as they were stored', () => {
    const sounds = new Map([[0, 'acid'], [127, 'Ember']]);
    writeMidiSounds(sounds);
    expect(readMidiSounds()).toEqual(sounds);
  });

  it('keep only a name under a program number', () => {
    const raw = `{"4":"  ${'x'.repeat(60)}","5":7,"6":"  ","128":"a","-1":"a","1.5":"a","04":"a","__proto__":"a"}`;
    expect([...parseMidiSounds(raw)]).toEqual([[4, 'x'.repeat(50)]]);
  });

  it('are none when the value is unreadable', () => {
    for (const junk of [null, '["acid"]', '"acid"', 'null', '{"4":']) expect(parseMidiSounds(junk).size).toBe(0);
  });
});
