/**
 * Minimal ZIP reader (STORE + DEFLATE, no dependencies): enough to extract
 * one file from the quran-align release zip. Node's built-in `zlib` does
 * the inflation; the central directory is parsed by hand so the reader
 * works on the strip-types runtime the timing tools run under.
 */
import { inflateRawSync } from 'node:zlib';

function u16(buf: Buffer, off: number): number {
  return buf.readUInt16LE(off);
}

function u32(buf: Buffer, off: number): number {
  return buf.readUInt32LE(off);
}

interface CentralEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function centralDirectory(zip: Buffer): CentralEntry[] {
  // End of central directory record: search backwards for the signature.
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 * 2 - 65557); i--) {
    if (u32(zip, i) === 0x06054b50) {
      const count = u16(zip, i + 10);
      const cdOffset = u32(zip, i + 16);
      const entries: CentralEntry[] = [];
      let p = cdOffset;
      for (let n = 0; n < count; n++) {
        if (u32(zip, p) !== 0x02014b50) throw new Error('bad central directory entry');
        const nameLen = u16(zip, p + 28);
        const extraLen = u16(zip, p + 30);
        const commentLen = u16(zip, p + 32);
        entries.push({
          name: zip.toString('utf8', p + 46, p + 46 + nameLen),
          method: u16(zip, p + 10),
          compressedSize: u32(zip, p + 20),
          uncompressedSize: u32(zip, p + 24),
          localHeaderOffset: u32(zip, p + 42),
        });
        p += 46 + nameLen + extraLen + commentLen;
      }
      return entries;
    }
  }
  throw new Error('ZIP end-of-central-directory record not found');
}

/** Extract `name` from a ZIP buffer. Throws when the entry is absent. */
export function zipRead(zip: Buffer, name: string): Buffer {
  const entry = centralDirectory(zip).find((e) => e.name === name);
  if (!entry) throw new Error(`zip entry not found: ${name}`);
  const p = entry.localHeaderOffset;
  if (u32(zip, p) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
  const nameLen = u16(zip, p + 26);
  const extraLen = u16(zip, p + 28);
  const dataStart = p + 30 + nameLen + extraLen;
  const raw = zip.subarray(dataStart, dataStart + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) {
    const out = inflateRawSync(raw);
    if (out.length !== entry.uncompressedSize) {
      throw new Error(`size mismatch inflating ${name}: ${out.length} ≠ ${entry.uncompressedSize}`);
    }
    return out;
  }
  throw new Error(`unsupported compression method ${entry.method} for ${name}`);
}

/** Names of all entries in a ZIP buffer. */
export function zipNames(zip: Buffer): string[] {
  return centralDirectory(zip).map((e) => e.name);
}
