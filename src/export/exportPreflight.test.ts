import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Mp4Muxer from 'mp4-muxer';
import {
  assertVideoTrackUsable,
  ensureChunkDuration,
  exportCapabilityProblems,
  probeVideoEncode,
} from './webcodecs';

/**
 * The export path must never hand a muxer a video track it cannot describe.
 *
 * On an Android WebView the platform's VideoEncoder emits chunks without
 * `metadata.decoderConfig`; mp4-muxer keeps `track.info.decoderConfig` null
 * and then throws `Cannot read properties of null (reading 'colorSpace')`
 * from inside `finalize()`, at the very end of an export, with no hint about
 * what went wrong. These tests pin the shape the phone produces, the crash it
 * causes, and the guard that now turns it into a sentence.
 */

/**
 * The smallest object mp4-muxer's addVideoChunk reads off a chunk. It has to
 * be an instance of the global `EncodedVideoChunk`, because the muxer checks
 * with `instanceof`, and Node has no WebCodecs.
 */
class FakeEncodedVideoChunk {
  readonly timestamp: number;
  readonly duration: number | null;
  readonly type: string;
  readonly byteLength: number;
  private readonly data: Uint8Array;
  constructor(
    init:
      number | { timestamp: number; duration?: number | null; type?: string; data?: Uint8Array },
    durationUs: number | null = 33_333,
  ) {
    if (typeof init === 'number') {
      this.timestamp = init;
      this.duration = durationUs;
      this.type = 'key';
      this.data = new Uint8Array([0, 0, 0, 1]);
    } else {
      this.timestamp = init.timestamp;
      this.duration = init.duration ?? null;
      this.type = init.type ?? 'key';
      this.data = init.data ?? new Uint8Array([0, 0, 0, 1]);
    }
    this.byteLength = this.data.byteLength;
  }
  copyTo(target: Uint8Array): void {
    target.set(this.data);
  }
}

function fakeChunk(timestampUs: number): EncodedVideoChunk {
  return new FakeEncodedVideoChunk(timestampUs) as unknown as EncodedVideoChunk;
}

beforeEach(() => {
  vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a chunk without decoderConfig reproduces the device crash', () => {
  it('mp4-muxer throws the colorSpace TypeError when no chunk carries a decoder config', () => {
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: 'avc', width: 1080, height: 1920 },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    // Exactly what the WebView sends: a chunk and no metadata.
    muxer.addVideoChunk(fakeChunk(0), undefined);

    expect(() => muxer.finalize()).toThrow(/colorSpace/);
  });

  it('mp4-muxer is fine once a chunk carries the decoder config', () => {
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: 'avc', width: 1080, height: 1920 },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    muxer.addVideoChunk(fakeChunk(0), {
      decoderConfig: {
        codec: 'avc1.640033',
        codedWidth: 1080,
        codedHeight: 1920,
        description: new Uint8Array([
          1, 0x64, 0, 0x33, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x33, 0x01, 0, 4, 0x68, 0xee, 0x3c,
          0x80,
        ]),
      },
    });

    expect(() => muxer.finalize()).not.toThrow();
  });
});

describe('assertVideoTrackUsable', () => {
  it('names the device limitation when the encoder never sent a decoder config', () => {
    expect(() =>
      assertVideoTrackUsable({ chunks: 12, decoderConfig: false, container: 'mp4' }),
    ).toThrow(/did not report the codec configuration an MP4 file needs/);
  });

  it('names the encoder when it produced no frames at all', () => {
    expect(() =>
      assertVideoTrackUsable({ chunks: 0, decoderConfig: false, container: 'mp4' }),
    ).toThrow(/accepted the settings but produced no frames/);
  });

  it('passes when the encoder described its track', () => {
    expect(() =>
      assertVideoTrackUsable({ chunks: 12, decoderConfig: true, container: 'mp4' }),
    ).not.toThrow();
  });

  it('does not require a decoder config for the webm container', () => {
    expect(() =>
      assertVideoTrackUsable({ chunks: 12, decoderConfig: false, container: 'webm' }),
    ).not.toThrow();
  });
});

describe('exportCapabilityProblems', () => {
  const full = {
    VideoEncoder: function VideoEncoder() {},
    VideoFrame: function VideoFrame() {},
    OffscreenCanvas: function OffscreenCanvas() {},
  };

  it('reports nothing when every API the export needs is present', () => {
    expect(exportCapabilityProblems(full)).toEqual([]);
  });

  it('names each missing API in plain language', () => {
    const problems = exportCapabilityProblems({});
    expect(problems).toHaveLength(3);
    expect(problems.join(' ')).toMatch(/video encoder/);
    expect(problems.join(' ')).toMatch(/frame/);
    expect(problems.join(' ')).toMatch(/offscreen canvas/);
  });
});

describe('probeVideoEncode', () => {
  const choice = {
    config: { codec: 'avc1.640033', width: 64, height: 64, bitrate: 1_000_000, framerate: 30 },
    muxerCodec: 'avc' as const,
  };

  function installEncoder(fake: unknown) {
    vi.stubGlobal('VideoEncoder', fake);
    vi.stubGlobal('OffscreenCanvas', function OffscreenCanvas() {
      return { width: 64, height: 64, getContext: () => ({}) };
    });
    vi.stubGlobal('VideoFrame', function VideoFrame() {
      return { close: () => {} };
    });
  }

  it('reports zero chunks for an encoder that accepts the config and does nothing', async () => {
    class DeadEncoder {
      static isConfigSupported = async () => ({ supported: true });
      state = 'configured';
      configure() {}
      encode() {}
      async flush() {}
      close() {}
    }
    installEncoder(DeadEncoder);

    const probe = await probeVideoEncode(choice, 64, 64, 30);
    expect(probe).toEqual({ chunks: 0, decoderConfig: false });
    vi.unstubAllGlobals();
  });

  it('reports chunks and whether the first one carried a decoder config', async () => {
    class LiveEncoder {
      static isConfigSupported = async () => ({ supported: true });
      state = 'configured';
      constructor(private readonly init: { output: (c: unknown, m?: unknown) => void }) {}
      configure() {}
      encode() {
        this.init.output({ byteLength: 1 }, { decoderConfig: { codec: 'avc1.640033' } });
      }
      async flush() {}
      close() {}
    }
    installEncoder(LiveEncoder);

    const probe = await probeVideoEncode(choice, 64, 64, 30);
    expect(probe.chunks).toBe(2);
    expect(probe.decoderConfig).toBe(true);
    vi.unstubAllGlobals();
  });
});

/**
 * Chrome and the Android WebView both hand out encoder chunks with a null
 * duration. mp4-muxer validates that number before it records the sample, so
 * every chunk is rejected, the track ends up with no samples and no decoder
 * config, and the export dies at finalize with the misleading colorSpace
 * TypeError. These two tests pin the rejection and the fill.
 */
describe('a chunk without a duration is rejected before the sample is recorded', () => {
  it('mp4-muxer throws on a null-duration chunk even when the decoder config is present', () => {
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: 'avc', width: 1080, height: 1920 },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    expect(() =>
      muxer.addVideoChunk(new FakeEncodedVideoChunk(0, null) as unknown as EncodedVideoChunk, {
        decoderConfig: { codec: 'avc1.640033', codedWidth: 1080, codedHeight: 1920 },
      }),
    ).toThrow(/duration/);
  });

  it('ensureChunkDuration fills the frame duration and keeps the bytes, type and timestamp', () => {
    const filled = ensureChunkDuration(
      new FakeEncodedVideoChunk(66_666, null) as unknown as EncodedVideoChunk,
      33_333,
    );

    expect(filled.duration).toBe(33_333);
    expect(filled.timestamp).toBe(66_666);
    expect(filled.type).toBe('key');
    expect(filled.byteLength).toBe(4);
  });

  it('ensureChunkDuration also fills a zero duration, which some builds emit for a frame without one', () => {
    const filled = ensureChunkDuration(
      new FakeEncodedVideoChunk(0, 0) as unknown as EncodedVideoChunk,
      33_333,
    );

    expect(filled.duration).toBe(33_333);
    expect(filled.timestamp).toBe(0);
  });

  it('ensureChunkDuration leaves a chunk that already has a duration untouched', () => {
    const original = new FakeEncodedVideoChunk(0, 16_667) as unknown as EncodedVideoChunk;
    expect(ensureChunkDuration(original, 33_333)).toBe(original);
  });

  it('mp4-muxer finalizes once every chunk carries a duration', () => {
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.ArrayBufferTarget(),
      video: { codec: 'avc', width: 1080, height: 1920 },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    const config: VideoDecoderConfig = {
      codec: 'avc1.640033',
      codedWidth: 1080,
      codedHeight: 1920,
      description: new Uint8Array([1, 0x64, 0, 0x33, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x33]),
      colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
    };
    for (let i = 0; i < 3; i += 1) {
      const chunk = ensureChunkDuration(
        new FakeEncodedVideoChunk(i * 33_333, null) as unknown as EncodedVideoChunk,
        33_333,
      );
      muxer.addVideoChunk(chunk, i === 0 ? { decoderConfig: config } : undefined);
    }

    expect(() => muxer.finalize()).not.toThrow();
  });
});
