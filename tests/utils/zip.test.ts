import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { zipWrite, zipRead, zipBlob, openZip, crc32, ZipError, type ZipEntry } from '../../src/utils/zip';
import { hasCompression } from '../../src/utils/compression';
import { MAX_ZIP_ENTRIES, MAX_ZIP_ENTRY_BYTES } from '../../src/state/limits';

const enc = new TextEncoder();

function bytesOf(s: string): Uint8Array {
  return enc.encode(s);
}

/** All 256 byte values — catches sign/encoding slips in the store path. */
function fullRange(): Uint8Array {
  return new Uint8Array(Array.from({ length: 256 }, (_, i) => i));
}

describe('crc32', () => {
  it('matches the standard test vectors', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(bytesOf('123456789'))).toBe(0xcbf43926);
  });
});

describe('zipWrite / zipRead round-trip', () => {
  it('round-trips stored entries: empty, UTF-8 name, full byte range', async () => {
    const entries: ZipEntry[] = [
      { name: 'empty.bin', data: new Uint8Array(0) },
      { name: 'samples/0-ünïcode 音.wav', data: fullRange() },
      { name: 'samples/3-kick.mp3', data: bytesOf('not really mp3') },
    ];
    const zip = await zipWrite(entries);
    const back = await zipRead(zip);
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (let i = 0; i < entries.length; i++) {
      expect(Array.from(back[i]!.data)).toEqual(Array.from(entries[i]!.data));
    }
  });

  it('produces deterministic output for stored entries', async () => {
    const entries: ZipEntry[] = [{ name: 'a.wav', data: fullRange() }];
    const a = await zipWrite(entries);
    const b = await zipWrite(entries);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('tolerates trailing garbage after the EOCD (hand-re-zipped archives)', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('payload') }]);
    const padded = new Uint8Array(zip.length + 40);
    padded.set(zip, 0);
    padded.fill(0x41, zip.length); // 'A' * 40 pretend-comment
    const back = await zipRead(padded);
    expect(back).toHaveLength(1);
    expect(new TextDecoder().decode(back[0]!.data)).toBe('payload');
  });

  it('returns duplicate names as-is (caller decides)', async () => {
    const zip = await zipWrite([
      { name: 'x.bin', data: bytesOf('one') },
      { name: 'x.bin', data: bytesOf('two') },
    ]);
    const back = await zipRead(zip);
    expect(back.map((e) => new TextDecoder().decode(e.data))).toEqual(['one', 'two']);
  });

  it('reads a subarray view (non-zero byteOffset) correctly', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('offset-safe') }]);
    const shifted = new Uint8Array(zip.length + 7);
    shifted.set(zip, 7);
    const back = await zipRead(shifted.subarray(7));
    expect(new TextDecoder().decode(back[0]!.data)).toBe('offset-safe');
  });
});

describe('the Blob shapes (project-export.md REQ-one-codec-two-shapes)', () => {
  const entries: ZipEntry[] = [
    { name: 'song.json', data: bytesOf(JSON.stringify({ pad: 'x'.repeat(300) })) },
    { name: 'samples/0-音.wav', data: fullRange() },
    { name: 'empty.bin', data: new Uint8Array(0) },
  ];
  const limits = { entries: 3, entryBytes: 1000, totalBytes: 2000 };
  const blobOf = (b: Uint8Array): Blob => new Blob([b as BlobPart]);

  it('zipBlob writes the bytes zipWrite writes', async () => {
    const blob = await zipBlob((async function* () { yield* entries; })());
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(Array.from(await zipWrite(entries)));
  });

  it('openZip lists every entry and reads each one zipRead reads', async () => {
    const zip = await openZip(blobOf(await zipWrite(entries)));
    expect(zip.entries.map((e) => [e.name, e.size])).toEqual(entries.map((e) => [e.name, e.data.length]));
    for (const [i, e] of zip.entries.entries()) {
      expect(Array.from(await zip.read(e))).toEqual(Array.from(entries[i]!.data));
    }
  });

  it('holds to the limits it is given, before reading any entry', async () => {
    const blob = blobOf(await zipWrite(entries));
    await expect(openZip(blob, limits)).resolves.toBeTruthy();
    await expect(openZip(blob, { ...limits, entries: 2 })).rejects.toThrow(/the limit is 2/);
    await expect(openZip(blob, { ...limits, entryBytes: 255 })).rejects.toThrow(/the limit is 255/);
    await expect(openZip(blob, { ...limits, totalBytes: 400 })).rejects.toThrow(/total limit/);
  });

  it('refuses a flipped byte when that entry is read, and a truncated file at once', async () => {
    const bytes = await zipWrite([{ name: 'a.bin', data: fullRange() }]);
    bytes[30 + 5 + 9]! ^= 0xff;
    const zip = await openZip(blobOf(bytes));
    await expect(zip.read(zip.entries[0]!)).rejects.toThrow(/CRC mismatch/);
    await expect(openZip(blobOf(bytes.subarray(0, bytes.length - 23)))).rejects.toBeInstanceOf(ZipError);
  });
});

describe('zipRead error paths', () => {
  it('rejects garbage and truncated archives with ZipError', async () => {
    await expect(zipRead(bytesOf('PK not a zip'))).rejects.toBeInstanceOf(ZipError);
    const zip = await zipWrite([{ name: 'a.bin', data: fullRange() }]);
    await expect(zipRead(zip.subarray(0, 10))).rejects.toBeInstanceOf(ZipError);
    await expect(zipRead(new Uint8Array(0))).rejects.toBeInstanceOf(ZipError);
  });

  it('rejects a corrupted (bad-CRC) entry', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('checksummed') }]);
    const corrupted = zip.slice();
    // Local header is 30 bytes + 5-byte name; flip a data byte right after it.
    corrupted[30 + 'a.bin'.length]! ^= 0xff;
    await expect(zipRead(corrupted)).rejects.toThrow(/CRC mismatch/);
  });

  it('rejects an unknown compression method', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('stored') }]);
    const patched = zip.slice();
    // Method lives at central-record offset +10; find the central dir via EOCD.
    const view = new DataView(patched.buffer);
    const centralOffset = view.getUint32(patched.length - 22 + 16, true);
    view.setUint16(centralOffset + 10, 99, true);
    await expect(zipRead(patched)).rejects.toThrow(/method 99/);
  });

  it('rejects a zip64 EOCD (entry count 0xffff)', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('x') }]);
    const patched = zip.slice();
    const view = new DataView(patched.buffer);
    view.setUint16(patched.length - 22 + 10, 0xffff, true);
    await expect(zipRead(patched)).rejects.toThrow(/Zip64/);
  });
});

describe.runIf(hasCompression())('deflate (method 8)', () => {
  it('deflates .json entries and round-trips them', async () => {
    const json = JSON.stringify({ format: 'websynth-song', pad: 'x'.repeat(400) });
    const zip = await zipWrite([{ name: 'song.json', data: bytesOf(json) }]);
    // Local-header method field (offset 8) says deflate, and the payload shrank.
    expect(new DataView(zip.buffer).getUint16(8, true)).toBe(8);
    expect(zip.length).toBeLessThan(json.length);
    const back = await zipRead(zip);
    expect(new TextDecoder().decode(back[0]!.data)).toBe(json);
  });

  it('reads a method-8 fixture built by an independent writer (node:zlib)', async () => {
    // Hand-assemble a one-entry zip whose data was deflated by node:zlib —
    // proves the reader against a non-zipWrite producer.
    const name = bytesOf('song.json');
    const raw = bytesOf('{"hello":"zip"}');
    const compressed = new Uint8Array(deflateRawSync(raw));
    const crc = crc32(raw);

    const local = new Uint8Array(30 + name.length);
    let v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(8, 8, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, compressed.length, true);
    v.setUint32(22, raw.length, true);
    v.setUint16(26, name.length, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    v = new DataView(central.buffer);
    v.setUint32(0, 0x02014b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 20, true);
    v.setUint16(10, 8, true);
    v.setUint32(16, crc, true);
    v.setUint32(20, compressed.length, true);
    v.setUint32(24, raw.length, true);
    v.setUint16(28, name.length, true);
    v.setUint32(42, 0, true); // local header offset
    central.set(name, 46);

    const centralStart = local.length + compressed.length;
    const eocd = new Uint8Array(22);
    v = new DataView(eocd.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, 1, true);
    v.setUint16(10, 1, true);
    v.setUint32(12, central.length, true);
    v.setUint32(16, centralStart, true);

    const zip = new Uint8Array(centralStart + central.length + 22);
    zip.set(local, 0);
    zip.set(compressed, local.length);
    zip.set(central, centralStart);
    zip.set(eocd, centralStart + central.length);

    const back = await zipRead(zip);
    expect(back).toHaveLength(1);
    expect(back[0]!.name).toBe('song.json');
    expect(new TextDecoder().decode(back[0]!.data)).toBe('{"hello":"zip"}');
  });
});

// untrusted-input.md REQ-bounds-in-the-validator-sizes-in-the-codec / project-export.md REQ-zip-codec-is-hand-written-and-budgeted. A project zip can arrive
// from a share link (#songUrl=…/x.zip), so the reader is budgeted, not trusting.
describe('zipRead budgets (zip bomb)', () => {
  /** Patch the EOCD's entry count without touching anything else. */
  function withEocdCount(zip: Uint8Array, count: number): Uint8Array {
    const patched = zip.slice();
    new DataView(patched.buffer).setUint16(patched.length - 22 + 10, count, true);
    return patched;
  }

  it('refuses an absurd entry count before walking the directory', async () => {
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('x') }]);
    await expect(zipRead(withEocdCount(zip, MAX_ZIP_ENTRIES + 1)))
      .rejects.toThrow(new RegExp(`${MAX_ZIP_ENTRIES}`));
    // ...and it is a ZipError, so the import UI shows its bullet list as usual.
    await expect(zipRead(withEocdCount(zip, MAX_ZIP_ENTRIES + 1))).rejects.toBeInstanceOf(ZipError);
  });

  it('refuses an entry whose DECLARED size is over the cap, without inflating', async () => {
    // The central directory advertises the uncompressed size, so the cheap
    // refusal happens before a single byte is decompressed.
    const zip = await zipWrite([{ name: 'a.bin', data: bytesOf('small') }]);
    const patched = zip.slice();
    const view = new DataView(patched.buffer);
    const centralOffset = view.getUint32(patched.length - 22 + 16, true);
    view.setUint32(centralOffset + 24, MAX_ZIP_ENTRY_BYTES + 1, true); // uncompressed size
    await expect(zipRead(patched)).rejects.toThrow(/limit/i);
  });

  it('still reads an ordinary zip (the caps are nowhere near real content)', async () => {
    const zip = await zipWrite([
      { name: 'song.json', data: bytesOf(JSON.stringify({ format: 'websynth-song' })) },
      { name: 'samples/0-clip.wav', data: fullRange() },
    ]);
    expect(await zipRead(zip)).toHaveLength(2);
  });
});
