/**
 * Minimal dependency-free ZIP codec (ADR-003: no runtime deps) for the
 * project-export bundle (project-export.md REQ-zip-codec-is-hand-written-and-budgeted). Deliberately small:
 *
 * Writer — local headers + central directory + EOCD. UTF-8 names (bit 11),
 * a fixed DOS timestamp so output is deterministic. `.json` entries are
 * deflated (method 8, via the platform `CompressionStream`) when available;
 * everything else is stored (method 0 — MP3 is incompressible, WAV gains
 * little).
 *
 * Reader — robust against hand-re-zipped archives: finds the EOCD by backward
 * scan (tolerates trailing bytes/comments), trusts the *central directory*
 * sizes/CRC/offsets (sidesteps streaming-zipper data descriptors), and reads
 * each local header's own name/extra lengths to locate the data. Accepts
 * methods 0 + 8, skips `…/` directory entries, CRC-verifies every entry, and
 * throws a typed `ZipError` on zip64, unknown methods, bad CRC or truncation.
 *
 * Both come in two shapes (project-export.md REQ-one-codec-two-shapes): whole byte
 * arrays for a project, and `zipBlob` / `openZip`, which hold one entry at a time.
 */
import { hasCompression, deflateRaw, inflateRaw, InflateLimitError } from './compression';
import { MAX_ZIP_ENTRIES, MAX_ZIP_ENTRY_BYTES, MAX_ZIP_TOTAL_BYTES } from '../state/limits';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Thrown for any malformed / unsupported archive (mirrors SignalDecodeError). */
export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

// ---- CRC-32 (IEEE, table-based) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ---- shared constants ----

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const FLAG_UTF8 = 0x0800;
// 2020-01-01 00:00:00 as DOS date/time — fixed so zipWrite is deterministic.
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// ---- writer ----

/** Deflate `.json` entries when the platform can; store everything else. */
async function encodeEntryData(name: string, data: Uint8Array): Promise<{ method: number; bytes: Uint8Array }> {
  if (name.toLowerCase().endsWith('.json') && hasCompression()) {
    return { method: METHOD_DEFLATE, bytes: await deflateRaw(data) };
  }
  return { method: METHOD_STORE, bytes: data };
}

/** The archive, piece by piece: each entry's header and data, then the directory. */
async function* zipParts(entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  interface Written {
    nameBytes: Uint8Array;
    method: number;
    crc: number;
    compressedSize: number;
    size: number;
    offset: number;
  }
  const written: Written[] = [];
  let offset = 0;

  for await (const e of entries) {
    const nameBytes = encoder.encode(e.name);
    const { method, bytes } = await encodeEntryData(e.name, e.data);
    const w: Written = {
      nameBytes,
      method,
      crc: crc32(e.data),
      compressedSize: bytes.length,
      size: e.data.length,
      offset,
    };
    written.push(w);

    const header = new Uint8Array(30 + nameBytes.length);
    const v = new DataView(header.buffer);
    v.setUint32(0, SIG_LOCAL, true);
    v.setUint16(4, 20, true);              // version needed
    v.setUint16(6, FLAG_UTF8, true);
    v.setUint16(8, method, true);
    v.setUint16(10, DOS_TIME, true);
    v.setUint16(12, DOS_DATE, true);
    v.setUint32(14, w.crc, true);
    v.setUint32(18, w.compressedSize, true);
    v.setUint32(22, w.size, true);         // uncompressed size
    v.setUint16(26, nameBytes.length, true);
    v.setUint16(28, 0, true);              // extra length
    header.set(nameBytes, 30);
    offset += header.length + bytes.length;
    yield header;
    yield bytes;
  }

  const centralStart = offset;
  for (const w of written) {
    const rec = new Uint8Array(46 + w.nameBytes.length);
    const v = new DataView(rec.buffer);
    v.setUint32(0, SIG_CENTRAL, true);
    v.setUint16(4, 20, true);              // version made by
    v.setUint16(6, 20, true);              // version needed
    v.setUint16(8, FLAG_UTF8, true);
    v.setUint16(10, w.method, true);
    v.setUint16(12, DOS_TIME, true);
    v.setUint16(14, DOS_DATE, true);
    v.setUint32(16, w.crc, true);
    v.setUint32(20, w.compressedSize, true);
    v.setUint32(24, w.size, true);
    v.setUint16(28, w.nameBytes.length, true);
    // extra/comment/disk/attrs all zero
    v.setUint32(42, w.offset, true);
    rec.set(w.nameBytes, 46);
    offset += rec.length;
    yield rec;
  }

  const eocd = new Uint8Array(22);
  const v = new DataView(eocd.buffer);
  v.setUint32(0, SIG_EOCD, true);
  v.setUint16(8, written.length, true);         // entries on this disk
  v.setUint16(10, written.length, true);        // entries total
  v.setUint32(12, offset - centralStart, true); // central dir size
  v.setUint32(16, centralStart, true);          // central dir offset
  yield eocd;
}

export async function zipWrite(entries: ZipEntry[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of zipParts(entries)) {
    parts.push(part);
    length += part.length;
  }
  const out = new Uint8Array(length);
  let pos = 0;
  for (const part of parts) { out.set(part, pos); pos += part.length; }
  return out;
}

/**
 * The same archive as a `Blob` (project-export.md REQ-one-codec-two-shapes). Each
 * piece is handed to the browser as it is made, and may be kept on disk there, so
 * an archive far larger than one entry never sits in this heap whole.
 */
export async function zipBlob(entries: AsyncIterable<ZipEntry>): Promise<Blob> {
  const parts: Blob[] = [];
  for await (const part of zipParts(entries)) parts.push(new Blob([part as BlobPart]));
  return new Blob(parts, { type: 'application/zip' });
}

// ---- reader ----

/** What a reader refuses to go past. */
export interface ZipLimits {
  entries: number;
  entryBytes: number;
  totalBytes: number;
}

const PROJECT_LIMITS: ZipLimits = {
  entries: MAX_ZIP_ENTRIES,
  entryBytes: MAX_ZIP_ENTRY_BYTES,
  totalBytes: MAX_ZIP_TOTAL_BYTES,
};

/** Where the bytes come from: an array, or a file read a slice at a time. */
interface ByteSource {
  length: number;
  slice(start: number, end: number): Uint8Array | Promise<Uint8Array>;
}

/** One entry of an opened archive. */
export interface ZipEntryInfo {
  readonly name: string;
  /** Uncompressed, as the directory declares it; checked when the entry is read. */
  readonly size: number;
}

interface LocatedEntry extends ZipEntryInfo {
  method: number;
  crc: number;
  compressedSize: number;
  localOffset: number;
}

const viewOf = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Backward-scan for the EOCD signature (tolerates trailing bytes/comments). */
function findEocd(view: DataView): number {
  for (let i = view.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) return i;
  }
  throw new ZipError('Not a zip file (no end-of-central-directory record).');
}

/** The archive's directory: every file in it, within `limits`, before any is read. */
async function readDirectory(src: ByteSource, limits: ZipLimits): Promise<LocatedEntry[]> {
  if (src.length < 22) throw new ZipError('Not a zip file (too short).');
  // EOCD is 22 bytes + up to a 65535-byte comment.
  const tailStart = Math.max(0, src.length - 22 - 0xffff);
  const tail = viewOf(await src.slice(tailStart, src.length));
  const eocdInTail = findEocd(tail);
  const eocd = tailStart + eocdInTail;
  const count = tail.getUint16(eocdInTail + 10, true);
  const centralOffset = tail.getUint32(eocdInTail + 16, true);
  if (count === 0xffff || centralOffset === 0xffffffff) {
    throw new ZipError('Zip64 archives are not supported.');
  }
  if (centralOffset >= src.length) throw new ZipError('Corrupt zip (central directory out of range).');
  // A zip is untrusted input (untrusted-input.md REQ-bounds-in-the-validator-sizes-in-the-codec): refuse an absurd entry
  // count before walking it, so the loop below can never be the attack.
  if (count > limits.entries) {
    throw new ZipError(`Zip has ${count} entries — the limit is ${limits.entries}.`);
  }

  const central = await src.slice(centralOffset, Math.max(centralOffset, eocd));
  const view = viewOf(central);
  const out: LocatedEntry[] = [];
  let totalBytes = 0;
  let pos = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > central.length || view.getUint32(pos, true) !== SIG_CENTRAL) {
      throw new ZipError('Corrupt zip (bad central directory record).');
    }
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    if (size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new ZipError('Zip64 entries are not supported.');
    }
    const name = decoder.decode(central.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory entry

    // Pre-flight budget: the central directory already declares the uncompressed
    // size, so an oversized entry is refused BEFORE it is inflated. (The inflate
    // is capped too — a lying header must not buy a bomb — but checking the
    // declaration first turns the common case into a cheap refusal.)
    if (size > limits.entryBytes) {
      throw new ZipError(`Zip entry "${name}" declares ${size} bytes — the limit is ${limits.entryBytes}.`);
    }
    totalBytes += size;
    if (totalBytes > limits.totalBytes) {
      throw new ZipError(`Zip contents exceed the ${limits.totalBytes} byte total limit.`);
    }
    out.push({ name, size, method, crc, compressedSize, localOffset });
  }
  return out;
}

/** One entry's data, inflated under the cap and checked against its size and CRC. */
async function readEntry(src: ByteSource, e: LocatedEntry, limits: ZipLimits): Promise<Uint8Array> {
  // The local header's own name/extra lengths may differ from the central
  // record's — read them to locate the data.
  const header = viewOf(await src.slice(e.localOffset, e.localOffset + 30));
  if (header.byteLength < 30 || header.getUint32(0, true) !== SIG_LOCAL) {
    throw new ZipError(`Corrupt zip (bad local header for "${e.name}").`);
  }
  const dataStart = e.localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  if (dataStart + e.compressedSize > src.length) {
    throw new ZipError(`Corrupt zip (truncated data for "${e.name}").`);
  }
  if (e.method === METHOD_STORE && e.compressedSize !== e.size) {
    throw new ZipError(`Corrupt zip (CRC mismatch for "${e.name}").`); // stored data is its own size
  }
  const compressed = await src.slice(dataStart, dataStart + e.compressedSize);

  let data: Uint8Array;
  if (e.method === METHOD_STORE) {
    data = compressed;
  } else if (e.method === METHOD_DEFLATE) {
    if (!hasCompression()) {
      throw new ZipError('This browser cannot inflate compressed zip entries (no DecompressionStream).');
    }
    try {
      data = await inflateRaw(compressed, limits.entryBytes);
    } catch (err) {
      // Separate the two failures: a bomb is not a corrupt file, and telling
      // the user "corrupt" for an oversized entry would send them fixing the
      // wrong thing.
      if (err instanceof InflateLimitError) {
        throw new ZipError(`Zip entry "${e.name}" expands past the ${limits.entryBytes} byte limit.`);
      }
      throw new ZipError(`Corrupt zip (bad deflate stream for "${e.name}").`);
    }
  } else {
    throw new ZipError(`Unsupported compression method ${e.method} for "${e.name}".`);
  }
  if (data.length !== e.size || crc32(data) !== e.crc) {
    throw new ZipError(`Corrupt zip (CRC mismatch for "${e.name}").`);
  }
  return data;
}

/** Every entry of an archive already in memory. A stored entry's data is a view into `bytes`. */
export async function zipRead(bytes: Uint8Array): Promise<ZipEntry[]> {
  const src: ByteSource = { length: bytes.length, slice: (a, b) => bytes.subarray(a, b) };
  const entries: ZipEntry[] = [];
  for (const e of await readDirectory(src, PROJECT_LIMITS)) {
    entries.push({ name: e.name, data: await readEntry(src, e, PROJECT_LIMITS) });
  }
  return entries;
}

export interface ZipArchive {
  readonly entries: readonly ZipEntryInfo[];
  /** One entry's data, checked. `entry` is one of `entries`. */
  read(entry: ZipEntryInfo): Promise<Uint8Array>;
}

/**
 * Open an archive by its directory alone, reading each entry on demand
 * (project-export.md REQ-one-codec-two-shapes): what a file holds is known, and
 * refused, before its data is touched.
 */
export async function openZip(file: Blob, limits: ZipLimits = PROJECT_LIMITS): Promise<ZipArchive> {
  const src: ByteSource = {
    length: file.size,
    slice: async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()),
  };
  const entries = await readDirectory(src, limits);
  return {
    entries,
    read: (entry) => readEntry(src, entry as LocatedEntry, limits),
  };
}
