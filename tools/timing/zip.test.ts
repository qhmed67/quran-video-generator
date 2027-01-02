import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { zipNames, zipRead } from './zip.ts';

/** Build a minimal ZIP (one stored + one deflated entry) for the test. */
function buildZip(): Buffer {
  const stored = Buffer.from('hello-store', 'utf8');
  const deflated = deflateRawSync(Buffer.from('hello-deflate'.repeat(20), 'utf8'));
  const local = (name: string, method: number, data: Buffer, uncompressed: number) => {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(uncompressed, 22);
    header.writeUInt16LE(name.length, 26);
    return Buffer.concat([header, Buffer.from(name), data]);
  };
  const central = (
    name: string,
    method: number,
    data: Buffer,
    uncompressed: number,
    offset: number,
  ) => {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(uncompressed, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    return Buffer.concat([header, Buffer.from(name)]);
  };
  const first = local('a.txt', 0, stored, stored.length);
  const second = local('b.txt', 8, deflated, Buffer.from('hello-deflate'.repeat(20)).length);
  const cdStart = first.length + second.length;
  const cd = Buffer.concat([
    central('a.txt', 0, stored, stored.length, 0),
    central('b.txt', 8, deflated, Buffer.from('hello-deflate'.repeat(20)).length, first.length),
  ]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(cdStart, 16);
  return Buffer.concat([first, second, cd, end]);
}

describe('zip reader', () => {
  it('lists entries and extracts stored and deflated files', () => {
    const zip = buildZip();
    expect(zipNames(zip).sort()).toEqual(['a.txt', 'b.txt']);
    expect(zipRead(zip, 'a.txt').toString()).toBe('hello-store');
    expect(zipRead(zip, 'b.txt').toString()).toBe('hello-deflate'.repeat(20));
  });

  it('throws on a missing entry', () => {
    expect(() => zipRead(buildZip(), 'nope.txt')).toThrowError(/not found/);
  });
});
