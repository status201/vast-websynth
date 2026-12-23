// midi-import.md — draftMidiSong, the .mid → author-song drafter. Every file is
// built byte by byte by tests/fixtures/smf.ts (ppq 96: a sixteenth is 24 ticks,
// a 4/4 bar 384).
import { describe, it, expect } from 'vitest';
import { parseMidiFile, type MidiFile } from '../../src/state/midi-file';
import { draftMidiSong, gmSound, DRAFT_BPM_MIN, DRAFT_BPM_MAX, type MidiDraftOptions } from '../../src/state/midi-draft';
import { FACTORY_NAMES } from '../../src/state/preset';
import { expandAuthorSong } from '../../src/state/song-author';
import { LANE_RATES } from '../../src/state/meter';
import { ParamBus, registerDefaults, DRUM_MODEL_LABELS } from '../../src/state/params';
import { notesFile, tempo, meter } from '../fixtures/smf';

const S = 24;          // ticks per sixteenth
const BAR = 16 * S;    // a 4/4 bar
const rate = (label: string): number => LANE_RATES.findIndex((r) => r.label === label);

function file(bytes: Uint8Array): MidiFile {
  const p = parseMidiFile(bytes);
  if (!p.ok) throw new Error(p.errors.join('; '));
  return p.file;
}

const draft = (bytes: Uint8Array, opts: Partial<MidiDraftOptions> = {}) =>
  draftMidiSong(file(bytes), { name: 'Test', synthChannels: [1], drums: false, patch: {}, ...opts });

type Entry = { note: number; velocity: number; gate: number; tie?: boolean; micro?: number; ratchet?: number } | null;
/** One distinct onset shape per bar: an always-on cell plus the bits of `b` over `cells`. */
function shapes(count: number, cells: (bit: number) => number, unit: number, always = 0): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let b = 0; b < count; b++) {
    out.push([b * BAR + always * unit, unit, 60]);
    for (let bit = 0; bit < 6; bit++) if (b & (1 << bit)) out.push([b * BAR + cells(bit) * unit, unit, 60]);
  }
  return out;
}

describe('rate and page (REQ-each-machine-picks-its-own-rate-and-page)', () => {
  it('pages eighth-note material two bars a bank when one bar a bank would not fit', () => {
    // Twenty distinct bars on eighths (a note on beat 1 + the bits of the bar's index).
    const { song, report } = draft(notesFile(shapes(20, (bit) => bit + 1, 2 * S)));
    expect(report.seq).toMatchObject({ rate: '1/8', barsPerBank: 2, banks: 10, approximatedBars: 0 });
    expect(song.params).toMatchObject({ 'seq.rate': rate('1/8'), 'seq.len': 16 });
    expect(String(song.seqChain).split(' ').slice(0, 6)).toEqual(['A', 'A', 'B', 'B', 'C', 'C']);
    expect(report.bars).toBe(20);
  });

  it('keeps one bar a bank at 1/16 when the banks suffice', () => {
    const { song, report } = draft(notesFile(shapes(4, (bit) => bit + 1, 2 * S)));
    expect(report.seq).toMatchObject({ rate: '1/16', barsPerBank: 1, banks: 4 });
    expect(song.params).toMatchObject({ 'seq.rate': rate('1/16'), 'seq.len': 16 });
    expect(song.seqChain).toBe('A B C D');
  });
});

describe('quantizing (REQ-onsets-quantize-to-a-cell-and-a-micro, REQ-a-long-note-is-tied)', () => {
  it('keeps a triplet as micro, and snaps a performance', () => {
    // The second eighth-note triplet of beat 1: 1/3 of a quarter = 32 ticks = 1.33 cells.
    const t = draft(notesFile([[0, S, 60], [32, 16, 64]]));
    const seq = (t.song.seq as Entry[][])[0]!;
    expect(seq[0]).toMatchObject({ note: 60 });
    expect(seq[1]).toMatchObject({ note: 64, micro: 8 });

    // At ppq 960 one tick is off the 1/24-cell grid: the part snaps, micro 0.
    const p = draft(notesFile([[0, 240, 60], [245, 240, 64]], 960));
    const row = (p.song.seq as Entry[][])[0]!;
    expect(row[1]).toMatchObject({ note: 64 });
    expect(row[1]!.micro).toBeUndefined();
  });

  it('ties a held note and gives its last cell the remainder', () => {
    const { song } = draft(notesFile([[0, 3.5 * S, 60]]));
    const seq = (song.seq as Entry[][])[0]!;
    expect(seq.slice(0, 4)).toEqual([
      { note: 60, velocity: 0.79, gate: 1, tie: true },
      { note: 60, velocity: 0.79, gate: 1, tie: true },
      { note: 60, velocity: 0.79, gate: 1, tie: true },
      { note: 60, velocity: 0.79, gate: 0.5 },
    ]);
  });

  it('cuts a note at its page end', () => {
    const { song } = draft(notesFile([[14 * S, 6 * S, 60], [BAR + 4 * S, S, 62]]));
    const seq = (song.seq as Entry[][])[0]!;
    expect(seq[14]).toMatchObject({ tie: true });
    expect(seq[15]).toEqual({ note: 60, velocity: 0.79, gate: 1 });
  });
});

describe('four tracks (REQ-four-tracks-hold-the-top-and-the-bass)', () => {
  it('keeps the top, the bass and the two highest of the rest of a six-note chord', () => {
    const chord = [48, 52, 55, 60, 64, 67].map((n): [number, number, number] => [0, S, n]);
    const { song, report } = draft(notesFile(chord));
    const bank = (song.seq as { tracks: Entry[][] }[])[0]!;
    expect(bank.tracks.map((list) => list[0]!.note)).toEqual([67, 64, 60, 48]);
    expect(report.seq).toMatchObject({ droppedNotes: 2, cutNotes: 0 });
    expect(song.params).toMatchObject({ 'voicing.mode': 1 });
  });

  it('cuts a held note for a new one when five would sound', () => {
    // Four held notes, then a new note in the middle: the lowest held stays (bass),
    // the highest held stays (top), the new one wins over the inner held ones.
    const held = [48, 55, 60, 72].map((n): [number, number, number] => [0, 8 * S, n]);
    const { report } = draft(notesFile([...held, [4 * S, S, 64]]));
    expect(report.seq).toMatchObject({ cutNotes: 1, droppedNotes: 0 });
  });
});

describe('folding (REQ-pages-fold-into-at-most-sixteen-banks, REQ-the-chains-cover-the-song)', () => {
  it('shares a bank for a transposed repeat', () => {
    const line = [60, 64, 67, 72];
    const notes = [0, 5].flatMap((up, bar) => line.map((n, i): [number, number, number] => [bar * BAR + i * 4 * S, S, n + up]));
    const { song, report } = draft(notesFile(notes));
    expect(song.seqChain).toBe('A A+5');
    expect(report.seq!.banks).toBe(1);
  });

  it('folds twenty distinct bars into sixteen banks, approximating the rarest', () => {
    // On sixteenths (cell 1 is always on), so 1/8 cannot hold them; bars 21-24 repeat 1-4.
    const twenty = shapes(20, (bit) => bit + 2, S, 1);
    const again = twenty.filter(([t]) => t < 4 * BAR).map(([t, d, n]): [number, number, number] => [t + 20 * BAR, d, n]);
    const { song, report } = draft(notesFile([...twenty, ...again]));
    expect(report.seq).toMatchObject({ rate: '1/16', banks: 16, approximatedBars: 4 });
    expect((song.seq as unknown[]).length).toBe(16);
    expect(String(song.seqChain).split(' ')).toHaveLength(24);
    expect(report.bars).toBe(24);
  });

  // Regression: an onset that rounds over the last bar line used to fall off the end, uncounted.
  it('lengthens the song by a bar for a last onset that rounds onto the next bar', () => {
    const { song, report } = draft(notesFile([[0, S, 60], [BAR - 5, S, 62]]));
    expect(report.bars).toBe(2);
    expect(song.seqChain).toBe('A B');
    expect((song.seq as Entry[][])[1]![0]).toMatchObject({ note: 62 });
  });

  it('starts at the first sounding bar and rests through empty bars', () => {
    const { song, report } = draft(notesFile([[2 * BAR, S, 60], [4 * BAR + 4 * S, S, 62]]));
    expect(report.startBar).toBe(3);
    expect(song.seqChain).toBe('A . B');
  });
});

describe('drums (REQ-drum-notes-map-to-rows)', () => {
  it('puts a conga on a free row with its model and reports the crash', () => {
    const { song, report } = draft(
      notesFile([[0, S, 36, 9], [4 * S, S, 38, 9], [8 * S, S, 63, 9], [0, S, 49, 9]]),
      { synthChannels: [], drums: true },
    );
    // Kick and snare rows are taken; the first free row is the closed hat's.
    expect(song.params).toMatchObject({ 'drum.t2.model': DRUM_MODEL_LABELS.indexOf('Conga') });
    expect(song.drums).toEqual([{
      kick: [{ step: 0, velocity: 0.79 }],
      snare: [{ step: 4, velocity: 0.79 }],
      chat: [{ step: 8, velocity: 0.79 }],
    }]);
    expect(report.drumMap.find((d) => d.note === 49)).toMatchObject({ name: 'Crash Cymbal 1', target: null });
    expect(report.drumMap.find((d) => d.note === 63)!.target).toMatch(/^Conga/);
    expect(song.seq).toBeUndefined();
  });
});

describe('rolls (REQ-a-roll-is-a-ratchet)', () => {
  const drums = (notes: [number, number, number, number][]) =>
    draft(notesFile(notes), { synthChannels: [], drums: true }).song.drums as Record<string, unknown[]>[];

  it('writes a 32nd-note snare roll as ratchet 2 on consecutive cells', () => {
    const roll = [0, 12, 24, 36].map((t): [number, number, number, number] => [t, 6, 38, 9]);
    expect(drums(roll)[0]!.snare).toEqual([
      { step: 0, velocity: 0.79, ratchet: 2 },
      { step: 1, velocity: 0.79, ratchet: 2 },
    ]);
  });

  it('packs four 64th notes into one cell, and keeps a flam one hit', () => {
    const four = [0, 6, 12, 18].map((t): [number, number, number, number] => [t, 3, 38, 9]);
    expect(drums(four)[0]!.snare).toEqual([{ step: 0, velocity: 0.79, ratchet: 4 }]);
    // Two ticks apart (1/12 of a cell) is one stroke, not a roll.
    expect(drums([[0, 6, 38, 9], [2, 6, 38, 9]])[0]!.snare).toEqual([{ step: 0, velocity: 0.79 }]);
  });

  // Regression: the roll used to fill consecutive cells, so a long run of
  // triplets finished early and every bar after it drifted.
  it('keeps a run of 16th-note triplets on its span: each ratchet on its own first onset', () => {
    // Two bars of closed hats in 16th-note triplets (16 ticks apart, 2/3 of a cell).
    const hats = Array.from({ length: 48 }, (_, i): [number, number, number, number] => [i * 16, 8, 42, 9]);
    const { song, report } = draft(notesFile(hats), { synthChannels: [], drums: true });
    const chat = (song.drums as Record<string, { step: number; ratchet?: number }[]>[])[0]!.chat!;
    expect(chat.map((h) => h.step)).toEqual([0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15]);
    expect(chat.every((h) => h.ratchet === 2)).toBe(true);
    expect(song.drumChain).toBe('A A');
    expect(report.drums!.droppedNotes).toBe(0);
  });

  it('ratchets a repeated note on the synth, gated at its share of each sub-hit', () => {
    const { song } = draft(notesFile([[0, 12, 60], [12, 12, 60], [4 * S, S, 62]]));
    expect((song.seq as Entry[][])[0]![0]).toEqual({ note: 60, velocity: 0.79, gate: 1, ratchet: 2 });
  });
});

describe('meter (REQ-one-meter-throughout)', () => {
  it('keeps the first meter and warns about a change', () => {
    const bar68 = 12 * S;
    const notes: [number, number, number][] = [0, 1, 2, 3].map((b) => [b * bar68, S, 60]);
    const { song, report } = draft(notesFile(notes, 96, [
      [0, tempo(100)], [0, meter(6, 3)], [2 * bar68, meter(2, 2)],
    ]));
    expect(song.params).toMatchObject({ 'transport.bpm': 100, 'transport.beats': 6, 'transport.beatUnit': 1 });
    expect(report.meter).toBe('6/8');
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatch(/2\/4 at bar 3/);
    expect(song.motionTracks).toBeUndefined();
  });

  it('clamps the tempo to the transport range, which it mirrors', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    expect([DRAFT_BPM_MIN, DRAFT_BPM_MAX]).toEqual([bus.def('transport.bpm')!.min, bus.def('transport.bpm')!.max]);
    const { song, report } = draft(notesFile([[0, S, 60]], 96, [[0, tempo(300)]]));
    expect(song.params).toMatchObject({ 'transport.bpm': DRAFT_BPM_MAX });
    expect(report.warnings).toHaveLength(1);
  });
});

describe('the song (REQ-the-draft-is-an-author-song, REQ-the-draft-keeps-the-current-sound)', () => {
  it('is accepted by the expander and keeps the patch', () => {
    const notes: [number, number, number, number][] = [
      [0, 4 * S, 40, 1], [4 * S, 4 * S, 43, 1],
      [0, 2 * S, 72, 0], [2 * S, 2 * S, 74, 0], [4 * S, 4 * S, 76, 0],
      [0, S, 36, 9], [8 * S, S, 38, 9],
    ];
    const { song } = draft(notesFile(notes), { synthChannels: [1, 2], drums: true, patch: { 'filter.cutoff': 70 } });
    const res = expandAuthorSong(song);
    if (!res.ok) throw new Error(res.errors.join('; '));
    expect(res.file.params).toMatchObject({ 'filter.cutoff': 70, 'voicing.mode': 1, 'seq.on': 1, 'drum.on': 1 });
    expect(res.file.name).toBe('Test');
  });
});

describe('the suggested sound (REQ-a-gm-program-suggests-a-sound)', () => {
  it('names a factory sound for every GM program', () => {
    for (let p = 0; p < 128; p++) expect(FACTORY_NAMES, `program ${p}`).toContain(gmSound(p));
  });

  it('picks the family sound, or a closer one', () => {
    expect([0, 4, 19, 32, 33, 56, 81, 89].map(gmSound))
      .toEqual(['piano', 'rhodes', 'pipes', 'upright', 'pbass', 'brass', 'lead', 'pad']);
    expect(gmSound(-1)).toBe('piano');
  });
});

describe('tempo (REQ-tempo-changes-ride-a-motion-track)', () => {
  const four: [number, number, number][] = [0, 1, 2, 3].map((b) => [b * BAR, S, 60]);
  const v = (bpm: number) => (bpm - DRAFT_BPM_MIN) / (DRAFT_BPM_MAX - DRAFT_BPM_MIN);

  it('automates transport.bpm on motion track A, in step mode', () => {
    const { song, report } = draft(notesFile(four, 96, [
      [0, tempo(100)], [2 * BAR, tempo(120)], [3 * BAR + 8 * S, tempo(90)],
    ]));
    expect(song.params).toMatchObject({
      'transport.bpm': 100, 'motion.t0.slide': 0, 'motion.rate': rate('1/16'), 'motion.len': 16,
    });
    expect(song.motionTracks).toEqual([
      [{ param: 'transport.bpm', steps: [{ step: 0, v: v(100) }] }],
      [{ param: 'transport.bpm', steps: [{ step: 0, v: v(120) }] }],
      [{ param: 'transport.bpm', steps: [{ step: 0, v: v(120) }, { step: 8, v: v(90) }] }],
    ]);
    expect(song.motionChain).toBe('A A B C');
    expect(report.tempo).toEqual({ changes: 2, banks: 3, approximatedBars: 0 });
    expect(report.warnings).toEqual([]);
    const res = expandAuthorSong(song);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.file.params['motion.on']).toBe(1);
  });

  it('adds no motion when the tempo never changes', () => {
    const { song, report } = draft(notesFile(four, 96, [[0, tempo(100)], [2 * BAR, tempo(100)]]));
    expect(song.motionTracks).toBeUndefined();
    expect(song.motionChain).toBeUndefined();
    expect(report.tempo).toBeNull();
  });

  it('starts at the tempo in force where the song starts', () => {
    // The tempo changes in bar 1; the first note is in bar 3.
    const { song, report } = draft(notesFile([[2 * BAR, S, 60]], 96, [[0, tempo(90)], [S, tempo(110)]]));
    expect((song.params as Record<string, number>)['transport.bpm']).toBe(110);
    expect(report.tempo).toBeNull();
  });

  it('folds more than sixteen tempi into sixteen banks, nearest by tempo', () => {
    const bars: [number, number, number][] = Array.from({ length: 20 }, (_, b) => [b * BAR, S, 60]);
    const { song, report } = draft(notesFile(bars, 96, bars.map(([t], b) => [t, tempo(100 + b)])));
    expect(report.tempo).toEqual({ changes: 19, banks: 16, approximatedBars: 4 });
    expect((song.motionTracks as unknown[]).length).toBe(16);
    expect((song.motionChain as string).split(' ')).toHaveLength(20);
  });
});

// Regressions from the code review of #171.
describe('nothing lost silently', () => {
  it('counts the second of two onsets that land on one cell (REQ-onsets-quantize-to-a-cell-and-a-micro)', () => {
    // A 32nd at 0.5 cell and a triplet at 1.333: too far apart for one note or a roll, both round to cell 1.
    const { song, report } = draft(notesFile([[12, 6, 38, 9], [32, 6, 38, 9]]), { synthChannels: [], drums: true });
    expect((song.drums as Record<string, unknown[]>[])[0]!.snare).toHaveLength(1);
    expect(report.drums!.droppedNotes).toBe(1);
  });

  it('warns when whole pages cut the song under the chain cap (REQ-the-chains-cover-the-song)', () => {
    // 1022 distinct 3/4 bars of quarter-note drums: five bars per bank wins, and
    // 1022 rounds up to 1025 pages' worth, over the cap, so 1020 are kept.
    const rows = [36, 38, 42, 46, 41, 45, 48, 39];
    const bar = 12 * S;
    const notes: [number, number, number, number][] = [];
    for (let b = 0; b < 1022; b++) {
      for (let bit = 0; bit < 24; bit++) {
        if ((b + 1) & (1 << bit)) notes.push([b * bar + (bit % 3) * 4 * S, S, rows[(bit / 3) | 0]!, 9]);
      }
    }
    const { report } = draft(notesFile(notes, 96, [[0, meter(3, 2)]]), { synthChannels: [], drums: true });
    expect(report.drums!.barsPerBank).toBe(5);
    expect(report.bars).toBe(1020);
    expect(report.warnings).toContain('The song is 1022 bars long; only the first 1020 are drafted.');
  });

  it('opens and ends the song on notes the instrument can play (REQ-one-meter-throughout)', () => {
    // A crash in bar 1 and another in bar 4 (no row); the kick is in bar 2.
    const { report } = draft(notesFile([[0, S, 49, 9], [BAR, S, 36, 9], [3 * BAR, S, 49, 9]]), { synthChannels: [], drums: true });
    expect(report.startBar).toBe(2);
    expect(report.bars).toBe(1);
  });

  it('cleans the name it is given (untrusted-input.md REQ-names-are-capped)', () => {
    const name = ' Gro' + String.fromCharCode(1) + 'ove ' + 'x'.repeat(500);
    const { song } = draft(notesFile([[0, S, 60]]), { name });
    expect((song.name as string).startsWith('Groove x')).toBe(true);
    expect((song.name as string).length).toBeLessThan(200);
    expect(draft(notesFile([[0, S, 60]]), { name: '  ' }).song.name).toBe('MIDI draft');
  });
});
