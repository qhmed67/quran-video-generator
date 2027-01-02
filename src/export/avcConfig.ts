/**
 * H.264 parameter sets for an MP4 file, built from the encoder's own output.
 *
 * Why this exists: an MP4 needs an AVCDecoderConfigurationRecord (the avcC
 * box) describing the stream's SPS and PPS. Chrome desktop hands that to us in
 * `EncodedVideoChunkMetadata.decoderConfig`, but some Android WebViews emit
 * chunks with no metadata at all, and then mp4-muxer has no decoder config and
 * crashes on `decoderConfig.colorSpace` at finalize time.
 *
 * The way out that does not depend on the platform: ask the encoder for Annex B
 * output (`avc: { format: 'annexb' }`), where every key frame carries its own
 * SPS and PPS in-band. Parse them, build the record here, and convert the
 * chunks to the length-prefixed form mp4-muxer writes into `mdat`.
 *
 * Everything in this file is pure byte work, unit-tested against a real
 * ffmpeg-produced stream.
 */

export interface NalUnit {
  /** The 5-bit NAL unit type (7 = SPS, 8 = PPS, 5 = IDR slice). */
  type: number;
  /** The NAL unit payload, without the start code. */
  data: Uint8Array;
}

/** NAL unit types this module cares about. */
export const NAL_SPS = 7;
export const NAL_PPS = 8;

/**
 * Split an Annex B byte stream into NAL units.
 *
 * Annex B separates NAL units with a start code, either `00 00 01` or
 * `00 00 00 01`. The 4-byte form is what encoders emit in front of parameter
 * sets, the 3-byte form in front of slices, so both have to be handled.
 */
export function splitAnnexB(bytes: Uint8Array): NalUnit[] {
  const starts: number[] = [];
  for (let i = 0; i + 3 <= bytes.length; i += 1) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0) continue;
    if (bytes[i + 2] === 1) {
      starts.push(i);
      i += 2;
    } else if (bytes[i + 2] === 0 && i + 4 <= bytes.length && bytes[i + 3] === 1) {
      starts.push(i);
      i += 3;
    }
  }
  const units: NalUnit[] = [];
  for (let s = 0; s < starts.length; s += 1) {
    const start = starts[s] as number;
    const headerLength = bytes[start + 2] === 1 ? 3 : 4;
    const from = start + headerLength;
    const to = s + 1 < starts.length ? (starts[s + 1] as number) : bytes.length;
    if (to <= from) continue;
    const data = bytes.subarray(from, to);
    units.push({ type: data[0]! & 0x1f, data });
  }
  return units;
}

/**
 * Drop SPS and PPS units from a sample.
 *
 * In the length-prefixed MP4 form the parameter sets live in the avcC record,
 * so an encoder's in-band copies are redundant. Strict hardware decoders are
 * the ones that complain about parameter sets turning up mid-stream, so the
 * caller keeps them on key frames (where they can legitimately change and where
 * decoders expect them) and drops them from everything else.
 */
export function withoutParameterSets(units: readonly NalUnit[]): NalUnit[] {
  return units.filter((unit) => unit.type !== NAL_SPS && unit.type !== NAL_PPS);
}

/**
 * Convert one Annex B access unit to the length-prefixed form an MP4 sample
 * needs: every start code becomes a 4-byte big-endian length.
 *
 * `dropParameterSets` removes in-band SPS/PPS from the sample, for samples
 * whose parameter sets are already in the avcC record.
 */
export function annexBToLengthPrefixed(
  bytes: Uint8Array,
  options: { dropParameterSets?: boolean } = {},
): Uint8Array {
  const split = splitAnnexB(bytes);
  const units = options.dropParameterSets ? withoutParameterSets(split) : split;
  const total = units.reduce((sum, unit) => sum + 4 + unit.data.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const unit of units) {
    const length = unit.data.length;
    out[offset] = (length >>> 24) & 0xff;
    out[offset + 1] = (length >>> 16) & 0xff;
    out[offset + 2] = (length >>> 8) & 0xff;
    out[offset + 3] = length & 0xff;
    out.set(unit.data, offset + 4);
    offset += 4 + length;
  }
  return out;
}

/** The first SPS and PPS in a NAL unit list, or null when either is absent. */
export function findParameterSets(
  units: readonly NalUnit[],
): { sps: Uint8Array; pps: Uint8Array } | null {
  const sps = units.find((u) => u.type === NAL_SPS);
  const pps = units.find((u) => u.type === NAL_PPS);
  if (!sps || !pps) return null;
  return { sps: sps.data, pps: pps.data };
}

/**
 * Build an AVCDecoderConfigurationRecord (ISO/IEC 14496-15 §5.2.4.1).
 *
 * `lengthSizeMinusOne` is fixed at 3 because `annexBToLengthPrefixed` writes
 * 4-byte lengths. For High profiles the record carries the extra chroma and
 * bit-depth fields, which the spec requires for profile ids 100, 110, 122 and
 * 144; the values are the ones this app encodes with (4:2:0, 8-bit).
 */
export function buildAvcDecoderConfigRecord(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  if (sps.length < 4) throw new Error('SPS is too short to describe a stream');
  const highProfile = [100, 110, 122, 144].includes(sps[1] as number);
  const size = 6 + 2 + sps.length + 1 + 2 + pps.length + (highProfile ? 4 : 0);
  const out = new Uint8Array(size);
  let offset = 0;
  out[offset++] = 1; // configurationVersion
  out[offset++] = sps[1] as number; // AVCProfileIndication
  out[offset++] = sps[2] as number; // profile_compatibility
  out[offset++] = sps[3] as number; // AVCLevelIndication
  out[offset++] = 0xff; // reserved(6) + lengthSizeMinusOne = 3
  out[offset++] = 0xe1; // reserved(3) + numOfSequenceParameterSets = 1
  out[offset++] = (sps.length >>> 8) & 0xff;
  out[offset++] = sps.length & 0xff;
  out.set(sps, offset);
  offset += sps.length;
  out[offset++] = 1; // numOfPictureParameterSets
  out[offset++] = (pps.length >>> 8) & 0xff;
  out[offset++] = pps.length & 0xff;
  out.set(pps, offset);
  offset += pps.length;
  if (highProfile) {
    out[offset++] = 0xfd; // reserved(6) + chroma_format_idc = 1 (4:2:0)
    out[offset++] = 0xf8; // reserved(5) + bit_depth_luma_minus8 = 0
    out[offset++] = 0xf8; // reserved(5) + bit_depth_chroma_minus8 = 0
    out[offset++] = 0; // numOfSequenceParameterSetExt
  }
  return out;
}

/**
 * The colour space this app tags its MP4s with.
 *
 * CHOSEN DEFAULT, not the encoder's answer: the WebView that omits the decoder
 * config omits its colour space too. bt709 / full-range-off is what the canvas
 * content is authored in and what the desktop path tags.
 */
export const DEFAULT_COLOR_SPACE = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
} as const;
