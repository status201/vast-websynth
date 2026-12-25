// @vitest-environment node
//
// Drift pins for the *published* authoring docs: the author-dialect JSON
// Schema and llms.txt are static files, so these tests fail loudly if the
// structural constants in patterns.ts ever change without them.
import { describe, it, expect } from 'vitest';
import {
  MAX_RATCHET, MICRO_MAX, BEND_MAX, MAX_CHAIN_TRANSPOSE, MIDI_NOTE_MAX,
} from '../../src/state/limits';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SEQ_LENGTH,
  SEQ_TRACK_COUNT,
  MIN_BANK_COUNT,
  MAX_BANK_COUNT,
  BANK_LABELS,
  DRUM_TRACKS,
  SAMPLER_SLOT_COUNT,
} from '../../src/state/patterns';
import { SONG_VERSION } from '../../src/state/song';
import { KNOWN_SONG_VERSIONS } from '../../src/state/song-version';
import { ParamBus, registerDefaults, FILTER_MODEL_LABELS, DRUM_MODEL_LABELS } from '../../src/state/params';
import { buildAuthoringGuide, buildKitGuide, buildPresetGuide, paramTable } from '../../src/state/authoring-guide';
import { PRESET_FORMAT, BANK_FORMAT } from '../../src/state/preset-validate';
import { buildKitsFile, parseKitsPayload, validateKitsPayload } from '../../src/state/drum-kit-file';
import { DRUM_KITS, KIT_PARAMS, isKitParam } from '../../src/state/drum-kits';
import { toneCutoff } from '../../src/audio/param-utils';
import { IR_ANCHORS, irSeconds } from '../../src/audio/effects/reverb';
import { KITS_FORMAT } from '../../src/state/file-formats';
import { isPatchParam } from '../../src/state/preset-session';
import { EQ_BANDS } from '../../src/state/eq';
import { buildParamCatalog, PARAMS_FORMAT, PARAMS_VERSION } from '../../src/state/param-catalog';

const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../../public/${rel}`, import.meta.url)), 'utf8');

describe('websynth-song-author.schema.json', () => {
  const schema = JSON.parse(read('schema/websynth-song-author.schema.json')) as Record<string, any>;

  it('is a draft 2020-12 schema for the author format', () => {
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.properties.format.const).toBe('websynth-song-author');
    expect(schema.properties.version.const).toBe(1);
    expect(schema.required).toEqual(['format', 'version', 'name']);
  });

  it('bank/step/slot dimensions match patterns.ts', () => {
    // The CEILING, not the floor: the dialect accepts up to MAX_BANK_COUNT banks
    // and pads anything shorter up to MIN_BANK_COUNT (banks.md REQ-a-machine-owns-its-bank-count).
    for (const key of ['seq', 'drums', 'sampler', 'motion', 'motionTracks']) {
      expect(schema.properties[key].maxItems, key).toBe(MAX_BANK_COUNT);
    }
    const [positional, defaults, tracks] = schema.$defs.seqBank.oneOf;
    expect(positional.maxItems).toBe(SEQ_LENGTH);
    expect(defaults.properties.notes.maxItems).toBe(SEQ_LENGTH);
    // v6 multi-track form — capped at the real track count (sequencer.md REQ-four-tracks-per-bank).
    expect(tracks.properties.tracks.maxItems).toBe(SEQ_TRACK_COUNT);
    expect(schema.properties.sampleNames.maxItems).toBe(SAMPLER_SLOT_COUNT);
    // Hits address steps 0..15; chains address banks -1..3.
    const [hitIdx, hitObj] = schema.$defs.hit.oneOf;
    expect(hitIdx.maximum).toBe(SEQ_LENGTH - 1);
    expect(hitObj.properties.step.maximum).toBe(SEQ_LENGTH - 1);
    const [chainStr, chainArr, chainObj] = schema.$defs.chain.oneOf;
    expect(chainArr.items.minimum).toBe(-1);
    expect(chainArr.items.maximum).toBe(MAX_BANK_COUNT - 1);
    expect(chainObj.properties.steps.items.maximum).toBe(MAX_BANK_COUNT - 1);
    // The chain LETTER alphabet has to move with the ceiling too. A regex is the
    // one form that cannot derive from the constant, and it is exactly the form
    // that silently fell behind before (ADR-022) — so pin it by behaviour: the
    // last legal bank's letter must match, and the one past it must not.
    const lastLetter = BANK_LABELS[MAX_BANK_COUNT - 1]!;
    const pastEnd = String.fromCharCode(lastLetter.charCodeAt(0) + 1);
    for (const pattern of [chainStr.pattern, chainObj.properties.steps.oneOf?.[1]?.pattern]) {
      if (!pattern) continue;
      expect(new RegExp(pattern).test(lastLetter), pattern).toBe(true);
      expect(new RegExp(pattern).test(pastEnd), pattern).toBe(false);
    }
  });

  it('motion anchors mirror the expander (steps 0..15, coords 0..1)', () => {
    const anchor = schema.$defs.motionAnchor;
    expect(anchor.required).toEqual(['step', 'x', 'y']);
    expect(anchor.properties.step.maximum).toBe(SEQ_LENGTH - 1);
    expect(anchor.properties.x).toMatchObject({ minimum: 0, maximum: 1 });
    expect(anchor.properties.y).toMatchObject({ minimum: 0, maximum: 1 });
    expect(schema.properties.motionChain.$ref).toBe('#/$defs/chain');
  });

  it('note names and step settings mirror the expander', () => {
    const [midi, name] = schema.$defs.note.oneOf;
    expect(midi.minimum).toBe(0);
    expect(midi.maximum).toBe(127);
    expect(new RegExp(name.pattern).test('C#4')).toBe(true);
    expect(new RegExp(name.pattern).test('Db-1')).toBe(true);
    expect(new RegExp(name.pattern).test('H4')).toBe(false);
    expect(schema.$defs.stepSettings.ratchet).toMatchObject({ minimum: 1, maximum: 4 });
  });
});

/**
 * The canonical format version reaches the outside world through three surfaces:
 * the two published files, and the authoring guide the ✨ AI Prompt modal and the
 * MCP `get_song_format` tool serve. The published pair fell behind `capture()`
 * twice (v5 and v6 shipped without them) and the guide's canonical EXAMPLE SHAPE
 * sat at 4 while its own TOP-LEVEL SHAPE said 6 — so all three are pinned to
 * `SONG_VERSION` rather than trusted (song-file.md REQ-song-file-is-a-versioned-union).
 */
describe('the published canonical version', () => {
  it('is the top of the schema version enum', () => {
    const schema = JSON.parse(read('schema/websynth-song.schema.json')) as Record<string, any>;
    const versions = schema.properties.version.enum as number[];
    expect(Math.max(...versions)).toBe(SONG_VERSION);
    expect(versions).toEqual([...Array(SONG_VERSION).keys()].map((i) => i + 1));
    // The runtime validator accepts exactly the set the schema advertises.
    expect(versions).toEqual(KNOWN_SONG_VERSIONS);
    // The prose beside the enum names the written version too.
    expect(schema.properties.version.description).toContain(`writes ${SONG_VERSION}`);
  });

  it('is what llms.txt advertises, with the versioned fields named', () => {
    const txt = read('llms.txt');
    expect(txt).toContain(`\`websynth-song\` (v${SONG_VERSION})`);
    expect(txt).toContain('seqTracks');
    expect(txt).toContain('motionTracks');
  });

  /**
   * llms.txt states the song version in FOUR places, and this used to pin only the
   * first — so the v7 bump updated the prose and left the table saying 6, with every
   * test green. One occurrence checked is one occurrence maintained; the rest drift
   * silently. Each is pinned separately below, and the history list is counted, so a
   * future bump cannot satisfy the guard by touching one line.
   */
  it('states ONE song version throughout llms.txt (regression)', () => {
    const txt = read('llms.txt');
    // 1. the formats-and-versions table row
    expect(txt).toContain(`| \`websynth-song\` | ${SONG_VERSION} |`);
    // 2. the "every version still loads" claim
    expect(txt).toContain(`versions 1..${SONG_VERSION} still load`);
    // 3. the dialect's expansion note
    expect(txt).toContain(`not always ${SONG_VERSION}`);
    // 4. one bullet per bump, v2..vN — a bump that adds no line fails here
    const bullets = [...txt.matchAll(/^- v(\d+) — /gm)].map((m) => Number(m[1]));
    expect(bullets).toEqual(
      Array.from({ length: SONG_VERSION - 1 }, (_, i) => i + 2),
    );
  });

  it('carries no superseded song version anywhere in llms.txt (regression)', () => {
    const txt = read('llms.txt');
    // The catch-all: the previous version must never appear as a bare `(vN)` claim,
    // a table cell, or the dialect note. It may still appear in the history list,
    // which is prose about what that version ADDED — so those lines are excluded.
    const prev = SONG_VERSION - 1;
    // Plain substrings, not a built regex: every one of these needs escaping inside a
    // template literal, and getting that wrong silently produces empty alternations
    // that match every line — a guard that passes on nothing and fails on everything.
    const stale = [`(v${prev})`, `| ${prev} |`, `not always ${prev}`];
    const suspect = txt
      .split(/\r?\n/)
      .filter((l) => !/^- v\d+ — /.test(l))
      .filter((l) => stale.some((p) => l.includes(p)));
    expect(suspect).toEqual([]);
  });

  it('is what EVERY canonical example in the authoring guide names', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const guide = buildAuthoringGuide(bus);
    // Each `"format": "websynth-song"` block is followed by its own "version".
    // The author dialect's own `version: 1` blocks are excluded by the format tag.
    const versions = [...guide.matchAll(/"format":\s*"websynth-song"[^]*?"version":\s*(\d+)/g)]
      .map((m) => Number(m[1]));
    expect(versions.length).toBeGreaterThanOrEqual(2);   // TOP-LEVEL SHAPE + EXAMPLE SHAPE
    for (const v of versions) expect(v).toBe(SONG_VERSION);
    // The author dialect stays at its own version 1, untouched by song bumps.
    expect(guide).toContain('"format": "websynth-song-author", "version": 1');
  });

  /**
   * Pinning the version NUMBER is not enough: the guide interpolates SONG_VERSION,
   * so its literals move on their own while the shape they head can stay a version
   * behind — which is exactly what happened at v7. The TOP-LEVEL SHAPE appendix
   * described fields up to v6 and never gained `seqTranspose`, so `get_song_format`
   * served agents a "canonical format" that omitted the whole v7 addition, with the
   * version line above it correctly reading 7 and every test green.
   *
   * evolve-the-song-format.md step 4b calls for the `// ---- vN …, OPTIONAL ----`
   * block; this is the backstop that makes skipping it fail. The published schema is
   * the reference because it is the one artifact already pinned field-by-field.
   */
  it('names every field of the published schema in its canonical appendix (regression)', () => {
    const bus = new ParamBus();
    registerDefaults(bus);
    const guide = buildAuthoringGuide(bus);
    const schema = JSON.parse(read('schema/websynth-song.schema.json')) as Record<string, any>;
    // The appendix runs from its heading to the end of the guide.
    const appendix = guide.slice(guide.indexOf('TOP-LEVEL SHAPE'));
    expect(appendix).not.toBe('');
    const missing = Object.keys(schema.properties)
      .filter((k) => !appendix.includes(`"${k}"`));
    expect(missing).toEqual([]);
  });
});

/**
 * The preset schemas are the machine-readable mirror of `preset-validate.ts`
 * (preset-authoring.md REQ-preset-schemas-are-published) — the same drift risk as the song pair.
 */
// preset-authoring.md REQ-preset-guide-is-generated. Regression: the guides named
// the eight filter models only as labels in the PARAMS table, so an agent had
// no way to know that FORMANT's and COMB's cutoff is not a cutoff.
describe('the filter-model note', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const guides = { song: buildAuthoringGuide(bus, ''), preset: buildPresetGuide(bus, '') };

  for (const [name, text] of Object.entries(guides)) {
    it(`explains every filter model in the ${name} guide`, () => {
      FILTER_MODEL_LABELS.forEach((label, i) => {
        const line = text.split(/\r?\n/).find((l) => l.startsWith(`  ${i} ${label.toUpperCase()}: `));
        expect(line, `${label} (filter.model ${i})`).toBeDefined();
        expect(line!.length, `${label} has a note, not just a name`).toBeGreaterThan(`  ${i} ${label}: `.length + 20);
      });
      expect(text).toMatch(/FORMANT: .*SHIFTS every formant by \(cutoff - 90\)/);
      expect(text).toMatch(/COMB: .*"filter\.cutoff" IS that pitch/);
    });
  }
});

// preset-authoring.md REQ-preset-guide-is-generated. Regression: neither guide
// mentioned the duck, so an agent could not find the pump or its VEL knob.
describe('the ducking note', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const guides = { song: buildAuthoringGuide(bus, ''), preset: buildPresetGuide(bus, '') };

  for (const [name, text] of Object.entries(guides)) {
    it(`explains the duck and its velocity knob in the ${name} guide`, () => {
      expect(text).toMatch(/"fx\.duck\.\*" is sidechain ducking/);
      expect(text).toMatch(/"vel" \(0-1\) makes a softer hit pump less/);
    });
  }
  it('names the sampler channel\'s duck in the song guide only', () => {
    expect(guides.song).toContain('"fx.sampler.duck.*" is the same on the sampler channel');
    expect(guides.preset).not.toContain('fx.sampler.duck');
  });
});

// ai-prompt.md REQ-the-guide-teaches-the-mix. Regression: the PARAMS table showed
// a lane's LEVEL and MASTER as two unrelated ranges, and no note said which is which.
describe('the mix note', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const song = buildAuthoringGuide(bus, '');
  const preset = buildPresetGuide(bus, '');

  it('puts each lane\'s LEVEL before its effects and its MASTER after, in the song guide', () => {
    expect(song).toMatch(/Its LEVEL sits BEFORE its effects/);
    expect(song).toMatch(/Its MASTER sits AFTER them/);
    for (const id of ['mixer.level', 'drum.level', 'sampler.level', 'seq.master', 'drum.master', 'sampler.master']) {
      expect(song, id).toContain(`"${id}"`);
    }
  });
  it('gives a sound only its own LEVEL, in the preset guide', () => {
    expect(preset).toMatch(/"mixer\.level" \(in dB.*sits BEFORE/s);
    expect(preset).not.toMatch(/"(seq|drum|sampler)\.master"/);
  });
});

// preset-authoring.md REQ-preset-guide-is-generated. Regression: the PARAMS table
// names an EQ band only "fx.eq.b3", so an agent could not tell which frequency it cuts.
describe('the EQ note', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const guides = { song: buildAuthoringGuide(bus, ''), preset: buildPresetGuide(bus, ''), kit: buildKitGuide(bus, '') };

  for (const [name, text] of Object.entries(guides)) {
    it(`names every EQ band by frequency in the ${name} guide`, () => {
      EQ_BANDS.forEach((b, i) => {
        const hz = b.hz >= 1000 ? `${b.hz / 1000} kHz` : `${b.hz} Hz`;
        expect(text, `b${i}`).toContain(`b${i} ${hz}`);
      });
    });
  }
  it('names the drum and sampler EQs in the song guide only', () => {
    expect(guides.song).toContain('"fx.drum.eq.*" and "fx.sampler.eq.*"');
    expect(guides.preset).not.toContain('fx.drum.eq');
  });
});

describe('the drum-kit guide (drum-kit-authoring.md)', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const guide = buildKitGuide(bus, 'https://synth.example');

  it('opens with a kit that is valid as written (REQ-kit-guide-is-generated)', () => {
    const json = /QUICKSTART.*?\n(\{[\s\S]*?\n\})\n/.exec(guide)![1]!;
    const res = validateKitsPayload(JSON.parse(json), bus);
    expect(res).toMatchObject({ ok: true });
    expect(res.ok && res.warnings).toBeUndefined();
  });

  it('lists every kit param and no other, and quotes only ids that exist', () => {
    const table = guide.slice(guide.indexOf('\nPARAMS ('));
    const listed = [...table.matchAll(/^- "([^"]+)": number/gm)].map((m) => m[1]);
    expect(listed).toEqual(bus.ids().filter(isKitParam));
    const quoted = [...guide.matchAll(/"((?:drum|fx\.drum)\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(quoted.filter((id) => !bus.def(id))).toEqual([]);
  });

  it('describes every voice beside its index (REQ-every-drum-voice-has-a-note)', () => {
    DRUM_MODEL_LABELS.forEach((label, i) => {
      const line = guide.split('\n').find((l) => l.startsWith(`  ${i} ${label}: `));
      expect(line, `${label} (model ${i})`).toBeDefined();
      expect(line!.length, `${label} has a note, not just a name`).toBeGreaterThan(`  ${i} ${label}: `.length + 10);
    });
  });

  it('gives TONE corners that are the curve’s own (REQ-the-kit-guide-says-what-the-channel-does)', () => {
    const corners = [.../"tone" is a low-pass.*/.exec(guide)![0].matchAll(/([\d.]+) is (?:about )?([\d.]+) kHz/g)];
    expect(corners.length).toBeGreaterThan(2);
    for (const [, tone, khz] of corners) expect(toneCutoff(Number(tone)) / 1000).toBeCloseTo(Number(khz), 1);
  });

  it('gives the reverb tails the effect plays (REQ-the-kit-guide-says-what-the-channel-does)', () => {
    const text = /"fx\.drum\.reverb\.size"[\s\S]*?"damp"/.exec(guide)![0];
    const sizes = [...text.matchAll(/([\d.]+) is (?:a )?([\d.]+) s/g)].map(([, size, s]) => [Number(size), Number(s)]);
    expect(sizes).toHaveLength(IR_ANCHORS.length);
    for (const [size, s] of sizes) expect(irSeconds(size!)).toBe(s);
  });

  it('cites the schema and the names that are taken', () => {
    expect(guide).toContain('https://synth.example/schema/websynth-drum-kits.schema.json');
    for (const name of [...Object.keys(DRUM_KITS), 'Custom']) expect(guide).toMatch(new RegExp(`These are taken:.*\\b${name}\\b`));
  });
});

describe('the published preset schemas', () => {
  const preset = JSON.parse(read('schema/websynth-preset.schema.json')) as Record<string, any>;
  const bank = JSON.parse(read('schema/websynth-preset-bank.schema.json')) as Record<string, any>;

  it('tag the formats the validator accepts', () => {
    expect(preset.properties.format.const).toBe(PRESET_FORMAT);
    expect(bank.properties.format.const).toBe(BANK_FORMAT);
    for (const s of [preset, bank]) {
      expect(s.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(s.properties.version.const).toBe(1);
    }
  });

  it('describe params as an open map of numbers, like the validator', () => {
    expect(preset.$defs.params.additionalProperties).toEqual({ type: 'number' });
    expect(bank.properties.presets.additionalProperties.additionalProperties).toEqual({ type: 'number' });
    // A bank with no sounds is refused by validatePresetPayload.
    expect(bank.properties.presets.minProperties).toBe(1);
  });

  it('do not duplicate the live param table (it grows with the synth)', () => {
    for (const raw of [read('schema/websynth-preset.schema.json'), read('schema/websynth-preset-bank.schema.json')]) {
      expect(raw).not.toMatch(/env\.amp\.attack|fx\.delay\.mix/);
    }
  });
});

describe('the published drum-kit schema (drum-kits.md REQ-the-kit-schema-is-published)', () => {
  const schema = JSON.parse(read('schema/websynth-drum-kits.schema.json')) as Record<string, any>;
  const bus = new ParamBus();
  registerDefaults(bus);

  it('has the tag, version and fields of the file the app writes', () => {
    const file = buildKitsFile('x', { A: {} });
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.properties.format.const).toBe(file.format);
    expect(schema.properties.version.const).toBe(file.version);
    expect(Object.keys(schema.properties)).toEqual(Object.keys(file));
    expect(schema.required).toEqual(Object.keys(file));
  });

  it('describes a kit as an open map of numbers, like the import', () => {
    expect(schema.$defs.kit.additionalProperties).toEqual({ type: 'number' });
    expect(schema.properties.kits.additionalProperties).toEqual({ $ref: '#/$defs/kit' });
    expect(schema.properties.kits.minProperties).toBe(1); // a file with no kits is refused
  });

  it('names every voice param, and its example imports without a warning', () => {
    for (const p of KIT_PARAMS) expect(schema.$defs.kit.description).toContain(`.${p}`);
    expect(schema.$defs.kit.description).toContain(`drum.t0 to drum.t${DRUM_TRACKS.length - 1}`);
    const [example] = schema.$defs.kit.examples;
    const res = parseKitsPayload(JSON.stringify(buildKitsFile('x', { A: example })), bus);
    expect(res).toEqual({ ok: true, name: 'x', kits: { A: example } });
  });
});

/**
 * The published parameter reference (param-catalogue.md). Unlike the schemas and
 * llms.txt these files ARE generated — `npm run gen:params` — so the pin here is
 * not "did someone forget to hand-edit it" but "was the generator run at all".
 * `npm run check:params` is the byte-exact gate in CI; these assertions cover the
 * contract a fetching agent depends on, which a byte comparison alone doesn't
 * describe.
 */
describe('the published parameter reference', () => {
  const bus = new ParamBus();
  registerDefaults(bus);
  const catalog = JSON.parse(read('params.json')) as ReturnType<typeof buildParamCatalog>;

  it('is stamped with its own format, not the app version', () => {
    expect(catalog.format).toBe(PARAMS_FORMAT);
    expect(catalog.version).toBe(PARAMS_VERSION);
    expect(catalog.songVersion).toBe(SONG_VERSION);
    // A release bump must not be able to redden `check:params`.
    expect(read('params.json')).not.toContain('appVersion');
  });

  it('names every registered param, in bus order, with its range', () => {
    const ids = bus.ids();
    expect(catalog.count).toBe(ids.length);
    expect(catalog.params.map((p) => p.id)).toEqual(ids);
    for (const entry of catalog.params) {
      const def = bus.def(entry.id)!;
      expect([entry.min, entry.max, entry.default], entry.id)
        .toEqual([def.min, def.max, def.default]);
    }
  });

  it('carries the fields the prose table drops', () => {
    const wave = catalog.params.find((p) => p.id === 'osc1.wave');
    expect(wave?.taper).toBe('discrete');
    expect(wave?.labels?.slice(0, 5)).toEqual(['sine', 'triangle', 'saw', 'square', 'draw']);
    // At least one param exercises each of the fields paramTable() omits.
    expect(catalog.params.some((p) => p.taper === 'exp' || p.taper === 'power')).toBe(true);
    expect(catalog.params.some((p) => p.curve !== undefined)).toBe(true);
    expect(catalog.params.some((p) => p.unit !== undefined)).toBe(true);
  });

  it('omits unset optional fields rather than emitting null', () => {
    expect(read('params.json')).not.toContain('null');
    for (const entry of catalog.params) {
      const def = bus.def(entry.id)!;
      expect(Object.hasOwn(entry, 'unit'), entry.id).toBe(def.unit !== undefined);
      expect(Object.hasOwn(entry, 'step'), entry.id).toBe(def.step !== undefined);
    }
  });

  it('splits sound from song exactly as the preset validator does', () => {
    for (const entry of catalog.params) {
      expect(entry.patch, entry.id).toBe(isPatchParam(entry.id));
    }
    // Both halves are non-empty, or one of the two markdown sections is a lie.
    expect(catalog.params.some((p) => p.patch)).toBe(true);
    expect(catalog.params.some((p) => !p.patch)).toBe(true);
  });

  it('renders params.md through the one shared paramTable()', () => {
    const md = read('params.md');
    expect(md).toContain(paramTable(bus, isPatchParam));
    expect(md).toContain(paramTable(bus, (id) => !isPatchParam(id)));
    expect(md).toContain('GENERATED');
    // ADR-005 — the trap an agent falls into first.
    expect(md).toContain('MIDI note number');
  });
});

describe('llms.txt', () => {
  const txt = read('llms.txt');

  it('names both formats and both schema URLs', () => {
    expect(txt).toContain('websynth-song-author');
    expect(txt).toContain('`websynth-song`');
    expect(txt).toContain('/schema/websynth-song-author.schema.json');
    expect(txt).toContain('/schema/websynth-song.schema.json');
  });

  it('names the preset formats and their schema URLs', () => {
    expect(txt).toContain(`\`${PRESET_FORMAT}\``);
    expect(txt).toContain(`\`${BANK_FORMAT}\``);
    expect(txt).toContain('/schema/websynth-preset.schema.json');
    expect(txt).toContain('/schema/websynth-preset-bank.schema.json');
  });

  it('pins the grid dimensions and drum track names', () => {
    // These two lines are DIMENSION text, not version text, so none of the
    // version pins above can see them going stale (ADR-022). A bank count is a
    // range now, so the literals name both ends.
    const banks = `${MIN_BANK_COUNT}..${MAX_BANK_COUNT}`;
    expect(txt).toContain(`seqBanks[${banks}][${SEQ_LENGTH}]`);
    expect(txt).toContain(`drumBanks[${banks}][${DRUM_TRACKS.length}][${SEQ_LENGTH}]`);
    expect(txt).toContain(`samplerBanks[${banks}][${SAMPLER_SLOT_COUNT}][${SEQ_LENGTH}]`);
    expect(txt).toContain(`motionBanks[${banks}][${SEQ_LENGTH}]`);
    for (const t of DRUM_TRACKS) expect(txt).toContain(t);
  });

  it('states the per-machine bank range in prose, not just in the grid shapes', () => {
    // The "Dimensions:" paragraph is the first thing an agent reads about banks,
    // and it is prose — the only thing that can hold it honest is this pin.
    expect(txt).toContain(
      `${MIN_BANK_COUNT} to ${MAX_BANK_COUNT} banks (A-${BANK_LABELS[MAX_BANK_COUNT - 1]}) per machine`);
    expect(txt).not.toContain('4 banks (A/B/C/D) per machine');
  });

  it('links the generated params reference instead of duplicating the table', () => {
    expect(txt).toContain('/params.json');
    expect(txt).toContain('/params.md');
    // The other two doors to the same table stay named.
    expect(txt).toContain('AI Prompt');
    expect(txt).toContain('get_params');
    // The live table is bus-generated; llms.txt must not carry param ids that drift.
    expect(txt).not.toMatch(/env\.amp\.attack|fx\.delay\.mix/);
  });

  it('publishes every format version it advertises a schema for', () => {
    for (const fmt of ['websynth-song', 'websynth-song-author', PRESET_FORMAT, BANK_FORMAT, KITS_FORMAT]) {
      expect(txt).toContain(`/schema/${fmt}.schema.json`);
    }
    // The version matrix must reach the version the app actually writes.
    expect(txt).toContain(`- v${SONG_VERSION} —`);
  });
});

/**
 * The CANONICAL schema's numeric bounds, pinned to `limits.ts`.
 *
 * The author schema's structural constants were already pinned above; the
 * canonical one had only its version enum and its field *names* checked, so its
 * numbers were free to drift. Raise `MICRO_MAX` or `MAX_CHAIN_TRANSPOSE` and
 * the published schema would quietly start rejecting files the runtime accepts
 * — with every test green, which is precisely the failure the version-enum pin
 * was added to close (untrusted-input.md REQ-the-limits-are-one-module).
 */
describe('the canonical schema agrees with limits.ts', () => {
  const schema = (): Record<string, any> =>
    JSON.parse(read('schema/websynth-song.schema.json')) as Record<string, any>;

  /** Walk the schema for every property of this name, wherever it is defined. */
  const propsNamed = (node: unknown, name: string, out: Record<string, any>[] = []): Record<string, any>[] => {
    if (!node || typeof node !== 'object') return out;
    const o = node as Record<string, any>;
    if (o.properties && o.properties[name]) out.push(o.properties[name]);
    for (const v of Object.values(o)) propsNamed(v, name, out);
    return out;
  };

  it('bounds ratchet at MAX_RATCHET', () => {
    const found = propsNamed(schema(), 'ratchet');
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      expect(p.minimum).toBe(1);
      expect(p.maximum).toBe(MAX_RATCHET);
    }
  });

  it('bounds micro at MICRO_MAX either way', () => {
    const found = propsNamed(schema(), 'micro');
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      expect(p.minimum).toBe(-MICRO_MAX);
      expect(p.maximum).toBe(MICRO_MAX);
    }
  });

  it('bounds a seq bend at BEND_MAX either way', () => {
    const found = propsNamed(schema(), 'bend');
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      expect(p.minimum).toBe(-BEND_MAX);
      expect(p.maximum).toBe(BEND_MAX);
    }
  });

  it('bounds a step note to the MIDI range', () => {
    const found = propsNamed(schema(), 'note');
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) expect(p.maximum).toBe(MIDI_NOTE_MAX);
  });

  it('bounds a slot transpose at MAX_CHAIN_TRANSPOSE', () => {
    const found = propsNamed(schema(), 'seqTranspose');
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      const items = p.items ?? p;
      expect(items.minimum).toBe(-MAX_CHAIN_TRANSPOSE);
      expect(items.maximum).toBe(MAX_CHAIN_TRANSPOSE);
    }
  });
});
