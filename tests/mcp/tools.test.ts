// @vitest-environment node
//
// The tools take the song core INJECTED (mcp-server.md REQ-five-song-tools), so this suite
// runs them against the real src modules directly under Vitest — no lib
// bundle needed.
import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
// eslint-disable-next-line
import { makeTools } from '../../scripts/mcp/tools.mjs';
import { core } from './core-fixture';
// The same symbols the fixture injects, imported directly where a test asserts
// against them rather than driving a tool through them.
import { validateSongFile } from '../../src/state/song-validate';
import { expandAuthorSong } from '../../src/state/song-author';
import { validatePresetPayload } from '../../src/state/preset-validate';
import { parseKitsPayload } from '../../src/state/drum-kit-file';
import { ParamBus, registerDefaults } from '../../src/state/params';
import { MAX_MIDI_FILE_BYTES } from '../../src/state/limits';
import { notesFile } from '../fixtures/smf';

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean };
type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<ToolResult>;
};

function tool(name: string, opts?: Parameters<typeof makeTools>[1]): Tool {
  const tools = makeTools(core, opts) as Tool[];
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
}

const AUTHOR = {
  format: 'websynth-song-author',
  version: 1,
  name: 'Tool Song',
  params: { 'transport.bpm': 124 },
  seq: [['A2', null, 'C3']],
  drums: [{ kick: [0, 4, 8, 12] }],
  seqChain: 'AABA',
};

const textOf = (r: ToolResult) => r.content[0]!.text;
const jsonOf = (r: ToolResult) => JSON.parse(textOf(r)) as Record<string, any>;

describe('makeTools', () => {
  it('exposes the song, preset and kit tools with object schemas', () => {
    const tools = makeTools(core) as Tool[];
    expect(tools.map((t) => t.name)).toEqual([
      'get_params',
      'get_song_format', 'validate_song', 'expand_song', 'save_song', 'make_share_link', 'read_midi', 'draft_midi',
      'get_preset_format', 'validate_preset', 'expand_preset', 'save_preset',
      'get_kit_format', 'validate_kit', 'save_kit',
    ]);
    for (const t of tools) expect(t.inputSchema).toMatchObject({ type: 'object' });
  });

  // mcp-server.md REQ-the-remote-profile-is-read-only. The default must stay `true` or the stdio profile
  // silently loses the write tools — which is why this asserts the default explicitly
  // rather than trusting the list above to notice.
  it('defaults allowWrites to true, so the local profile is unchanged', () => {
    expect((makeTools(core) as Tool[]).map((t) => t.name))
      .toEqual((makeTools(core, { allowWrites: true }) as Tool[]).map((t) => t.name));
  });

  it('omits exactly the write tools when allowWrites is false', () => {
    const tools = makeTools(core, { allowWrites: false }) as Tool[];
    expect(tools.map((t) => t.name)).toEqual([
      'get_params',
      'get_song_format', 'validate_song', 'expand_song', 'make_share_link', 'read_midi', 'draft_midi',
      'get_preset_format', 'validate_preset', 'expand_preset',
      'get_kit_format', 'validate_kit',
    ]);
    // The survivors keep their identity, not just their names: the read-only
    // profile is the same tools minus the writers, never a re-declared list.
    const full = makeTools(core, { allowWrites: true }) as Tool[];
    for (const t of tools) {
      const twin = full.find((f) => f.name === t.name)!;
      expect(t.description).toBe(twin.description);
      // read_midi and draft_midi are the deliberate difference: no `path` remotely
      // (REQ-read-midi-reads-a-file-for-an-arranger, REQ-draft-midi-drafts-a-song).
      if (t.name === 'read_midi' || t.name === 'draft_midi') {
        const keys = (s: Record<string, unknown>) => Object.keys(s.properties as object);
        expect(keys(t.inputSchema)).toEqual(keys(twin.inputSchema).filter((k) => k !== 'path'));
        continue;
      }
      expect(t.inputSchema).toEqual(twin.inputSchema);
    }
  });
});

describe('get_song_format', () => {
  it('returns the live guide with the configured base URL', async () => {
    const res = await tool('get_song_format', { baseUrl: 'https://synth.example' }).handler({});
    const guide = textOf(res);
    expect(guide).toContain('COMPACT AUTHOR FORMAT');
    expect(guide).toContain('https://synth.example/schema/websynth-song-author.schema.json');
    expect(guide).toContain('"transport.bpm"'); // the live PARAMS table
    expect(res.isError).toBeUndefined();
  });
});

describe('validate_song', () => {
  it('ok:true for a valid author song (object or JSON string)', async () => {
    const t = tool('validate_song');
    const clean = { ok: true, errors: [], warnings: [] };
    expect(jsonOf(await t.handler({ song: AUTHOR }))).toEqual(clean);
    expect(jsonOf(await t.handler({ song: JSON.stringify(AUTHOR) }))).toEqual(clean);
  });

  it('validation failure is a SUCCESSFUL call carrying the errors', async () => {
    const res = await tool('validate_song').handler({ song: { ...AUTHOR, seq: [['H4']] } });
    expect(res.isError).toBeFalsy();
    const out = jsonOf(res);
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/seq\[0\]\[0\]/);
  });

  it('unparseable JSON strings and missing songs are validation results too', async () => {
    const t = tool('validate_song');
    expect(jsonOf(await t.handler({ song: '{ not json' })).ok).toBe(false);
    expect(jsonOf(await t.handler({})).ok).toBe(false);
  });

  it('canonical files route through validateSongFile', async () => {
    const canonical = expandAuthorSong(AUTHOR);
    if (!canonical.ok) throw new Error('fixture invalid');
    expect(jsonOf(await tool('validate_song').handler({ song: canonical.file as never })))
      .toEqual({ ok: true, errors: [], warnings: [] });
  });

  // untrusted-input.md REQ-an-unresolvable-target-warns. This is the tool that exists to close the
  // authoring loop, and before this a typo'd automation target came back
  // `{ok:true, errors:[]}` — then silently never moved anything at play time.
  it('reports an unresolvable automation target as a warning, not an error', async () => {
    const res = await tool('validate_song').handler({
      song: {
        ...AUTHOR,
        xy: { x: 'filter.cuttoff', y: 'filter.resonance' },
        motionTracks: [[{ param: 'not.a.param', steps: [{ step: 0, v: 0.5 }] }, null]],
      },
    });
    const out = jsonOf(res);
    expect(out.ok).toBe(true);
    expect(out.errors).toEqual([]);
    expect(out.warnings).toHaveLength(2);
    expect(out.warnings.join('\n')).toContain('filter.cuttoff');
    expect(out.warnings.join('\n')).toContain('not.a.param');
  });
});

describe('expand_song', () => {
  it('author → canonical compact v3 that passes the validator', async () => {
    const res = await tool('expand_song').handler({ song: AUTHOR });
    const file = jsonOf(res);
    expect(file.format).toBe('websynth-song');
    expect(file.version).toBe(3);
    expect(file.seqBanks).toHaveLength(4);
    expect(file.seqChain).toEqual({ enabled: true, steps: [0, 0, 1, 0] });
    expect(validateSongFile(file).ok).toBe(true);
  });

  it('invalid input returns {ok:false, errors} without isError', async () => {
    const res = await tool('expand_song').handler({ song: { ...AUTHOR, drums: [{ cowbell: [0] }] } });
    expect(res.isError).toBeFalsy();
    expect(jsonOf(res).ok).toBe(false);
  });
});

describe('save_song', () => {
  it('writes <safe-name>.websynth.json and returns the absolute path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const res = await tool('save_song', { cwd: dir }).handler({ song: { ...AUTHOR, name: 'My Song!' } });
      const out = jsonOf(res);
      expect(out.ok).toBe(true);
      expect(out.path.endsWith('My_Song_.websynth.json')).toBe(true);
      const written = JSON.parse(readFileSync(out.path, 'utf8'));
      expect(validateSongFile(written).ok).toBe(true);
      expect(written.name).toBe('My Song!');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('an invalid song writes nothing and reports the errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const res = await tool('save_song', { cwd: dir }).handler({ song: { format: 'nope' } });
      expect(jsonOf(res).ok).toBe(false);
      expect(existsSync(join(dir, 'song.websynth.json'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('make_share_link', () => {
  it('builds a #song= URL whose payload inflates to the canonical compact JSON', async () => {
    const res = await tool('make_share_link', { baseUrl: 'https://synth.example/' }).handler({ song: AUTHOR });
    const { ok, url } = jsonOf(res);
    expect(ok).toBe(true);
    expect(url.startsWith('https://synth.example/#song=')).toBe(true);
    const payload = (url as string).split('#song=')[1]!;
    const json = inflateRawSync(Buffer.from(payload, 'base64url')).toString('utf8');
    const song = JSON.parse(json);
    expect(song.format).toBe('websynth-song');
    expect(song.params['transport.bpm']).toBe(124);
    expect(validateSongFile(song).ok).toBe(true);
  });

  it('defaults the base URL to the published site (WEBSYNTH_BASE_URL absent)', async () => {
    // Was localhost:5173 — a share link the recipient could not open, from a
    // server that usually runs nowhere near a dev server (mcp-server.md REQ-base-url-defaults-to-the-published-site).
    const prev = process.env.WEBSYNTH_BASE_URL;
    delete process.env.WEBSYNTH_BASE_URL;
    try {
      const res = await tool('make_share_link').handler({ song: AUTHOR });
      expect(jsonOf(res).url).toMatch(/^https:\/\/vast\.status201\.com\/#song=/);
    } finally {
      if (prev !== undefined) process.env.WEBSYNTH_BASE_URL = prev;
    }
  });
});

describe('make_share_link with a preset (preset-share-link.md REQ-an-agent-can-share-a-sound)', () => {
  const SOUND = {
    format: 'websynth-preset', version: 1, name: 'Linked',
    params: { 'filter.cutoff': 40, 'filter.resonance': 2.4 },
  };
  const inflate = (url: string, key: string): Record<string, unknown> =>
    JSON.parse(inflateRawSync(Buffer.from(url.split(`#${key}=`)[1]!, 'base64url')).toString('utf8'));

  it('builds a #preset= URL whose payload is the sparse sound', async () => {
    const { ok, url } = jsonOf(await tool('make_share_link', { baseUrl: 'https://synth.example' }).handler({ preset: SOUND }));
    expect(ok).toBe(true);
    expect(url.startsWith('https://synth.example/#preset=')).toBe(true);
    const file = inflate(url, 'preset') as { format: string; name: string; params: Record<string, number> };
    expect(file.format).toBe('websynth-preset');
    expect(file.name).toBe('Linked');
    expect(file.params).toEqual({ 'filter.cutoff': 40, 'filter.resonance': 2.4 });
  });

  it('refuses an invalid preset, and neither or both arguments', async () => {
    const bad = jsonOf(await tool('make_share_link').handler({ preset: { ...SOUND, params: { 'no.such': 1 } } }));
    expect(bad.ok).toBe(false);
    expect(jsonOf(await tool('make_share_link').handler({})).ok).toBe(false);
    expect(jsonOf(await tool('make_share_link').handler({ preset: SOUND, song: AUTHOR })).ok).toBe(false);
  });
});

/* ---------------- presets (preset-authoring.md) ---------------- */

const PRESET = {
  format: 'websynth-preset',
  version: 1,
  name: 'Tool Bass',
  params: { 'filter.cutoff': 62, 'filter.resonance': 2.4, 'voicing.mode': 0 },
};

const BANK = {
  format: 'websynth-preset-bank',
  version: 1,
  name: 'Tool Set',
  presets: { one: { 'filter.cutoff': 60 }, two: { 'filter.cutoff': 90 } },
};

describe('get_params', () => {
  it('returns the structured catalogue, not prose (param-catalogue.md REQ-mcp-serves-the-catalogue)', async () => {
    const cat = jsonOf(await tool('get_params').handler({}));
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(cat.format).toBe('websynth-params');
    expect(cat.count).toBe(bus.ids().length);
    const cutoff = cat.params.find((p: { id: string }) => p.id === 'filter.cutoff');
    // A range an agent can compute against — the whole point over the prose table.
    expect(cutoff).toMatchObject({ min: 30, max: 130, patch: true });
    // The fields paramTable() drops reach the agent here.
    const wave = cat.params.find((p: { id: string }) => p.id === 'osc1.wave');
    expect(wave.labels.slice(0, 5)).toEqual(['sine', 'triangle', 'saw', 'square', 'draw']);
    // Song-level params ARE present (unlike the preset guide's narrowed table).
    expect(cat.params.some((p: { id: string }) => p.id === 'transport.bpm')).toBe(true);
  });
});

describe('the default base URL', () => {
  it('is the published site, so cited schema URLs resolve (REQ-base-url-defaults-to-the-published-site)', async () => {
    // No baseUrl and no $WEBSYNTH_BASE_URL: the guides used to hand the model
    // http://localhost:5173 links, dead unless a dev server happened to run.
    const prev = process.env['WEBSYNTH_BASE_URL'];
    delete process.env['WEBSYNTH_BASE_URL'];
    try {
      const guide = textOf(await tool('get_preset_format').handler({}));
      expect(guide).toContain('https://vast.status201.com/schema/websynth-preset.schema.json');
      expect(guide).not.toContain('localhost');
    } finally {
      if (prev !== undefined) process.env['WEBSYNTH_BASE_URL'] = prev;
    }
  });
});

describe('get_preset_format', () => {
  it('returns the preset guide with the configured base URL', async () => {
    const guide = textOf(await tool('get_preset_format', { baseUrl: 'https://synth.example' }).handler({}));
    expect(guide).toContain('"format": "websynth-preset"');
    expect(guide).toContain('https://synth.example/schema/websynth-preset.schema.json');
    expect(guide).toContain('"filter.cutoff"'); // the live PARAMS table
    // A preset is a sound: song-level params are deliberately absent from its table.
    expect(guide).not.toContain('"transport.bpm"');
  });
});

describe('validate_preset', () => {
  it('ok for a valid preset and bank (object or JSON string)', async () => {
    const t = tool('validate_preset');
    expect(jsonOf(await t.handler({ preset: PRESET })).ok).toBe(true);
    expect(jsonOf(await t.handler({ preset: JSON.stringify(PRESET) })).ok).toBe(true);
    const bank = jsonOf(await t.handler({ preset: BANK }));
    expect(bank).toMatchObject({ ok: true, kind: 'bank', presets: ['one', 'two'] });
  });

  it('catches invented ids and out-of-range values (the authoring contract)', async () => {
    const res = await tool('validate_preset').handler({
      preset: { ...PRESET, params: { 'osc1.shape': 1, 'filter.cutoff': 999 } },
    });
    expect(res.isError).toBeFalsy(); // a failed validation is a successful call
    const out = jsonOf(res);
    expect(out.ok).toBe(false);
    expect(out.errors.join('\n')).toContain('osc1.shape');
    expect(out.errors.join('\n')).toMatch(/filter\.cutoff.*must be/);
  });

  it('warns about song-level ids in a sound without failing', async () => {
    const out = jsonOf(await tool('validate_preset').handler({
      preset: { ...PRESET, params: { ...PRESET.params, 'transport.bpm': 140 } },
    }));
    expect(out.ok).toBe(true);
    expect(out.warnings.join('\n')).toContain('transport.bpm');
  });

  it('points a song file at the right tool', async () => {
    const out = jsonOf(await tool('validate_preset').handler({ preset: { format: 'websynth-song' } }));
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toContain('song file');
  });
});

describe('expand_preset', () => {
  it('fills every patch param from the defaults, keeping the authored values', async () => {
    const file = jsonOf(await tool('expand_preset').handler({ preset: PRESET }));
    expect(file.format).toBe('websynth-preset');
    expect(file.name).toBe('Tool Bass');
    expect(file.params['filter.cutoff']).toBe(62);
    // Unmentioned patch params arrive at their registered defaults…
    const bus = new ParamBus();
    registerDefaults(bus);
    expect(file.params['osc1.wave']).toBe(bus.def('osc1.wave')!.default);
    // …and song-level params stay out of a sound entirely.
    expect(file.params['transport.bpm']).toBeUndefined();
  });

  it('expands every entry of a bank', async () => {
    const file = jsonOf(await tool('expand_preset').handler({ preset: BANK }));
    expect(file.format).toBe('websynth-preset-bank');
    expect(Object.keys(file.presets)).toEqual(['one', 'two']);
    expect(file.presets.one['filter.cutoff']).toBe(60);
    expect(file.presets.two['env.amp.attack']).toBeTypeOf('number');
  });
});

describe('save_preset', () => {
  it('writes <name>.preset.websynth.json, importable by the app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const out = jsonOf(await tool('save_preset', { cwd: dir }).handler({ preset: PRESET }));
      expect(out.ok).toBe(true);
      expect(out.path.endsWith('Tool_Bass.preset.websynth.json')).toBe(true);
      // Round-trips through the app's own file parser.
      const parsed = validatePresetPayload(JSON.parse(readFileSync(out.path, 'utf8')));
      expect(parsed.ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes a bank under the bank extension', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const out = jsonOf(await tool('save_preset', { cwd: dir }).handler({ preset: BANK }));
      expect(out).toMatchObject({ ok: true, kind: 'bank' });
      expect(out.path.endsWith('Tool_Set.bank.websynth.json')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('an invalid preset writes nothing and reports the errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const out = jsonOf(await tool('save_preset', { cwd: dir }).handler({ preset: { format: 'nope' } }));
      expect(out.ok).toBe(false);
      expect(existsSync(join(dir, 'preset.preset.websynth.json'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/* ---------------- drum kits (drum-kit-authoring.md) ---------------- */

const KIT = {
  format: 'websynth-drum-kits', version: 1, name: 'Tool Kits',
  kits: { Dusty: { 'drum.t0.tune': -3, 'fx.drum.reverb.on': 1 }, '808': { 'drum.t0.decay': 0.9 } },
};

describe('the drum-kit tools (REQ-mcp-serves-kit-tools)', () => {
  it('get_kit_format returns the guide, citing the published site by default', async () => {
    vi.stubEnv('WEBSYNTH_BASE_URL', undefined);
    try {
      const guide = textOf(await tool('get_kit_format').handler({}));
      expect(guide).toContain('https://vast.status201.com/schema/websynth-drum-kits.schema.json');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('validate_kit returns the names the kits will have (REQ-a-kit-takes-no-factory-name)', async () => {
    const t = tool('validate_kit');
    const out = jsonOf(await t.handler({ kit: KIT }));
    expect(out).toEqual({ ok: true, name: 'Tool Kits', kits: ['808 2', 'Dusty'], errors: [], warnings: [] });
    expect(jsonOf(await t.handler({ kit: JSON.stringify(KIT) }))).toEqual(out);
  });

  it('a wrong kit is a successful call with the reasons', async () => {
    const t = tool('validate_kit');
    const res = await t.handler({ kit: { ...KIT, kits: { A: { 'drum.t0.snap': 1, 'drum.t0.decay': 9 } } } });
    expect(res.isError).toBeFalsy();
    expect(jsonOf(res).ok).toBe(false);
    expect(jsonOf(res).errors.join(' ')).toMatch(/drum\.t0\.snap.*drum\.t0\.decay/);
    expect(jsonOf(await t.handler({ kit: '{ nope' })).errors[0]).toContain('kit is not valid JSON');
    expect(jsonOf(await t.handler({})).errors[0]).toContain('kit is required');
    expect(jsonOf(await t.handler({ kit: { format: 'websynth-song' } })).errors[0]).toContain('Song tab');
  });

  it('save_kit writes <name>.kits.websynth.json, which the app imports, without what is no kit param', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const kit = { ...KIT, kits: { ...KIT.kits, Muted: { 'drum.t0.mute': 1, 'drum.choke': 1 } } };
      const out = jsonOf(await tool('save_kit', { cwd: dir }).handler({ kit }));
      expect(out).toMatchObject({ ok: true, kits: ['808 2', 'Dusty', 'Muted'] });
      expect(out.warnings.join(' ')).toContain('drum.t0.mute');
      expect(out.path.endsWith('Tool_Kits.kits.websynth.json')).toBe(true);
      const bus = new ParamBus();
      registerDefaults(bus);
      const read = parseKitsPayload(readFileSync(out.path, 'utf8'), bus);
      expect(read).toEqual({ ok: true, name: 'Tool Kits', kits: { '808 2': KIT.kits['808'], Dusty: KIT.kits.Dusty, Muted: { 'drum.choke': 1 } } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('an invalid kit writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      expect(jsonOf(await tool('save_kit', { cwd: dir }).handler({ kit: { format: 'nope' } })).ok).toBe(false);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// mcp-server.md REQ-an-mcp-write-stays-in-the-working-directory / untrusted-input.md REQ-mcp-writes-stay-in-the-working-directory. safeName only sanitizes the
// FILENAME; `dir` was unconstrained and mkdirSync(…, {recursive:true}) would
// build the path on the way out. The caller is a model, and a model summarising
// a hostile song file is a prompt-injection route to an arbitrary file write.
describe('save_song / save_preset / save_kit directory containment', () => {
  const escapes = ['..', '../..', '../../../evil', 'a/../../../evil'];

  it('refuses a dir that resolves outside the working directory', async () => {
    for (const dir of escapes) {
      const cwd = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
      try {
        await expect(
          tool('save_song', { cwd }).handler({ song: AUTHOR, dir }),
          dir,
        ).rejects.toThrow(/must stay inside/);
        await expect(
          tool('save_preset', { cwd }).handler({ preset: PRESET, dir }),
          dir,
        ).rejects.toThrow(/must stay inside/);
        await expect(
          tool('save_kit', { cwd }).handler({ kit: KIT, dir }),
          dir,
        ).rejects.toThrow(/must stay inside/);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    }
  });

  it('refuses an absolute dir', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    const outside = mkdtempSync(join(tmpdir(), 'websynth-outside-'));
    try {
      await expect(tool('save_song', { cwd }).handler({ song: AUTHOR, dir: outside }))
        .rejects.toThrow(/must stay inside/);
      // Nothing was created on the way out, either.
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('still writes into a nested dir inside cwd (regression)', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    try {
      const out = jsonOf(await tool('save_song', { cwd }).handler({ song: AUTHOR, dir: 'sub/dir' }));
      expect(out.ok).toBe(true);
      expect(existsSync(out.path)).toBe(true);
      expect(out.path.startsWith(cwd)).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// mcp-server.md REQ-read-midi-reads-a-file-for-an-arranger; the analysis itself is
// pinned in tests/state/midi-file.test.ts.
describe('read_midi', () => {
  // Two 4/4 bars of eighths at ppq 96: the grid is 1/8.
  const MID = notesFile([[0, 48, 60], [48, 48, 64], [384, 48, 60], [432, 48, 64]]);
  const b64 = Buffer.from(MID).toString('base64');

  it('summarises a file passed as base64', async () => {
    const res = await tool('read_midi').handler({ base64: b64 });
    expect(res.isError).toBeUndefined();
    const out = jsonOf(res);
    expect(out).toMatchObject({ ok: true, bars: 2, tempo: { bpm: 120 }, meter: { first: '4/4' } });
    expect(out.grid.label).toBe('1/8');
    expect(out.repeats).toEqual([{ bars: [1, 2] }]);
    expect(out.listing[0].channels['1']).toBe('0:C4/2 2:E4/2');
    expect(out.warnings).toEqual([]);
  });

  it('returns ok:false, not isError, for a file that is not MIDI', async () => {
    const res = await tool('read_midi').handler({ base64: Buffer.from('not a midi file').toString('base64') });
    expect(res.isError).toBeUndefined();
    const out = jsonOf(res);
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/MThd/);
  });

  it('reads a path outside the working directory on the local profile', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'websynth-mcp-'));
    const elsewhere = mkdtempSync(join(tmpdir(), 'websynth-midi-'));
    try {
      const file = join(elsewhere, 'song.mid');
      writeFileSync(file, MID);
      const out = jsonOf(await tool('read_midi', { cwd }).handler({ path: file, fromBar: 2 }));
      expect(out.ok).toBe(true);
      expect(out.window).toEqual({ fromBar: 2, toBar: 2, truncated: false });

      const big = join(elsewhere, 'big.mid');
      writeFileSync(big, new Uint8Array(MAX_MIDI_FILE_BYTES + 1));
      const tooBig = jsonOf(await tool('read_midi', { cwd }).handler({ path: big }));
      expect(tooBig.ok).toBe(false);
      expect(tooBig.errors[0]).toMatch(String(MAX_MIDI_FILE_BYTES));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('a path that cannot be read is a runtime failure', async () => {
    await expect(tool('read_midi').handler({ path: join(tmpdir(), 'no-such-dir-websynth', 'x.mid') })).rejects.toThrow();
  });

  it('has no path on the remote profile, and refuses one', async () => {
    const remote = tool('read_midi', { allowWrites: false });
    expect(Object.keys(remote.inputSchema.properties as object)).not.toContain('path');
    const out = jsonOf(await remote.handler({ path: '/etc/passwd' }));
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/base64/);
    expect(jsonOf(await remote.handler({ base64: b64 })).ok).toBe(true);
  });

  it('refuses neither or both inputs, and bad window arguments', async () => {
    const t = tool('read_midi');
    expect(jsonOf(await t.handler({})).ok).toBe(false);
    expect(jsonOf(await t.handler({ base64: b64, path: 'x.mid' })).ok).toBe(false);
    expect(jsonOf(await t.handler({ base64: b64, fromBar: 0 })).ok).toBe(false);
    expect(jsonOf(await t.handler({ base64: b64, channels: [17] })).ok).toBe(false);
  });
});

// mcp-server.md REQ-draft-midi-drafts-a-song; the draft itself is pinned in
// tests/state/midi-draft.test.ts.
describe('draft_midi', () => {
  // Channel 1 (busiest), channel 2, and a kick on channel 10.
  const MID = notesFile([[0, 24, 60, 0], [96, 24, 64, 0], [192, 24, 67, 0], [0, 192, 40, 1], [0, 24, 36, 9]]);
  const b64 = Buffer.from(MID).toString('base64');

  it('drafts the busiest channel and the drums by default, as an author song with no sound', async () => {
    const res = await tool('draft_midi').handler({ base64: b64 });
    expect(res.isError).toBeUndefined();
    const out = jsonOf(res);
    expect(out.ok).toBe(true);
    expect(out.song).toMatchObject({ format: 'websynth-song-author', name: 'MIDI draft', seqChain: 'A' });
    expect(out.song.drums).toEqual([{ kick: [{ step: 0, velocity: 0.79 }] }]);
    expect(Object.keys(out.song.params).every((k: string) => /^(transport|seq|drum)\./.test(k))).toBe(true);
    expect(out.report.seq).toMatchObject({ banks: 1 });
    // What it returns is what validate_song accepts.
    expect(expandAuthorSong(out.song).ok).toBe(true);
  });

  it('takes the channels, the drums switch and a name', async () => {
    const out = jsonOf(await tool('draft_midi').handler({ base64: b64, channels: [1, 2], drums: false, name: 'Two' }));
    expect(out.song.name).toBe('Two');
    expect(out.song.drums).toBeUndefined();
    expect(out.song.params['voicing.mode']).toBe(1);
  });

  it('names the song after a path, and has no path on the remote profile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'websynth-draft-'));
    try {
      const file = join(dir, 'Groove.mid');
      writeFileSync(file, MID);
      expect(jsonOf(await tool('draft_midi', { cwd: dir }).handler({ path: file })).song.name).toBe('Groove');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const remote = tool('draft_midi', { allowWrites: false });
    expect(Object.keys(remote.inputSchema.properties as object)).not.toContain('path');
    expect(jsonOf(await remote.handler({ path: 'x.mid' })).ok).toBe(false);
  });

  it('returns ok:false when the selection leaves nothing to draft, never an empty song', async () => {
    const out = jsonOf(await tool('draft_midi').handler({ base64: b64, channels: [10], drums: false }));
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/Nothing to draft/);
  });

  it('returns ok:false for bad arguments and for a file that is not MIDI', async () => {
    const t = tool('draft_midi');
    expect(jsonOf(await t.handler({ base64: b64, channels: Array(17).fill(1) })).ok).toBe(false);
    expect(jsonOf(await t.handler({ base64: b64, channels: [0] })).ok).toBe(false);
    expect(jsonOf(await t.handler({ base64: b64, drums: 'yes' })).ok).toBe(false);
    const bad = await t.handler({ base64: Buffer.from('not a midi file').toString('base64') });
    expect(bad.isError).toBeUndefined();
    expect(jsonOf(bad).errors[0]).toMatch(/MThd/);
  });
});
