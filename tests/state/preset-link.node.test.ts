// @vitest-environment node
//
// The real deflate path of a sound link and its cap
// (preset-share-link.md REQ-a-preset-link-carries-a-sparse-preset, REQ-a-preset-link-is-bounded).
import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { encodePresetLink, decodePresetLink, readPresetLink } from '../../src/state/preset-link';
import { InflateLimitError } from '../../src/utils/compression';
import { MAX_PRESET_JSON_BYTES } from '../../src/state/limits';
import { ParamBus, registerDefaults } from '../../src/state/params';

const mkBus = (): ParamBus => { const b = new ParamBus(); registerDefaults(b); return b; };

describe('preset-link payloads (node → real deflate)', () => {
  it('round-trips a sound through a deflated payload', async () => {
    const bus = mkBus();
    const payload = await encodePresetLink(bus, 'Linked', { 'filter.cutoff': 40, 'filter.resonance': 2.4 });
    expect(payload.startsWith('j:')).toBe(false);
    expect(payload).toMatch(/^[A-Za-z0-9\-_]+$/);
    const parse = readPresetLink(await decodePresetLink(payload), bus);
    expect(parse.ok && parse.presets['Linked']!['filter.cutoff']).toBe(40);
  });

  it('refuses a payload that inflates past MAX_PRESET_JSON_BYTES, mid-inflate', async () => {
    const bomb = new Uint8Array(MAX_PRESET_JSON_BYTES + 1024);
    const payload = Buffer.from(deflateRawSync(bomb)).toString('base64url');
    await expect(decodePresetLink(payload)).rejects.toBeInstanceOf(InflateLimitError);
  });

  it('refuses an oversized uncompressed j: payload too', async () => {
    const payload = 'j:' + Buffer.from('x'.repeat(MAX_PRESET_JSON_BYTES + 1)).toString('base64url');
    await expect(decodePresetLink(payload)).rejects.toThrow(/sound link is larger/);
  });
});
