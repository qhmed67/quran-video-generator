import * as Mp4Muxer from 'mp4-muxer';
import * as WebmMuxer from 'webm-muxer';
import {
  annexBToLengthPrefixed,
  buildAvcDecoderConfigRecord,
  DEFAULT_COLOR_SPACE,
  findParameterSets,
  splitAnnexB,
} from './avcConfig';
import { renderFrame } from '../render/renderFrame';
import type { FrameRenderOptions } from '../render/renderFrame';

export interface ExportProgress {
  phase: 'render' | 'audio' | 'finalize';
  ratio: number;
}

export interface EncodeVideoOptions {
  width: number;
  height: number;
  durationSeconds: number;
  fps?: number;
  audioUrl: string;
  clipStartOffsetSeconds: number;
  render: Omit<FrameRenderOptions, 'tSeconds'>;
  onProgress?: (p: ExportProgress) => void;
}

export interface EncodeResult {
  blob: Blob;
  hasAudio: boolean;
  /** Container actually muxed: MP4 (AAC/no audio) or WebM (Opus). */
  container: 'mp4' | 'webm';
  /**
   * True only when the frames actually carried a word highlight: the switch
   * was on AND the timeline had word timing to follow. A file exported with
   * the switch on but no word data is ayah-level, and the caller must say so.
   */
  wordHighlighted: boolean;
}

/**
 * Cheap, side-effect-free container probe: the button label must name the
 * container the export will actually write, so it runs the same decision the
 * export runs and nothing else. The label used to be decided by the audio
 * codec alone, which was wrong in two directions: with no `AudioEncoder` at
 * all there is no audio track and the export writes video-only MP4 (measured
 * on a Chromium with the API deleted, and what an Android WebView without
 * AAC does), yet the button said "Export WebM" while producing MP4; and with
 * Opus available but no WebM video codec the export drops the audio and
 * writes MP4. Both cases now come from `muxPlanFor`, the same function the
 * encoder path uses, so the label cannot drift from the file.
 *
 * Call once on mount; do not re-probe per export. Throws are treated as
 * unsupported, same as the encoder path. This checks support only, not that
 * an encoder really emits: a platform that accepts a WebM video config and
 * emits nothing is caught by the real two-frame probe inside the export, and
 * until it is, the label can name WebM for a file that ends up MP4. That is
 * the one case this cheap probe cannot see, and it is a mislabel, not a
 * broken export.
 */
export async function probeExportContainer(): Promise<'mp4' | 'webm'> {
  const audioCodec = await probeAudioCodecKind();
  if (audioCodec !== 'opus') return muxPlanFor(audioCodec, false).container;
  return muxPlanFor(audioCodec, await probeWebmVideoKind()).container;
}

/** The audio codec `pickAudioCodec` would choose, without building an encoder. */
async function probeAudioCodecKind(): Promise<MuxerAudioCodec | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const candidates: { codec: MuxerAudioCodec; config: AudioEncoderConfig }[] = [
    {
      codec: 'aac',
      config: {
        codec: 'mp4a.40.2',
        sampleRate: 44_100,
        numberOfChannels: AUDIO_CHANNELS,
        bitrate: AUDIO_BITRATE,
      },
    },
    {
      codec: 'opus',
      config: {
        codec: 'opus',
        sampleRate: 48_000,
        numberOfChannels: AUDIO_CHANNELS,
        bitrate: AUDIO_BITRATE,
      },
    },
  ];
  for (const candidate of candidates) {
    try {
      const r = await AudioEncoder.isConfigSupported(candidate.config);
      if (r.supported) return candidate.codec;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/** Whether any WebM video codec the muxer can carry is supported. */
async function probeWebmVideoKind(): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  for (const codec of ['vp09.00.10.08', 'av01.0.05M.08']) {
    try {
      const r = await VideoEncoder.isConfigSupported({
        codec,
        width: 1080,
        height: 1920,
        bitrate: VIDEO_BITRATE,
        framerate: 30,
      });
      if (r.supported) return true;
    } catch {
      // try the next candidate
    }
  }
  return false;
}

const VIDEO_BITRATE = 8_000_000;
const AUDIO_BITRATE = 128_000;
const AUDIO_CHANNELS = 2;
const AUDIO_CHUNK_FRAMES = 1024;

type MuxerVideoCodec = 'avc' | 'vp9' | 'av1';
type MuxerAudioCodec = 'aac' | 'opus';

/**
 * Container/audio pairing (P0.2). Opus is never muxed into MP4: the pair
 * is rejected or silently dropped by QuickTime/iOS and several hardware
 * players even though ffmpeg tolerates it. AAC-in-MP4 is the universal
 * pair for TikTok/Reels/QuickTime, so AAC always wins when the browser
 * can encode it. Where it cannot (measured: Chromium on Linux), Opus
 * goes into WebM with VP9/AV1 video instead of into MP4. With no WebM
 * video codec either, audio is dropped (existing hasAudio warning)
 * rather than emitting an invalid pair.
 */
export function muxPlanFor(
  audioCodec: MuxerAudioCodec | null,
  webmVideoAvailable: boolean,
): { container: 'mp4' | 'webm'; audioCodec: MuxerAudioCodec | null } {
  if (audioCodec === 'opus' && webmVideoAvailable) {
    return { container: 'webm', audioCodec: 'opus' };
  }
  if (audioCodec === 'opus') {
    return { container: 'mp4', audioCodec: null };
  }
  return { container: 'mp4', audioCodec };
}

/**
 * What this browser or WebView is missing for export, in plain language.
 *
 * Checked before anything renders. A missing API used to surface as a
 * TypeError from deep inside a muxer (`Cannot read properties of null
 * (reading 'colorSpace')` on an Android WebView, where the encoder accepted
 * the configuration but never reported a decoder config); naming the missing
 * piece up front turns that into a sentence the user can act on.
 */
export function exportCapabilityProblems(
  env: {
    VideoEncoder?: unknown;
    VideoFrame?: unknown;
    OffscreenCanvas?: unknown;
  } = globalThis as unknown as {
    VideoEncoder?: unknown;
    VideoFrame?: unknown;
    OffscreenCanvas?: unknown;
  },
): string[] {
  const problems: string[] = [];
  if (typeof env.VideoEncoder === 'undefined') {
    problems.push('this browser has no WebCodecs video encoder (VideoEncoder)');
  }
  if (typeof env.VideoFrame === 'undefined') {
    problems.push('this browser cannot wrap a canvas frame for encoding (VideoFrame)');
  }
  if (typeof env.OffscreenCanvas === 'undefined') {
    problems.push('this browser has no offscreen canvas to render frames into (OffscreenCanvas)');
  }
  return problems;
}

/** What a candidate encoder actually did during a two-frame probe. */
export interface VideoEncodeProbe {
  /** Chunks the encoder emitted. Zero means it accepted the config and did nothing. */
  chunks: number;
  /** Whether the first chunk carried the codec configuration a muxer needs. */
  decoderConfig: boolean;
}

/**
 * Encode two real frames with a candidate configuration and report what came
 * back. `VideoEncoder.isConfigSupported()` is not enough on Android WebViews:
 * it can accept a configuration whose encoder then emits nothing, and the
 * muxer only discovers that at finalize time.
 */
export async function probeVideoEncode(
  choice: VideoCodecChoice,
  width: number,
  height: number,
  fps: number,
): Promise<VideoEncodeProbe> {
  const result: VideoEncodeProbe = { chunks: 0, decoderConfig: false };
  let encoder: VideoEncoder | null = null;
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return result;
    encoder = new VideoEncoder({
      output: (_chunk, meta) => {
        result.chunks += 1;
        if (meta?.decoderConfig) result.decoderConfig = true;
      },
      error: () => {
        // Treated as "this candidate does not work here"; the caller moves on.
      },
    });
    encoder.configure(choice.config);
    for (let i = 0; i < 2; i += 1) {
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1_000_000) / fps) });
      try {
        encoder.encode(frame, { keyFrame: i === 0 });
      } finally {
        frame.close();
      }
    }
    await encoder.flush();
    return result;
  } catch {
    return result;
  } finally {
    if (encoder && encoder.state !== 'closed') encoder.close();
  }
}

/**
 * Refuse to finalize a file that cannot be written, with a sentence that says
 * why. The MP4 muxer needs a decoder configuration from the encoder; a WebView
 * that never sends one leaves the muxer reading a null config and throwing a
 * TypeError the user cannot act on.
 */
export function assertVideoTrackUsable(state: {
  chunks: number;
  decoderConfig: boolean;
  container: 'mp4' | 'webm';
}): void {
  if (state.chunks === 0) {
    throw new Error(
      'The video encoder on this device accepted the settings but produced no frames, so no file could be written. ' +
        'Export from a desktop browser instead, or update Android System WebView and try again.',
    );
  }
  if (state.container === 'mp4' && !state.decoderConfig) {
    throw new Error(
      "This device's video encoder did not report the codec configuration an MP4 file needs, so the export cannot finish here. " +
        'Export from a desktop browser instead, or update Android System WebView and try again.',
    );
  }
}

/**
 * Fill in the frame duration WebCodecs did not give us.
 *
 * A frame created without a duration leaves the encoder's chunk without one
 * too. Measured here (Chrome 159, headless): `chunk.duration` is `null` for
 * every chunk of such a frame, for avc1.42001f plain, prefer-software and
 * Annex-B, and for avc1.640033; passing a duration on the frame puts that
 * number on the chunk instead. Other builds and the Android WebView have been
 * seen to report 0 rather than null.
 *
 * mp4-muxer checks `Number.isFinite(duration)` before it records a sample, so
 * `null` throws `addVideoChunkRaw's fourth argument (duration) must be a
 * non-negative real number` inside the encoder's output callback, where
 * WebCodecs does not route it to the encoder's error callback. The track then
 * stays empty with no decoder config, and finalize() throws the
 * unrelated-looking `Cannot read properties of null (reading 'colorSpace')`.
 * A 0 passes that check but writes a zero-length sample. Either way the frame
 * duration we already know is the right answer.
 */
export function ensureChunkDuration(
  chunk: EncodedVideoChunk,
  fallbackUs: number,
): EncodedVideoChunk {
  if (chunk.duration !== null && Number.isFinite(chunk.duration) && chunk.duration > 0)
    return chunk;
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  return new EncodedVideoChunk({
    type: chunk.type,
    timestamp: chunk.timestamp,
    duration: fallbackUs,
    data,
  });
}

interface VideoCodecChoice {
  config: VideoEncoderConfig;
  muxerCodec: MuxerVideoCodec;
  annexB?: boolean;
}

interface AudioCodecChoice {
  config: AudioEncoderConfig;
  muxerCodec: MuxerAudioCodec;
  sampleRate: number;
}

async function pickVideoCodec(
  width: number,
  height: number,
  fps: number,
  webmOnly = false,
): Promise<VideoCodecChoice | null> {
  const base = { width, height, bitrate: VIDEO_BITRATE, framerate: fps };
  const annexB = { format: 'annexb' as const };
  const candidates: VideoCodecChoice[] = [
    {
      config: {
        codec: 'avc1.640033',
        ...base,
        hardwareAcceleration: 'prefer-hardware',
        avc: annexB,
      },
      muxerCodec: 'avc',
      annexB: true,
    },
    {
      config: { codec: 'avc1.640033', ...base, avc: annexB },
      muxerCodec: 'avc',
      annexB: true,
    },
    { config: { codec: 'avc1.640033', ...base }, muxerCodec: 'avc' },
    {
      config: { codec: 'avc1.640033', ...base, hardwareAcceleration: 'prefer-software' },
      muxerCodec: 'avc',
    },
    { config: { codec: 'vp09.00.10.08', ...base }, muxerCodec: 'vp9' },
    { config: { codec: 'av01.0.05M.08', ...base }, muxerCodec: 'av1' },
  ];
  for (const candidate of candidates) {
    if (webmOnly && candidate.muxerCodec === 'avc') continue;
    try {
      const r = await VideoEncoder.isConfigSupported(candidate.config);
      if (!r.supported) continue;
      // A supported configuration is not a working encoder: some Android
      // WebViews accept the config and emit nothing. Encode two real frames
      // and keep the candidate only if a chunk comes back.
      const probe = await probeVideoEncode(candidate, width, height, fps);
      if (probe.chunks > 0) return candidate;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

async function pickAudioCodec(): Promise<AudioCodecChoice | null> {
  const candidates: AudioCodecChoice[] = [
    {
      config: {
        codec: 'mp4a.40.2',
        sampleRate: 44_100,
        numberOfChannels: AUDIO_CHANNELS,
        bitrate: AUDIO_BITRATE,
      },
      muxerCodec: 'aac',
      sampleRate: 44_100,
    },
    {
      config: {
        codec: 'opus',
        sampleRate: 48_000,
        numberOfChannels: AUDIO_CHANNELS,
        bitrate: AUDIO_BITRATE,
      },
      muxerCodec: 'opus',
      sampleRate: 48_000,
    },
  ];
  for (const candidate of candidates) {
    try {
      const r = await AudioEncoder.isConfigSupported(candidate.config);
      if (r.supported) return candidate;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAudioMagic(buf: Uint8Array): boolean {
  if (buf.byteLength < 4) return false;
  // ID3 (MP3), MPEG frame sync (MP3/AAC ADTS), RIFF (WAV), fLaC, OggS (opus/vorbis)
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return true;
  if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) return true;
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return true;
  return false;
}

function magicPreview(buf: Uint8Array): string {
  return Array.from(buf.slice(0, 16))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
}

interface MpegFrameInfo {
  bitrateKbps: number;
  sampleRate: number;
  frameLengthBytes: number;
}

function parseMpegFrame(bytes: Uint8Array, offset: number): MpegFrameInfo | null {
  if (offset + 4 > bytes.byteLength) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;
  const versionBits = (b1 >> 3) & 0x03; // 0=v2.5, 2=v2, 3=v1 (1 reserved)
  const layerBits = (b1 >> 1) & 0x03; // 1=L3, 2=L2, 3=L1 (0 reserved)
  if (versionBits === 1 || layerBits === 0) return null;
  const b2 = bytes[offset + 2];
  const bitrateIndex = (b2 >> 4) & 0x0f;
  const sampleRateIndex = (b2 >> 2) & 0x03;
  if (bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return null;
  const v1 = versionBits === 3;
  const v2 = versionBits === 2;
  const l1 = layerBits === 3;
  const kbpsTable = v1
    ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
    : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const bitrateKbps = kbpsTable[bitrateIndex];
  if (bitrateKbps === 0) return null;
  const sampleRate = v1
    ? [44_100, 48_000, 32_000][sampleRateIndex]
    : v2
      ? [22_050, 24_000, 16_000][sampleRateIndex]
      : [11_025, 12_000, 8_000][sampleRateIndex];
  const padding = (b2 >> 1) & 0x01;
  const frameLengthBytes = l1
    ? Math.floor(((12 * bitrateKbps * 1000) / sampleRate + padding) * 4)
    : Math.floor((144 * bitrateKbps * 1000) / sampleRate + padding);
  if (frameLengthBytes < 24) return null;
  return { bitrateKbps, sampleRate, frameLengthBytes };
}

function findFrameSync(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 4 <= bytes.byteLength; i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
      const info = parseMpegFrame(bytes, i);
      if (info) return i;
    }
  }
  return -1;
}

/**
 * Trims a range-sliced MPEG byte stream down to complete frames. Quran
 * recitation files embed ID3 tags at every verse boundary inside the audio
 * stream, so the walk re-syncs past tags and any short gaps between frames.
 */
function trimToCompleteFrames(bytes: Uint8Array, start: number): Uint8Array {
  let cursor = start;
  let lastEnd = start;
  while (cursor + 4 <= bytes.byteLength) {
    if (bytes[cursor] === 0x49 && bytes[cursor + 1] === 0x44 && bytes[cursor + 2] === 0x33) {
      cursor = skipId3(bytes.subarray(cursor)) + cursor;
      continue;
    }
    const info = parseMpegFrame(bytes, cursor);
    if (!info) {
      const next = findFrameSync(bytes, cursor + 1);
      if (next === -1) break;
      cursor = next;
      continue;
    }
    lastEnd = cursor + info.frameLengthBytes;
    cursor = lastEnd;
  }
  return bytes.slice(start, Math.max(lastEnd, start + 24));
}

/**
 * Fetches the clip's audio bytes. Vite's dev middleware can briefly serve HTML
 * error pages (e.g. during one-time dependency re-optimization right after the
 * dev server starts); the response is validated and fetched once more in that
 * case so a transient non-audio body cannot silently break the export.
 */
async function fetchAudioBytes(url: string): Promise<Uint8Array> {
  const attempt = async (): Promise<{ res: Response; buf: Uint8Array }> => {
    const res = await fetch(url);
    const buf = new Uint8Array(await res.arrayBuffer());
    return { res, buf };
  };

  let { res, buf } = await attempt();
  if (!res.ok) {
    throw new Error(`audio fetch failed: HTTP ${res.status} ${res.statusText ?? ''}`);
  }
  if (!isAudioMagic(buf)) {
    console.warn(
      `audio fetch returned a non-audio body (HTTP ${res.status}, content-type: ${res.headers.get('content-type') ?? 'n/a'}, ${buf.byteLength} bytes, magic: ${magicPreview(buf)}); retrying once`,
    );
    await sleep(1000);
    ({ res, buf } = await attempt());
    if (!res.ok) {
      throw new Error(`audio fetch failed: HTTP ${res.status} ${res.statusText ?? ''}`);
    }
    if (!isAudioMagic(buf)) {
      throw new Error(
        `audio fetch returned a non-audio body (HTTP ${res.status}, content-type: ${res.headers.get('content-type') ?? 'n/a'}, ${buf.byteLength} bytes, magic: ${magicPreview(buf)})`,
      );
    }
  }
  return buf;
}

async function decodeWithContext(
  bytes: Uint8Array,
  ctx: AudioContext | OfflineAudioContext,
): Promise<AudioBuffer> {
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return ctx.decodeAudioData(ab);
}

/**
 * Decodes audio bytes through two strategies: a regular AudioContext and an
 * OfflineAudioContext (immune to autoplay-policy suspension).
 */
async function decodeAudioBytes(bytes: Uint8Array, url: string): Promise<AudioBuffer> {
  const strategies: (() => Promise<AudioBuffer>)[] = [
    async () => {
      const ctx = new AudioContext();
      try {
        return await decodeWithContext(bytes, ctx);
      } finally {
        void ctx.close();
      }
    },
    async () => {
      const ctx = new OfflineAudioContext(AUDIO_CHANNELS, 1, 44_100);
      return decodeWithContext(bytes, ctx);
    },
  ];

  let lastError: unknown = null;
  for (const strategy of strategies) {
    try {
      return await strategy();
    } catch (err) {
      lastError = err;
      console.warn(`audio decode strategy failed: ${(err as Error).message}`);
    }
  }
  throw new Error(
    `audio decode failed for ${url} (${bytes.byteLength} bytes): ${(lastError as Error).message}`,
  );
}

interface LoadedAudio {
  buffer: AudioBuffer;
  /** Seconds into `buffer` where the clip's start offset lands. */
  offsetSeconds: number;
}

const FULL_DECODE_MAX_BYTES = 30 * 1024 * 1024;
const RANGE_MARGIN_SECONDS = 5;

async function fetchRange(
  url: string,
  start: number,
  end: number,
): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, bytes };
}

function parseContentRangeTotal(headers: Headers): number | null {
  const cr = headers.get('content-range');
  if (!cr) return null;
  const match = /\/\s*(\d+)\s*$/.exec(cr);
  return match ? Number(match[1]) : null;
}

/** Returns the byte offset just past a leading ID3v2 tag (0 when absent). */
function skipId3(bytes: Uint8Array): number {
  if (bytes.byteLength < 10) return 0;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  const size =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  const hasFooter = (bytes[5] & 0x10) !== 0;
  return 10 + size + (hasFooter ? 10 : 0);
}

/**
 * Large surah audio files (often 100+ MB) exceed Chrome's decodeAudioData
 * limits, so only the clip's byte range is fetched (the dev proxy forwards
 * Range requests) and decoded. Returns the decoded buffer plus the time
 * offset of the clip start inside it.
 */
async function loadAudioSliceByRange(
  url: string,
  clipStartSeconds: number,
  clipDurationSeconds: number,
): Promise<LoadedAudio> {
  const head = await fetchRange(url, 0, 65_535);
  if (head.status !== 206 || head.bytes.byteLength < 1024) {
    throw new Error(
      `range requests not supported (HTTP ${head.status}, ${head.bytes.byteLength} bytes)`,
    );
  }
  const headAudioStart = skipId3(head.bytes);
  const sync = findFrameSync(head.bytes, headAudioStart);
  if (sync === -1) {
    throw new Error('unsupported audio container (no MPEG frame sync in range probe)');
  }
  const frameInfo = parseMpegFrame(head.bytes, sync);
  if (!frameInfo) throw new Error('unsupported audio container (unparseable MPEG frame)');
  const bytesPerSecond = (frameInfo.bitrateKbps * 1000) / 8;
  const totalSize = parseContentRangeTotal(head.headers) ?? head.bytes.byteLength;

  let startByte = Math.max(
    0,
    Math.floor((clipStartSeconds - RANGE_MARGIN_SECONDS) * bytesPerSecond),
  );
  let endByte = Math.min(
    Math.max(totalSize - 1, startByte),
    Math.ceil((clipStartSeconds + clipDurationSeconds + RANGE_MARGIN_SECONDS) * bytesPerSecond),
  );

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const slice = await fetchRange(url, startByte, endByte);
      if (slice.status !== 206) throw new Error(`range fetch failed (HTTP ${slice.status})`);
      if (slice.bytes.byteLength < 1024) {
        throw new Error(
          `range slice too small: expected ~${endByte - startByte + 1} bytes, got ${slice.bytes.byteLength} (content-range: ${slice.headers.get('content-range') ?? 'n/a'})`,
        );
      }
      const sliceAudioStart = skipId3(slice.bytes);
      const sliceSync = findFrameSync(slice.bytes, sliceAudioStart);
      if (sliceSync === -1) throw new Error('no MPEG frame sync in range slice');
      const trimmed = trimToCompleteFrames(slice.bytes, sliceSync);
      const buffer = await decodeAudioBytes(trimmed, url);
      const rawLocalOffset =
        clipStartSeconds - (startByte + sliceSync - sliceAudioStart) / bytesPerSecond;
      const bufferLocalOffset = Math.max(0, rawLocalOffset);
      const leadShortfall = rawLocalOffset < 0 ? -rawLocalOffset + 1 : 0;
      const tailShortfall =
        bufferLocalOffset + clipDurationSeconds > buffer.duration
          ? bufferLocalOffset + clipDurationSeconds - buffer.duration + 1
          : 0;
      console.warn(
        `[slice] total=${totalSize} start=${startByte} end=${endByte} got=${slice.bytes.byteLength} id3Skip=${sliceAudioStart} sync=${sliceSync} trimmed=${trimmed.byteLength} buffer=${buffer.duration.toFixed(1)}s clip@${bufferLocalOffset.toFixed(2)}s lead=${leadShortfall.toFixed(2)}s tail=${tailShortfall.toFixed(2)}s`,
      );
      if (leadShortfall <= 0 && tailShortfall <= 0) {
        return { buffer, offsetSeconds: bufferLocalOffset };
      }
      if (leadShortfall > 0) {
        startByte = Math.max(0, startByte - Math.ceil(leadShortfall * bytesPerSecond));
      }
      if (tailShortfall > 0) {
        endByte = Math.min(totalSize - 1, endByte + Math.ceil(tailShortfall * bytesPerSecond));
      }
      lastError = new Error(
        `slice did not cover clip (clip at ${bufferLocalOffset.toFixed(2)}s of ${buffer.duration.toFixed(2)}s); extending range`,
      );
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('failed to load audio slice');
}

/** A slice bigger than this decodes to more PCM than the tab can hold. */
const MAX_SLICE_BYTES = 40 * 1024 * 1024;

export interface AudioFeasibility {
  rangeSupported: boolean;
  totalBytes: number;
  sliceBytes: number;
}

/**
 * Decides, before a single frame is rendered, whether this clip's audio can
 * be loaded inside the tab's memory. The range-slice path is what keeps a
 * 35-minute surah exportable; when the server ignores Range and the file is
 * larger than a whole decode, the export used to fail minutes in, after the
 * frames were already rendered. Refusing up front costs the user a second,
 * failing late costs them the whole render.
 */
export async function preflightAudio(
  url: string,
  clipStartSeconds: number,
  clipDurationSeconds: number,
): Promise<AudioFeasibility> {
  const probe = await fetchRange(url, 0, 65_535);
  // A 206 carries the real size in content-range; a server that ignored Range
  // answers 200 with content-length, and the body is the whole file.
  const contentLength = Number(probe.headers.get('content-length') ?? '');
  const totalBytes =
    parseContentRangeTotal(probe.headers) ??
    (Number.isFinite(contentLength) && contentLength > 0 ? contentLength : probe.bytes.byteLength);
  const rangeSupported = probe.status === 206 && probe.bytes.byteLength >= 1024;
  if (!rangeSupported) {
    if (totalBytes > FULL_DECODE_MAX_BYTES) {
      throw new Error(
        `This recitation's audio for the selected surah is ${formatMb(totalBytes)} and this server cannot serve a byte range, so the whole file would have to be decoded at once. Export a shorter range, or choose a reciter whose file is under ${formatMb(FULL_DECODE_MAX_BYTES)}.`,
      );
    }
    return { rangeSupported, totalBytes, sliceBytes: totalBytes };
  }
  const audioStart = skipId3(probe.bytes);
  const sync = findFrameSync(probe.bytes, audioStart);
  const frameInfo = sync === -1 ? null : parseMpegFrame(probe.bytes, sync);
  if (!frameInfo) return { rangeSupported, totalBytes, sliceBytes: totalBytes };
  const bytesPerSecond = (frameInfo.bitrateKbps * 1000) / 8;
  const sliceBytes = Math.ceil((clipDurationSeconds + RANGE_MARGIN_SECONDS * 2) * bytesPerSecond);
  if (sliceBytes > MAX_SLICE_BYTES) {
    throw new Error(
      `This range starts ${(clipStartSeconds / 60).toFixed(1)} minutes into the recitation and needs ${formatMb(sliceBytes)} of audio decoded at once, which is more than a tab can hold. Export a shorter range (under about ${Math.floor(MAX_SLICE_BYTES / bytesPerSecond)} seconds of recitation).`,
    );
  }
  return { rangeSupported, totalBytes, sliceBytes };
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Loads and decodes just the portion of audio needed for the clip. Small
 * files are fetched whole; large files are fetched by byte range so Chrome's
 * decodeAudioData limits are never hit.
 */
async function loadAudioBuffer(
  url: string,
  clipStartSeconds: number,
  clipDurationSeconds: number,
): Promise<LoadedAudio> {
  const probe = await fetchRange(url, 0, 65_535);
  const totalSize = parseContentRangeTotal(probe.headers);

  const attempts: (() => Promise<LoadedAudio>)[] = [];
  if (totalSize === null || totalSize <= FULL_DECODE_MAX_BYTES) {
    attempts.push(async () => ({
      buffer: await decodeAudioBytes(await fetchAudioBytes(url), url),
      offsetSeconds: clipStartSeconds,
    }));
  }
  attempts.push(() => loadAudioSliceByRange(url, clipStartSeconds, clipDurationSeconds));

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      console.warn(`audio load attempt failed: ${(err as Error).message}`);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('audio load failed');
}

/**
 * Decodes the source audio, slices it to the selected clip range, resamples
 * it to the target sample rate as stereo and feeds the PCM through the
 * configured AudioEncoder into the shared muxer. Returns true when audio was
 * successfully encoded.
 */
async function encodeAudioTrack(
  encoder: AudioEncoder,
  opts: EncodeVideoOptions,
  targetRate: number,
  onProgress: (ratio: number) => void,
): Promise<boolean> {
  try {
    const { buffer: full, offsetSeconds } = await loadAudioBuffer(
      opts.audioUrl,
      opts.clipStartOffsetSeconds,
      opts.durationSeconds,
    );

    const srcRate = full.sampleRate;
    const startSample = Math.max(0, Math.round(offsetSeconds * srcRate));
    const requestedSamples = Math.round(opts.durationSeconds * srcRate);
    const endSample = Math.min(full.length, startSample + requestedSamples);
    const sliceLength = Math.max(0, endSample - startSample);
    if (sliceLength <= 0) return false;

    const targetLength = Math.max(1, Math.round((sliceLength / srcRate) * targetRate));

    const offline = new OfflineAudioContext(AUDIO_CHANNELS, targetLength, targetRate);
    const srcBuffer = offline.createBuffer(full.numberOfChannels, sliceLength, srcRate);
    for (let c = 0; c < full.numberOfChannels; c++) {
      const plane = full.getChannelData(c).subarray(startSample, endSample);
      srcBuffer.copyToChannel(new Float32Array(plane), c);
    }
    const srcNode = offline.createBufferSource();
    srcNode.buffer = srcBuffer;
    srcNode.connect(offline.destination);
    srcNode.start(0);
    const rendered = await offline.startRendering();

    const ch0 = rendered.getChannelData(0);
    const ch1 = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : ch0;
    const totalChunks = Math.ceil(rendered.length / AUDIO_CHUNK_FRAMES);
    let offset = 0;
    let chunkIndex = 0;

    while (offset < rendered.length) {
      const n = Math.min(AUDIO_CHUNK_FRAMES, rendered.length - offset);
      const data = new Float32Array(n * AUDIO_CHANNELS);
      for (let j = 0; j < n; j++) {
        data[j] = ch0[offset + j];
        data[n + j] = ch1[offset + j];
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: targetRate,
        numberOfFrames: n,
        numberOfChannels: AUDIO_CHANNELS,
        timestamp: Math.round((offset / targetRate) * 1_000_000),
        data,
      });
      encoder.encode(audioData);
      audioData.close();
      offset += n;
      chunkIndex += 1;
      if (chunkIndex % 20 === 0 || offset >= rendered.length) {
        onProgress(chunkIndex / totalChunks);
      }
    }

    await encoder.flush();
    return true;
  } catch (err) {
    console.error('audio encode failed:', err);
    return false;
  }
}

export async function encodeVideoToMp4(opts: EncodeVideoOptions): Promise<EncodeResult> {
  // Say what is missing before rendering anything, rather than failing as a
  // TypeError inside the muxer halfway through the export.
  const missing = exportCapabilityProblems();
  if (missing.length > 0) {
    throw new Error(`This browser cannot export video: ${missing.join('; ')}.`);
  }

  const fps = opts.fps ?? 30;
  const frameDurationUs = 1_000_000 / fps;
  const totalFrames = Math.max(1, Math.ceil(opts.durationSeconds * fps));

  const width = opts.width & ~1;
  const height = opts.height & ~1;
  if (width <= 0 || height <= 0)
    throw new Error(`invalid export dimensions ${opts.width}x${opts.height}`);

  // Refuse an over-heavy range before rendering anything.
  await preflightAudio(opts.audioUrl, opts.clipStartOffsetSeconds, opts.durationSeconds);

  const pickedAudio = await pickAudioCodec();
  let videoChoice: VideoCodecChoice | null = null;
  if (pickedAudio?.muxerCodec === 'opus') {
    videoChoice = await pickVideoCodec(width, height, fps, true);
  }
  const plan = muxPlanFor(pickedAudio?.muxerCodec ?? null, videoChoice !== null);
  const audioChoice = plan.audioCodec === null ? null : (pickedAudio as AudioCodecChoice);
  if (plan.container === 'mp4') videoChoice = null;
  if (!videoChoice) videoChoice = await pickVideoCodec(width, height, fps);
  if (!videoChoice) {
    throw new Error('no supported video codec in this browser (tried avc1.640033, vp9, av1)');
  }
  const container = plan.container;

  let muxer:
    | Mp4Muxer.Muxer<Mp4Muxer.ArrayBufferTarget>
    | WebmMuxer.Muxer<WebmMuxer.ArrayBufferTarget>
    | null = null;
  let videoError: Error | null = null;
  let audioError: Error | null = null;
  let audioChunksAdded = 0;

  let videoChunks = 0;
  let sawDecoderConfig = false;
  let synthesizedConfig: VideoDecoderConfig | null = null;
  const annexBPath = container === 'mp4' && videoChoice.muxerCodec === 'avc' && videoChoice.annexB;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      videoChunks += 1;
      if (meta?.decoderConfig) sawDecoderConfig = true;
      let outChunk: EncodedVideoChunk = chunk;
      let outMeta = meta;
      if (annexBPath) {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        if (!synthesizedConfig) {
          const sets = findParameterSets(splitAnnexB(bytes));
          if (sets) {
            synthesizedConfig = {
              codec: videoChoice.config.codec,
              codedWidth: width,
              codedHeight: height,
              description: buildAvcDecoderConfigRecord(sets.sps, sets.pps),
              colorSpace: DEFAULT_COLOR_SPACE,
            };
            sawDecoderConfig = true;
          }
        }
        outChunk = new EncodedVideoChunk({
          type: chunk.type,
          timestamp: chunk.timestamp,
          duration: Math.round(frameDurationUs),
          data: annexBToLengthPrefixed(bytes, { dropParameterSets: chunk.type !== 'key' }),
        });
        outMeta = synthesizedConfig ? { decoderConfig: synthesizedConfig } : meta;
      }
      muxer?.addVideoChunk(ensureChunkDuration(outChunk, frameDurationUs), outMeta);
    },
    error: (e) => {
      videoError = new Error(`VideoEncoder failed: ${e.message}`);
    },
  });
  videoEncoder.configure(videoChoice.config);

  let audioEncoder: AudioEncoder | null = null;
  if (audioChoice) {
    try {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          audioChunksAdded += 1;
          let outAudio = chunk;
          if (chunk.duration === null) {
            const data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            outAudio = new EncodedAudioChunk({
              type: chunk.type,
              timestamp: chunk.timestamp,
              duration: Math.round(
                (1_000_000 * (container === 'mp4' ? 1024 : 960)) / audioChoice.config.sampleRate,
              ),
              data,
            });
          }
          muxer?.addAudioChunk(outAudio, meta);
        },
        error: (e) => {
          audioError = new Error(`AudioEncoder failed: ${e.message}`);
        },
      });
      audioEncoder.configure(audioChoice.config);
    } catch (err) {
      console.error('audio encoder configuration failed:', err);
      audioEncoder = null;
    }
  }

  if (container === 'webm') {
    muxer = new WebmMuxer.Muxer({
      target: new WebmMuxer.ArrayBufferTarget(),
      video: {
        codec: videoChoice.muxerCodec === 'vp9' ? 'V_VP9' : 'V_AV1',
        width,
        height,
      },
      audio:
        audioEncoder && audioChoice
          ? {
              codec: 'A_OPUS',
              numberOfChannels: AUDIO_CHANNELS,
              sampleRate: audioChoice.sampleRate,
            }
          : undefined,
      firstTimestampBehavior: 'offset',
    });
  } else {
    muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: videoChoice.muxerCodec, width, height },
      audio:
        audioEncoder && audioChoice
          ? {
              // plan guarantees this is 'aac' here — never opus-in-mp4.
              codec: 'aac',
              numberOfChannels: AUDIO_CHANNELS,
              sampleRate: audioChoice.sampleRate,
            }
          : undefined,
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
  }

  const canvas = new OffscreenCanvas(width, height);
  if (!canvas.getContext('2d')) throw new Error('unable to create 2d context for export');

  let hasAudio = false;

  try {
    const audioPromise =
      audioEncoder && audioChoice
        ? encodeAudioTrack(audioEncoder, opts, audioChoice.sampleRate, (ratio) =>
            opts.onProgress?.({ phase: 'audio', ratio }),
          )
        : Promise.resolve(false);

    const progressStep = Math.max(1, Math.floor(totalFrames / 100));
    for (let i = 0; i < totalFrames; i++) {
      if (videoError) throw videoError;
      while (videoEncoder.encodeQueueSize > 5) {
        if (videoError) throw videoError;
        await sleep(5);
      }

      const tSeconds = i / fps;
      renderFrame(canvas, { ...opts.render, tSeconds });

      const videoFrame = new VideoFrame(canvas, { timestamp: i * frameDurationUs });
      try {
        videoEncoder.encode(videoFrame, { keyFrame: i % (fps * 2) === 0 });
      } finally {
        videoFrame.close();
      }

      if (i % progressStep === 0 || i === totalFrames - 1) {
        opts.onProgress?.({ phase: 'render', ratio: (i + 1) / totalFrames });
      }
    }

    try {
      await videoEncoder.flush();
    } catch (err) {
      throw videoError ?? (err as Error);
    }
    if (videoError) throw videoError;

    opts.onProgress?.({ phase: 'finalize', ratio: 0 });
    hasAudio = (await audioPromise) && !audioError && audioChunksAdded > 0;
    // Never hand the muxer a video track it cannot describe: on an Android
    // WebView this is where `Cannot read properties of null (reading
    // 'colorSpace')` used to come from.
    assertVideoTrackUsable({ chunks: videoChunks, decoderConfig: sawDecoderConfig, container });
    muxer.finalize();
    opts.onProgress?.({ phase: 'finalize', ratio: 1 });

    const blob = new Blob([muxer.target.buffer], {
      type: container === 'webm' ? 'video/webm' : 'video/mp4',
    });
    const wordHighlighted =
      Boolean(opts.render.wordHighlightEnabled) &&
      opts.render.timeline.verses.some((v) => Boolean(v.words && v.words.length));
    return { blob, hasAudio, container, wordHighlighted };
  } finally {
    if (videoEncoder.state !== 'closed') videoEncoder.close();
    if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
  }
}
