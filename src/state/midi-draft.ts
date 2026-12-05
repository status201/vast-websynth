/**
 * A parsed MIDI file → a drafted author-dialect song (midi-import.md).
 *
 * Pure — no DOM, no AudioContext — like the parser it reads from. The draft is
 * mechanical on purpose: the instrument's shape (one synth of four monophonic
 * tracks, eight drum rows, sixteen banks a machine, one chain slot a bar) makes
 * most of the choices, and every choice that loses something is counted into the
 * report rather than made silently.
 */
import type { MidiFile, MidiNote } from './midi-file';
import { gmDrum } from './gm-names';
import { LANE_RATES, MIN_BEATS, MAX_BEATS, GRID_CELLS } from './meter';
import { MAX_CHAIN_STEPS, MAX_CHAIN_TRANSPOSE, MICRO_UNITS, MAX_RATCHET } from './limits';
import { MAX_BANK_COUNT, BANK_LABELS, SEQ_TRACK_COUNT, DRUM_TRACK_COUNT } from './pattern-model';
import { DRUM_MODEL_LABELS, DRUM_TRACK_LABELS } from './params';
import { AUTHOR_FORMAT, AUTHOR_VERSION } from './song-author-format';
import { cleanName } from './names';

export interface MidiDraftOptions {
  /** The song name. */
  name: string;
  /** Melodic channels, 1-16 (MIDI's own numbering), merged onto the four seq tracks. */
  synthChannels: number[];
  /** Draft channel 10 onto the drum machine. */
  drums: boolean;
  /** The current sound (midi-import.md REQ-the-draft-keeps-the-current-sound). */
  patch: Record<string, number>;
}

export interface MidiMachineReport {
  rate: string;
  barsPerBank: number;
  banks: number;
  approximatedBars: number;
  cutNotes: number;
  droppedNotes: number;
}

export interface MidiDrumMapEntry {
  note: number;
  name: string;
  count: number;
  /** The row (or voice and row) that plays it, or null when nothing does. */
  target: string | null;
}

export interface MidiDraftReport {
  bpm: number;
  meter: string;
  /** The file's bar (1-based) the song starts on. */
  startBar: number;
  /** Chain length in bars. */
  bars: number;
  seq: MidiMachineReport | null;
  drums: MidiMachineReport | null;
  /** The tempo track, when the tempo changes inside the song (REQ-tempo-changes-ride-a-motion-track). */
  tempo: MidiTempoReport | null;
  drumMap: MidiDrumMapEntry[];
  warnings: string[];
}

export interface MidiTempoReport {
  /** Tempo changes inside the song, after the one it starts at. */
  changes: number;
  banks: number;
  approximatedBars: number;
}

/** The author-dialect song (song-authoring-dialect.md); `Song.parse` expands it. */
export type MidiDraftSong = Record<string, unknown>;

export interface MidiDraft {
  song: MidiDraftSong;
  report: MidiDraftReport;
}

const DRUM_CHANNEL = 9;
/** `transport.bpm`'s range (params.ts), mirrored so the draft can say it clamped — pinned by midi-draft.test.ts. */
export const DRAFT_BPM_MIN = 40;
export const DRAFT_BPM_MAX = 240;
/** The dialect's drum track keys, in row order. */
const DRUM_KEYS = ['kick', 'snare', 'chat', 'ohat', 'ltom', 'mtom', 'htom', 'clap'] as const;
/** Straight lane rates, finest first (REQ-each-machine-picks-its-own-rate-and-page). */
const STRAIGHT_RATES = ['1/32', '1/16', '1/8', '1/4'].map((l) => LANE_RATES.findIndex((r) => r.label === l));
const MIN_GATE = 0.1;
/** Onsets closer than this (in cells) are one onset, not a roll (REQ-a-roll-is-a-ratchet). */
const ROLL_GAP = 1 / 8;
/**
 * Onsets at most this far apart (in cells) are a roll; a looser run is separate
 * notes. Over 2/3, so 16th-note triplets at 1/16 (24 onsets on 16 cells) are a
 * roll, every hit kept, rather than onsets that collide on shared cells.
 */
const ROLL_MAX_GAP = 3 / 4;

const round = (x: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};

/* ---------------- meter (REQ-one-meter-throughout) ---------------- */

interface SongMeter { beats: number; unit: number; label: string }

function songMeter(num: number, den: number): SongMeter | null {
  let beats = num;
  let unit: number;
  if (den === 4) unit = 0;
  else if (den === 8) unit = 1;
  else if (den === 2) { beats = num * 2; unit = 0; }
  else return null;
  if (beats < MIN_BEATS || beats > MAX_BEATS) return null;
  return { beats, unit, label: `${beats}/${unit === 0 ? 4 : 8}` };
}

/* ---------------- quantized material ---------------- */

/** One note on a lane: an absolute cell from the song start, its micro and its length in cells. */
interface Placed {
  cell: number;
  /** The exact position in cells, before rounding. */
  pos: number;
  micro: number;
  cells: number;
  note: number;
  velocity: number;
  /** Set when a roll packs several onsets into this cell (REQ-a-roll-is-a-ratchet). */
  ratchet?: number;
  /** The drum row, for drum notes. */
  row?: number;
}

/** A seq step as the dialect writes it. */
interface SeqEntry { note: number; velocity: number; gate: number; tie?: true; micro?: number; ratchet?: number }
/** A drum hit as the dialect writes it. */
interface DrumHit { step: number; velocity: number; micro?: number; ratchet?: number }

interface SeqPage { kind: 'seq'; tracks: (SeqEntry | null)[][]; low: number; high: number }
interface DrumPage { kind: 'drum'; rows: DrumHit[][] }
type Page = SeqPage | DrumPage;

interface Candidate {
  rate: number;
  cellsPerBar: number;
  k: number;
  len: number;
}

/** MIDI ticks → cells at a rate: `ticks × 4 × den / (ppq × num)`, kept as an exact fraction. */
function cellFraction(rate: number, ppq: number): { num: number; den: number } {
  const r = LANE_RATES[rate]!;
  return { num: 4 * r.den, den: ppq * r.num };
}

function candidates(barTicks: number, offsets: number[], ppq: number): Candidate[] {
  const out: Candidate[] = [];
  for (const rate of STRAIGHT_RATES) {
    const r = LANE_RATES[rate]!;
    const cellsPerBar = (barTicks * r.den) / r.num;
    if (!Number.isInteger(cellsPerBar) || cellsPerBar > GRID_CELLS || cellsPerBar < 1) continue;
    const f = cellFraction(rate, ppq);
    const exact = offsets.every((o) => (o * f.num) % f.den === 0);
    // The finest fitting rate always qualifies; a coarser one only when nothing needs micro.
    if (out.length > 0 && !exact) continue;
    const k = Math.floor(GRID_CELLS / cellsPerBar);
    out.push({ rate, cellsPerBar, k, len: k * cellsPerBar });
  }
  return out;
}

/** Place notes on a rate's cells (REQ-onsets-quantize-to-a-cell-and-a-micro). */
function place(notes: MidiNote[], start: number, rate: number, ppq: number): Placed[] {
  const f = cellFraction(rate, ppq);
  const microExact = notes.every((n) => ((n.tick - start) * f.num * MICRO_UNITS) % f.den === 0);
  return notes.map((n) => {
    const pos = ((n.tick - start) * f.num) / f.den;
    const cell = Math.round(pos);
    return {
      cell,
      pos,
      micro: microExact ? Math.round((pos - cell) * MICRO_UNITS) : 0,
      cells: (n.dur * f.num) / f.den,
      note: n.note,
      velocity: round(n.velocity / 127, 2),
    };
  });
}

interface SeqCounts { cut: number; dropped: number }

/** Notes of one pitch (or drum row) left on one cell: the longest, at the loudest velocity. */
function mergeCell(list: Placed[]): Placed {
  const first = list.reduce((a, b) => (b.pos < a.pos ? b : a));
  // Reduced, not spread: a hostile file can stack thousands of notes on one cell.
  return {
    ...first,
    velocity: list.reduce((m, p) => Math.max(m, p.velocity), 0),
    cells: list.reduce((m, p) => Math.max(m, p.cells), 0),
  };
}

/**
 * Rolls → ratchets (REQ-a-roll-is-a-ratchet). Per key (a pitch, or a drum row):
 * onsets closer than `ROLL_GAP` are one onset; a run of onsets at most
 * `ROLL_MAX_GAP` apart is a roll, cut into chunks of `round(1 / gap)` onsets
 * (2..`MAX_RATCHET`), each one ratchet on the cell and micro of its own first
 * onset, so the roll keeps its span; exact for an even roll whose rate divides the cell.
 */
function rollUp(placed: Placed[], keyOf: (p: Placed) => number): Placed[] {
  const groups = new Map<number, Placed[]>();
  for (const p of placed) {
    const k = keyOf(p);
    const g = groups.get(k);
    if (g) g.push(p);
    else groups.set(k, [p]);
  }
  const out: Placed[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.pos - b.pos);
    const onsets: Placed[] = [];
    for (const p of group) {
      const last = onsets[onsets.length - 1];
      if (last && p.pos - last.pos < ROLL_GAP) onsets[onsets.length - 1] = mergeCell([last, p]);
      else onsets.push(p);
    }
    for (let i = 0; i < onsets.length;) {
      let j = i;
      while (j + 1 < onsets.length && onsets[j + 1]!.pos - onsets[j]!.pos <= ROLL_MAX_GAP) j++;
      if (j === i) { out.push(onsets[i++]!); continue; }
      const run = onsets.slice(i, j + 1);
      const gaps = run.slice(1).map((p, g) => p.pos - run[g]!.pos).sort((a, b) => a - b);
      const per = Math.min(MAX_RATCHET, Math.max(2, Math.round(1 / gaps[gaps.length >> 1]!)));
      for (let s = 0; s * per < run.length; s++) {
        const chunk = run.slice(s * per, s * per + per);
        const hit: Placed = {
          ...chunk[0]!,
          velocity: chunk.reduce((m, p) => Math.max(m, p.velocity), 0),
        };
        if (chunk.length > 1) {
          hit.ratchet = chunk.length;
          // Each sub-hit is 1/ratchet of the cell; its gate is the notes' share of that.
          const avg = chunk.reduce((sum, p) => sum + p.cells, 0) / chunk.length;
          hit.cells = Math.min(1, Math.max(MIN_GATE, round(avg * chunk.length, 3)));
        }
        out.push(hit);
      }
      i = j + 1;
    }
  }
  return out;
}

/** Lay one page's notes onto the four tracks (REQ-four-tracks-hold-the-top-and-the-bass, REQ-a-long-note-is-tied). */
function seqPage(notes: Placed[], base: number, len: number, counts: SeqCounts): SeqPage {
  interface Held { note: number; velocity: number; micro: number; first: number; last: number; gate: number; track: number; ratchet?: number }
  const placed: Held[] = [];
  const busy: (Held | null)[] = Array(SEQ_TRACK_COUNT).fill(null);

  // One step per pitch per cell (mergeCell): a note, or a roll.
  const byCell = new Map<number, Map<number, Placed[]>>();
  for (const n of notes) {
    const c = n.cell - base;
    const cell = byCell.get(c) ?? new Map<number, Placed[]>();
    byCell.set(c, cell);
    const list = cell.get(n.note);
    if (list) list.push(n);
    else cell.set(n.note, [n]);
  }

  for (const c of [...byCell.keys()].sort((a, b) => a - b)) {
    for (let t = 0; t < SEQ_TRACK_COUNT; t++) if (busy[t] && busy[t]!.last < c) busy[t] = null;
    // Same-pitch onsets left on one cell are past the roll rules: keep the
    // earliest, count the rest (REQ-onsets-quantize-to-a-cell-and-a-micro).
    const onsets = [...byCell.get(c)!.values()].map((list) => {
      counts.dropped += list.length - 1;
      return mergeCell(list);
    }).sort((a, b) => b.note - a.note);
    const held = busy.filter((h): h is Held => h !== null);
    let keep = new Set<Placed | Held>([...held, ...onsets]);
    if (keep.size > SEQ_TRACK_COUNT) {
      const all = [...keep];
      const pitch = (x: Placed | Held): number => x.note;
      const chosen: (Placed | Held)[] = [];
      const top = all.reduce((a, b) => (pitch(b) > pitch(a) ? b : a));
      const bass = all.reduce((a, b) => (pitch(b) < pitch(a) ? b : a));
      chosen.push(top);
      if (bass !== top) chosen.push(bass);
      // Then new notes before held ones, higher first.
      const rest = [...onsets.filter((o) => !chosen.includes(o)), ...held.filter((h) => !chosen.includes(h)).sort((a, b) => b.note - a.note)];
      for (const x of rest) if (chosen.length < SEQ_TRACK_COUNT) chosen.push(x);
      keep = new Set(chosen);
      for (const h of held) {
        if (keep.has(h)) continue;
        // Cut: the held note ends on the cell before, sharply.
        h.last = c - 1;
        h.gate = 1;
        busy[h.track] = null;
        counts.cut++;
      }
      counts.dropped += onsets.filter((o) => !keep.has(o)).length;
    }
    for (const o of onsets) {
      if (!keep.has(o)) continue;
      const track = busy.findIndex((h) => h === null);
      const end = c + o.cells;
      const last = Math.min(len - 1, Math.max(c, Math.ceil(end - 1e-6) - 1));
      const gate = end > len ? 1 : Math.min(1, Math.max(MIN_GATE, round(end - last, 3)));
      const h: Held = { note: o.note, velocity: o.velocity, micro: o.micro, first: c, last, gate, track };
      if (o.ratchet) h.ratchet = o.ratchet;
      busy[track] = h;
      placed.push(h);
    }
  }

  const tracks: (SeqEntry | null)[][] = Array.from({ length: SEQ_TRACK_COUNT }, () => Array<SeqEntry | null>(GRID_CELLS).fill(null));
  let low = 127;
  let high = 0;
  for (const h of placed) {
    low = Math.min(low, h.note);
    high = Math.max(high, h.note);
    for (let c = h.first; c <= h.last; c++) {
      const e: SeqEntry = { note: h.note, velocity: h.velocity, gate: c === h.last ? h.gate : 1 };
      if (c < h.last) e.tie = true;
      if (c === h.first && h.micro !== 0) e.micro = h.micro;
      if (c === h.first && h.ratchet) e.ratchet = h.ratchet;
      tracks[h.track]![c] = e;
    }
  }
  return { kind: 'seq', tracks, low, high };
}

function drumPage(hits: Placed[], base: number, counts: SeqCounts): DrumPage {
  const rows: DrumHit[][] = Array.from({ length: DRUM_TRACK_COUNT }, () => []);
  const cells = new Map<string, { row: number; list: Placed[] }>();
  for (const p of hits) {
    const key = `${p.row!}:${p.cell}`;
    const at = cells.get(key);
    if (at) at.list.push(p);
    else cells.set(key, { row: p.row!, list: [p] });
  }
  for (const { row, list } of cells.values()) {
    counts.dropped += list.length - 1; // REQ-onsets-quantize-to-a-cell-and-a-micro
    const p = mergeCell(list);
    const hit: DrumHit = { step: p.cell - base, velocity: p.velocity };
    if (p.micro !== 0) hit.micro = p.micro;
    if (p.ratchet) hit.ratchet = p.ratchet;
    rows[row]!.push(hit);
  }
  for (const r of rows) r.sort((a, b) => a.step - b.step);
  return { kind: 'drum', rows };
}

/* ---------------- folding (REQ-pages-fold-into-at-most-sixteen-banks) ---------------- */

/** A page's tokens; seq pitches relative to `shift` (its own lowest note for the grouping key). */
function tokens(page: Page, shift = 0, withTrack = true): string[] {
  const out: string[] = [];
  if (page.kind === 'seq') {
    page.tracks.forEach((list, t) => list.forEach((e, c) => {
      // Only onsets: a tie continuation is the same note, not a new token.
      if (!e || (c > 0 && list[c - 1]?.tie)) return;
      out.push(`${withTrack ? `${t}:` : ''}${c}:${e.micro ?? 0}:${e.note - shift}x${e.ratchet ?? 1}`);
    }));
  } else {
    page.rows.forEach((hits, r) => hits.forEach((h) => out.push(`${r}:${h.step}:${h.micro ?? 0}x${h.ratchet ?? 1}`)));
  }
  return out.sort();
}

function distance(a: string[], b: string[]): number {
  const sb = new Set(b);
  const sa = new Set(a);
  let d = 0;
  for (const x of sa) if (!sb.has(x)) d++;
  for (const x of sb) if (!sa.has(x)) d++;
  return d;
}

interface Fold {
  /** Per page: the bank index and the seq transpose, or null for a rest. */
  slots: ({ bank: number; shift: number } | null)[];
  /** Bank contents, lettered in order of first use. */
  banks: Page[];
  approximatedPages: number;
}

function fold(pages: (Page | null)[]): Fold {
  interface Group { key: string; base: number; first: number; count: number; page: Page }
  const groups: Group[] = [];
  const member: ({ group: Group; shift: number } | null)[] = pages.map((page, i) => {
    if (!page) return null;
    const low = page.kind === 'seq' ? page.low : 0;
    const key = tokens(page, low).join(' ');
    const g = groups.find((x) => x.key === key && Math.abs(low - x.base) <= MAX_CHAIN_TRANSPOSE);
    if (g) {
      g.count++;
      return { group: g, shift: low - g.base };
    }
    const fresh: Group = { key, base: low, first: i, count: 1, page };
    groups.push(fresh);
    return { group: fresh, shift: 0 };
  });

  const kept = [...groups].sort((a, b) => b.count - a.count || a.first - b.first).slice(0, MAX_BANK_COUNT)
    .sort((a, b) => a.first - b.first);
  const index = new Map(kept.map((g, i) => [g, i]));
  let approximatedPages = 0;

  const slots = member.map((m, i) => {
    if (!m) return null;
    const bank = index.get(m.group);
    if (bank !== undefined) return { bank, shift: m.shift };
    // Over budget: the nearest kept bank, at no shift or with the lowest notes aligned.
    approximatedPages++;
    const page = pages[i]!;
    const mine = tokens(page, 0, false);
    let best = { bank: 0, shift: 0, d: Infinity };
    kept.forEach((g, b) => {
      const shifts = [0];
      if (page.kind === 'seq' && g.page.kind === 'seq') {
        const s = page.low - g.page.low;
        if (s !== 0 && Math.abs(s) <= MAX_CHAIN_TRANSPOSE && g.page.high + s <= 127) shifts.push(s);
      }
      for (const s of shifts) {
        const d = distance(mine, tokens(g.page, -s, false));
        if (d < best.d) best = { bank: b, shift: s, d };
      }
    });
    return { bank: best.bank, shift: best.shift };
  });
  return { slots, banks: kept.map((g) => g.page), approximatedPages };
}

/* ---------------- one machine ---------------- */

interface MachineDraft {
  cand: Candidate;
  fold: Fold;
  /** Per page, so a cut song reports only the pages it keeps. */
  counts: SeqCounts[];
  /** Pages before folding, so the song can be cut and refolded. */
  pages: (Page | null)[];
  /** Bars this machine needs — one more than the file's when a last onset rounds over the bar line. */
  span: number;
}

function draftMachine(
  kind: 'seq' | 'drum',
  notes: MidiNote[],
  rowOf: ((n: MidiNote) => number | null) | null,
  start: number,
  bars: number,
  barTicks: number,
  ppq: number,
): MachineDraft {
  let best: MachineDraft | null = null;
  for (const cand of candidates(barTicks, notes.map((n) => n.tick - start), ppq)) {
    const raw = place(notes, start, cand.rate, ppq);
    if (rowOf) raw.forEach((p, i) => { p.row = rowOf(notes[i]!)!; });
    const placed = rollUp(raw, rowOf ? (p) => p.row! : (p) => p.note);
    // An onset in the last bar's final half-cell rounds onto the next bar: that
    // lengthens the song rather than losing the note (REQ-the-chains-cover-the-song).
    const lastCell = placed.reduce((m, p) => Math.max(m, p.cell), 0);
    const span = Math.min(MAX_CHAIN_STEPS, Math.max(bars, Math.floor(lastCell / cand.cellsPerBar) + 1));
    const pageCount = Math.ceil(span / cand.k);
    const perPage: number[][] = Array.from({ length: pageCount }, () => []);
    placed.forEach((p, i) => {
      const pg = Math.floor(p.cell / cand.len);
      if (pg < pageCount) perPage[pg]!.push(i);
    });
    const counts: SeqCounts[] = perPage.map(() => ({ cut: 0, dropped: 0 }));
    const pages: (Page | null)[] = perPage.map((idx, pg) => {
      if (idx.length === 0) return null;
      if (kind === 'seq') return seqPage(idx.map((i) => placed[i]!), pg * cand.len, cand.len, counts[pg]!);
      return drumPage(idx.map((i) => placed[i]!), pg * cand.len, counts[pg]!);
    });
    const f = fold(pages);
    const d: MachineDraft = { cand, fold: f, counts, pages, span };
    if (!best || f.approximatedPages * cand.k < best.fold.approximatedPages * best.cand.k) best = d;
  }
  return best!;
}

/* ---------------- emitting ---------------- */

function seqBank(page: SeqPage): unknown {
  let last = 0;
  page.tracks.forEach((list, t) => { if (list.some((e) => e)) last = t; });
  const lists = page.tracks.slice(0, last + 1).map((list) => {
    let end = list.length;
    while (end > 0 && !list[end - 1]) end--;
    return list.slice(0, end);
  });
  return last === 0 ? lists[0]! : { tracks: lists };
}

function drumBank(page: DrumPage): unknown {
  const out: Record<string, DrumHit[]> = {};
  page.rows.forEach((hits, r) => { if (hits.length) out[DRUM_KEYS[r]!] = hits; });
  return out;
}

function chain(m: MachineDraft, length: number): string {
  const out: string[] = [];
  for (let s = 0; s < length; s++) {
    const slot = m.fold.slots[Math.floor(s / m.cand.k)];
    if (!slot) { out.push('.'); continue; }
    const t = slot.shift;
    out.push(`${BANK_LABELS[slot.bank]!}${t > 0 ? `+${t}` : t < 0 ? `${t}` : ''}`);
  }
  return out.join(' ');
}

function report(m: MachineDraft | null): MidiMachineReport | null {
  if (!m) return null;
  return {
    rate: LANE_RATES[m.cand.rate]!.label,
    barsPerBank: m.cand.k,
    banks: m.fold.banks.length,
    approximatedBars: m.fold.approximatedPages * m.cand.k,
    cutNotes: m.counts.reduce((n, c) => n + c.cut, 0),
    droppedNotes: m.counts.reduce((n, c) => n + c.dropped, 0),
  };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/* ---------------- tempo (REQ-tempo-changes-ride-a-motion-track) ---------------- */

const clampBpm = (bpm: number): number => Math.min(DRAFT_BPM_MAX, Math.max(DRAFT_BPM_MIN, Math.round(bpm)));

/** A bar's tempo anchors: `[cell, bpm]`, cell 0 first. */
type TempoPage = [cell: number, bpm: number][];

interface TempoDraft {
  rate: number;
  cellsPerBar: number;
  /** Per bar, the bank it plays. */
  slots: number[];
  banks: TempoPage[];
  changes: number;
  approximatedBars: number;
}

/**
 * The tempo track: one page per bar, folded into at most sixteen banks; null
 * when the tempo never changes inside the song. One pass over the (sorted) tempo
 * events: a hostile file holds tens of thousands of them, times up to
 * `MAX_CHAIN_STEPS` bars (untrusted-input.md REQ-bounds-in-the-validator-sizes-in-the-codec).
 */
function draftTempo(
  file: MidiFile, start: number, barLen: number, barTicks: number, length: number,
): TempoDraft | null {
  const cand = candidates(barTicks, [], file.ppq)[0];
  if (!cand || length === 0) return null;
  const f = cellFraction(cand.rate, file.ppq);
  const tempos = file.tempos;
  let next = 0; // the first tempo event after the current bar line
  let now = 120; // the tempo in force at it
  const advance = (tick: number): void => {
    while (next < tempos.length && tempos[next]!.tick <= tick) now = tempos[next++]!.bpm;
  };
  advance(start);
  let changes = 0;
  let prev = clampBpm(now);
  const pages: TempoPage[] = [];
  for (let b = 0; b < length; b++) {
    const from = start + b * barLen;
    advance(from);
    const page: TempoPage = [[0, clampBpm(now)]];
    if (page[0]![1] !== prev) changes++;
    prev = page[0]![1];
    for (let i = next; i < tempos.length && tempos[i]!.tick < from + barLen; i++) {
      const t = tempos[i]!;
      const cell = Math.min(cand.cellsPerBar - 1, Math.round(((t.tick - from) * f.num) / f.den));
      const bpm = clampBpm(t.bpm);
      const last = page[page.length - 1]!;
      if (last[0] === cell) last[1] = bpm;
      else page.push([cell, bpm]);
    }
    // Drop anchors that repeat the value before them; count the rest.
    const kept: TempoPage = [page[0]!];
    for (const a of page.slice(1)) {
      if (a[1] !== kept[kept.length - 1]![1]) { kept.push(a); changes++; }
    }
    prev = kept[kept.length - 1]![1];
    pages.push(kept);
  }
  if (changes === 0) return null;

  const keyOf = (p: TempoPage): string => p.map(([c, v]) => `${c}:${v}`).join(' ');
  const groups = new Map<string, { first: number; count: number; page: TempoPage }>();
  pages.forEach((p, i) => {
    const g = groups.get(keyOf(p));
    if (g) g.count++;
    else groups.set(keyOf(p), { first: i, count: 1, page: p });
  });
  const kept = [...groups.values()].sort((a, b) => b.count - a.count || a.first - b.first)
    .slice(0, MAX_BANK_COUNT).sort((a, b) => a.first - b.first);
  const index = new Map(kept.map((g, i) => [keyOf(g.page), i]));
  let approximatedBars = 0;
  const slots = pages.map((p) => {
    const bank = index.get(keyOf(p));
    if (bank !== undefined) return bank;
    approximatedBars++;
    let best = 0;
    kept.forEach((g, i) => {
      if (Math.abs(g.page[0]![1] - p[0]![1]) < Math.abs(kept[best]!.page[0]![1] - p[0]![1])) best = i;
    });
    return best;
  });
  return { rate: cand.rate, cellsPerBar: cand.cellsPerBar, slots, banks: kept.map((g) => g.page), changes, approximatedBars };
}

/* ---------------- the suggested sound ---------------- */

/**
 * A factory sound per GM family of eight programs (midi-import.md
 * REQ-a-gm-program-suggests-a-sound). Plain names, not an import of `preset.ts`:
 * this module rides in the MCP core, which must not open `localStorage`. A test
 * pins every name to `FACTORY_NAMES`.
 */
const GM_FAMILY_SOUNDS: readonly string[] = [
  'piano', 'bells', 'b3', 'pluck', // piano, chromatic percussion, organ, guitar
  'bass', 'solina', 'solina', 'brass', // bass, strings, ensemble, brass
  'brass', 'breath', 'lead', 'pad', // reed, pipe, synth lead, synth pad
  'pad', 'pluck', 'bells', 'basic', // synth effects, ethnic, percussive, sound effects
];

/** Programs closer to another sound than their family's. */
const GM_PROGRAM_SOUNDS: Readonly<Record<number, string>> = {
  4: 'rhodes', 5: 'tines', 6: 'pluck', 7: 'pluck', // electric pianos, harpsichord, clavinet
  14: 'chime', // tubular bells
  19: 'pipes', 20: 'pipes', // church and reed organ
  29: 'lead', 30: 'lead', // overdriven and distortion guitar
  32: 'upright', 33: 'pbass', 34: 'pbass', 35: 'pbass', 36: 'pbass', 37: 'pbass',
  45: 'pluck', 46: 'pluck', 47: 'bass', // pizzicato, harp, timpani
  52: 'aria', 53: 'aria', 54: 'aria', // choir, voice, synth voice
  68: 'breath', 69: 'breath', 70: 'breath', 71: 'breath', // oboe, english horn, bassoon, clarinet
  85: 'vox', // lead 6 (voice)
  91: 'aria', 92: 'solina', // pad 4 (choir), pad 5 (bowed)
  98: 'frost', // FX 3 (crystal)
  110: 'solina', // fiddle
  113: 'clang', 114: 'clang', // agogo, steel drums
  115: 'pluck', 116: 'bass', 117: 'bass', 118: 'bass', 119: 'pad', // woodblock, taiko, toms, reverse cymbal
};

/** The factory sound a GM program (0-127) suggests; out of range falls back to the piano. */
export function gmSound(program: number): string {
  const p = Number.isInteger(program) && program >= 0 && program < 128 ? program : 0;
  return GM_PROGRAM_SOUNDS[p] ?? GM_FAMILY_SOUNDS[p >> 3]!;
}

/* ---------------- the draft ---------------- */

/**
 * The parts a draft starts with (midi-import.md REQ-the-review-shows-the-draft-before-it-lands):
 * the melodic channel with the most notes, and the drums when channel 10 has any.
 * One rule for the dialog and for the MCP tool (mcp-server.md REQ-draft-midi-drafts-a-song).
 */
export function defaultMidiParts(file: MidiFile): { synthChannels: number[]; drums: boolean } {
  const count = new Map<number, number>();
  for (const n of file.notes) count.set(n.channel, (count.get(n.channel) ?? 0) + 1);
  let busiest = -1;
  for (const [ch, c] of count) {
    if (ch === DRUM_CHANNEL) continue;
    if (busiest < 0 || c > count.get(busiest)! || (c === count.get(busiest)! && ch < busiest)) busiest = ch;
  }
  return { synthChannels: busiest < 0 ? [] : [busiest + 1], drums: count.has(DRUM_CHANNEL) };
}

/** Draft a song from a parsed file (midi-import.md). */
export function draftMidiSong(file: MidiFile, opts: MidiDraftOptions): MidiDraft {
  const { ppq } = file;
  const warnings: string[] = [];

  // REQ-one-meter-throughout.
  const m0 = file.meters[0] && file.meters[0].tick === 0 ? file.meters[0] : { num: 4, den: 4 };
  let meter = songMeter(m0.num, m0.den);
  if (!meter) {
    warnings.push(`The file's ${m0.num}/${m0.den} has no equivalent here; the song is in 4/4.`);
    meter = { beats: 4, unit: 0, label: '4/4' };
  }
  const barTicks = meter.beats * (meter.unit === 0 ? 4 : 2);
  const barLen = (barTicks * ppq) / 4;
  const barOf = (tick: number): number => Math.floor(tick / barLen);

  const synthSet = new Set(opts.synthChannels.map((c) => c - 1).filter((c) => c !== DRUM_CHANNEL));
  const synthNotes = file.notes.filter((n) => synthSet.has(n.channel));
  const drumNotes = opts.drums ? file.notes.filter((n) => n.channel === DRUM_CHANNEL) : [];

  // Drum rows (REQ-drum-notes-map-to-rows) — before the song's span, which only
  // playable notes decide (REQ-one-meter-throughout).
  const rowsUsed = new Set<number>();
  const voiceHits = new Map<string, number>();
  for (const n of drumNotes) {
    const w = gmDrum(n.note)?.websynth;
    if (!w) continue;
    const key = DRUM_KEYS.indexOf(w as typeof DRUM_KEYS[number]);
    if (key >= 0) rowsUsed.add(key);
    else voiceHits.set(w.slice('model:'.length), (voiceHits.get(w.slice('model:'.length)) ?? 0) + 1);
  }
  const freeRows = Array.from({ length: DRUM_TRACK_COUNT }, (_, i) => i).filter((r) => !rowsUsed.has(r));
  const voiceRow = new Map<string, number>();
  for (const [voice] of [...voiceHits].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const row = freeRows.shift();
    if (row === undefined) break;
    voiceRow.set(voice, row);
  }
  const rowOf = (n: MidiNote): number | null => {
    const w = gmDrum(n.note)?.websynth;
    if (!w) return null;
    const key = DRUM_KEYS.indexOf(w as typeof DRUM_KEYS[number]);
    return key >= 0 ? key : voiceRow.get(w.slice('model:'.length)) ?? null;
  };
  const playableDrums = drumNotes.filter((n) => rowOf(n) !== null);

  const all = [...synthNotes, ...playableDrums];
  const firstTick = all.reduce((m, n) => Math.min(m, n.tick), Infinity);
  const startBar = all.length ? barOf(firstTick) : 0;
  const start = startBar * barLen;
  const songBar = (tick: number): number => barOf(tick) - startBar + 1;

  // The tempo in force at a tick: 120 until the file's first tempo event.
  const tempoAt = (tick: number): number => {
    let bpm = 120;
    for (const t of file.tempos) {
      if (t.tick > tick) break;
      bpm = t.bpm;
    }
    return bpm;
  };
  const t0 = tempoAt(start);
  const bpm = clampBpm(t0);

  let lastMeter = `${m0.num}/${m0.den}`;
  for (const m of file.meters) {
    if (m.tick === 0) continue;
    const label = `${m.num}/${m.den}`;
    if (label !== lastMeter) warnings.push(`The meter changes to ${label} at bar ${songBar(m.tick)}; the song stays in ${meter.label}.`);
    lastMeter = label;
  }

  const fileBars = all.length ? all.reduce((m, n) => Math.max(m, barOf(n.tick)), 0) - startBar + 1 : 0;
  const bars = Math.min(fileBars, MAX_CHAIN_STEPS);
  const drumCount = new Map<number, number>();
  for (const n of drumNotes) drumCount.set(n.note, (drumCount.get(n.note) ?? 0) + 1);
  const drumMap: MidiDrumMapEntry[] = [...drumCount].sort((a, b) => a[0] - b[0]).map(([note, count]) => {
    const g = gmDrum(note);
    const row = rowOf({ note } as MidiNote);
    let target: string | null = null;
    if (row !== null) {
      target = g!.websynth!.startsWith('model:')
        ? `${g!.websynth!.slice('model:'.length)} (${DRUM_TRACK_LABELS[row]!} row)`
        : DRUM_TRACK_LABELS[row]!;
    }
    return { note, name: g?.name ?? `note ${note}`, count, target };
  });

  const inSong = (n: MidiNote): boolean => barOf(n.tick) - startBar < bars;
  let seq = synthNotes.length
    ? draftMachine('seq', synthNotes.filter(inSong), null, start, bars, barTicks, ppq) : null;
  const playable = playableDrums.filter(inSong);
  let drums = playable.length ? draftMachine('drum', playable, rowOf, start, bars, barTicks, ppq) : null;

  // REQ-the-chains-cover-the-song: whole pages of every machine, within the chain cap.
  const ks = [seq, drums].filter((m): m is MachineDraft => m !== null).map((m) => m.cand.k);
  const lcm = ks.reduce((a, k) => (a * k) / gcd(a, k), 1);
  const span = [seq, drums].reduce((m, d) => Math.max(m, d?.span ?? 0), bars);
  let length = Math.ceil(span / lcm) * lcm;
  if (length > MAX_CHAIN_STEPS) {
    length = Math.floor(MAX_CHAIN_STEPS / lcm) * lcm;
    const refold = (m: MachineDraft | null): MachineDraft | null => {
      if (!m) return null;
      const pages = m.pages.slice(0, length / m.cand.k);
      return { ...m, pages, counts: m.counts.slice(0, pages.length), fold: fold(pages) };
    };
    seq = refold(seq);
    drums = refold(drums);
  }
  const needed = Math.max(fileBars, span);
  if (length < needed) warnings.push(`The song is ${needed} bars long; only the first ${length} are drafted.`);

  // REQ-tempo-changes-ride-a-motion-track.
  const songEnd = start + length * barLen;
  const outside = [t0, ...file.tempos.filter((t) => t.tick > start && t.tick < songEnd).map((t) => t.bpm)]
    .find((b) => clampBpm(b) !== Math.round(b));
  if (outside !== undefined) {
    warnings.push(`The file's ${round(outside, 1)} BPM is outside ${DRAFT_BPM_MIN}-${DRAFT_BPM_MAX}; the song plays at ${clampBpm(outside)}.`);
  }
  const tempo = seq || drums ? draftTempo(file, start, barLen, barTicks, length) : null;

  const params: Record<string, number> = {
    ...opts.patch,
    'transport.bpm': bpm,
    'transport.beats': meter.beats,
    'transport.beatUnit': meter.unit,
  };
  // A caller's name is untrusted (untrusted-input.md REQ-names-are-capped).
  const name = cleanName(opts.name) || 'MIDI draft';
  const song: MidiDraftSong = { format: AUTHOR_FORMAT, version: AUTHOR_VERSION, name, params };
  if (seq) {
    params['seq.rate'] = seq.cand.rate;
    params['seq.len'] = seq.cand.len;
    const banks = seq.fold.banks as SeqPage[];
    if (banks.some((b) => b.tracks.slice(1).some((list) => list.some((e) => e)))) params['voicing.mode'] = 1;
    song.seq = banks.map(seqBank);
    song.seqChain = chain(seq, length);
  }
  if (drums) {
    params['drum.rate'] = drums.cand.rate;
    params['drum.len'] = drums.cand.len;
    for (const [voice, row] of voiceRow) params[`drum.t${row}.model`] = DRUM_MODEL_LABELS.indexOf(voice);
    song.drums = (drums.fold.banks as DrumPage[]).map(drumBank);
    song.drumChain = chain(drums, length);
  }

  if (tempo) {
    params['motion.rate'] = tempo.rate;
    params['motion.len'] = tempo.cellsPerBar;
    params['motion.t0.slide'] = 0;
    const norm = (b: number): number => round((b - DRAFT_BPM_MIN) / (DRAFT_BPM_MAX - DRAFT_BPM_MIN), 4);
    song.motionTracks = tempo.banks.map((page) => [{
      param: 'transport.bpm',
      steps: page.map(([step, b]) => ({ step, v: norm(b) })),
    }]);
    song.motionChain = tempo.slots.map((b) => BANK_LABELS[b]!).join(' ');
  }

  return {
    song,
    report: {
      bpm,
      meter: meter.label,
      startBar: startBar + 1,
      bars: seq || drums ? length : 0,
      seq: report(seq),
      drums: report(drums),
      tempo: tempo && { changes: tempo.changes, banks: tempo.banks.length, approximatedBars: tempo.approximatedBars },
      drumMap,
      warnings,
    },
  };
}
