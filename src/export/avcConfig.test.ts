import { describe, expect, it } from 'vitest';
import {
  annexBToLengthPrefixed,
  buildAvcDecoderConfigRecord,
  findParameterSets,
  splitAnnexB,
  withoutParameterSets,
} from './avcConfig';

/**
 * These bytes are real: a 540x960 High-profile H.264 stream produced by
 * ffmpeg/x264 (`testsrc`, keyint=1), parsed out of the Annex B elementary
 * stream and compared against the avcC box ffmpeg itself wrote into an MP4 of
 * the same stream. If the record builder drifts, the byte comparison fails.
 */
const SPS_HEX = '6764101facb81103cf7e022000000300200000078080';
const PPS_HEX = '68ee0f2c8b';
/** The avcC box payload ffmpeg produced for that stream, byte for byte. */
const AVCC_HEX =
  '0164101fffe100166764101facb81103cf7e02200000030020000007808001000568ee0f2c8bfdf8f800';

const bytes = (hex: string): Uint8Array =>
  new Uint8Array(hex.match(/.{2}/g)?.map((b) => Number.parseInt(b, 16)) ?? []);

/** One Annex B access unit: SPS, PPS, then an IDR slice. */
const ANNEX_B = (() => {
  const sps = bytes(SPS_HEX);
  const pps = bytes(PPS_HEX);
  const idr = bytes('65888400');
  const out = new Uint8Array(4 + sps.length + 4 + pps.length + 4 + idr.length);
  let o = 0;
  for (const unit of [sps, pps, idr]) {
    out.set([0, 0, 0, 1], o);
    o += 4;
    out.set(unit, o);
    o += unit.length;
  }
  return out;
})();

describe('buildAvcDecoderConfigRecord', () => {
  it('reproduces the avcC box ffmpeg writes for the same stream', () => {
    const record = buildAvcDecoderConfigRecord(bytes(SPS_HEX), bytes(PPS_HEX));
    expect(Buffer.from(record).toString('hex')).toBe(AVCC_HEX);
  });

  it('refuses an SPS too short to describe a stream', () => {
    expect(() => buildAvcDecoderConfigRecord(bytes('6764'), bytes(PPS_HEX))).toThrow(/too short/);
  });

  it('omits the High-profile extension for a baseline SPS', () => {
    // profile_idc 66 (baseline), level 3.0
    const sps = bytes('6742001e95a8158d40');
    const record = buildAvcDecoderConfigRecord(sps, bytes(PPS_HEX));
    expect(Buffer.from(record).toString('hex')).toBe(
      '0142001effe100096742001e95a8158d4001000568ee0f2c8b',
    );
  });
});

describe('splitAnnexB', () => {
  it('finds the NAL units and their types', () => {
    const units = splitAnnexB(ANNEX_B);
    expect(units.map((u) => u.type)).toEqual([7, 8, 5]);
    expect(units[0]?.data.length).toBe(bytes(SPS_HEX).length);
    expect(Buffer.from(units[1]?.data ?? []).toString('hex')).toBe(PPS_HEX);
  });

  it('handles a 3-byte start code as well as a 4-byte one', () => {
    const stream = new Uint8Array([0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, 0x07, 0x64, 0x10, 0x1f]);
    const units = splitAnnexB(stream);
    expect(units.map((u) => u.type)).toEqual([9, 7]);
    expect(units[1]?.data.length).toBe(4);
  });

  it('returns nothing for a buffer with no start code', () => {
    expect(splitAnnexB(new Uint8Array([1, 2, 3, 4]))).toEqual([]);
  });
});

describe('annexBToLengthPrefixed', () => {
  it('writes a 4-byte length in front of every NAL unit', () => {
    const out = annexBToLengthPrefixed(ANNEX_B);
    const spsLength = bytes(SPS_HEX).length;
    const ppsLength = bytes(PPS_HEX).length;
    expect(out.length).toBe(3 * 4 + spsLength + ppsLength + 4);
    expect(Array.from(out.slice(0, 4))).toEqual([0, 0, 0, spsLength]);
    expect(Buffer.from(out.slice(4, 4 + spsLength)).toString('hex')).toBe(SPS_HEX);
    const ppsLengthOffset = 4 + spsLength;
    expect(Array.from(out.slice(ppsLengthOffset, ppsLengthOffset + 4))).toEqual([
      0,
      0,
      0,
      ppsLength,
    ]);
    expect(
      Buffer.from(out.slice(ppsLengthOffset + 4, ppsLengthOffset + 4 + ppsLength)).toString('hex'),
    ).toBe(PPS_HEX);
  });

  it('round-trips: splitting the converted buffer is not the same thing, but sizes line up', () => {
    const converted = annexBToLengthPrefixed(ANNEX_B);
    const units = splitAnnexB(ANNEX_B);
    const expected = units.reduce((sum, u) => sum + 4 + u.data.length, 0);
    expect(converted.length).toBe(expected);
  });
});

describe('findParameterSets', () => {
  it('picks the first SPS and PPS', () => {
    const sets = findParameterSets(splitAnnexB(ANNEX_B));
    expect(Buffer.from(sets?.sps ?? []).toString('hex')).toBe(SPS_HEX);
    expect(Buffer.from(sets?.pps ?? []).toString('hex')).toBe(PPS_HEX);
  });

  it('returns null when the PPS is missing', () => {
    const units = splitAnnexB(ANNEX_B).filter((u) => u.type !== 8);
    expect(findParameterSets(units)).toBeNull();
  });
});

describe('withoutParameterSets', () => {
  it('drops the SPS and PPS and keeps the slice', () => {
    const kept = withoutParameterSets(splitAnnexB(ANNEX_B));
    expect(kept.map((u) => u.type)).toEqual([5]);
  });
});

describe('annexBToLengthPrefixed with dropParameterSets', () => {
  it('keeps the parameter sets by default, which is what a key frame needs', () => {
    const kept = annexBToLengthPrefixed(ANNEX_B);
    const units = splitAnnexB(ANNEX_B);
    expect(kept.length).toBe(units.reduce((sum, u) => sum + 4 + u.data.length, 0));
  });

  it('drops them from a non-key sample so only the slice is written', () => {
    const dropped = annexBToLengthPrefixed(ANNEX_B, { dropParameterSets: true });
    const idr = bytes('65888400');
    expect(dropped.length).toBe(4 + idr.length);
    expect(Array.from(dropped.slice(0, 4))).toEqual([0, 0, 0, idr.length]);
    expect(Buffer.from(dropped.slice(4)).toString('hex')).toBe('65888400');
  });

  it('a key frame sample keeps the parameter sets the avcC also carries', () => {
    const key = annexBToLengthPrefixed(ANNEX_B, { dropParameterSets: false });
    const plain = annexBToLengthPrefixed(ANNEX_B);
    expect(Array.from(key)).toEqual(Array.from(plain));
  });
});
