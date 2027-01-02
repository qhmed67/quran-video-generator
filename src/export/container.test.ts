import { afterEach, describe, expect, it, vi } from 'vitest';
import { muxPlanFor, probeExportContainer } from './webcodecs';

describe('export container plan (P0.2)', () => {
  it('muxes AAC into MP4', () => {
    expect(muxPlanFor('aac', false)).toEqual({ container: 'mp4', audioCodec: 'aac' });
    expect(muxPlanFor('aac', true)).toEqual({ container: 'mp4', audioCodec: 'aac' });
  });

  it('muxes Opus into WebM when a WebM video codec exists', () => {
    expect(muxPlanFor('opus', true)).toEqual({ container: 'webm', audioCodec: 'opus' });
  });

  it('never muxes Opus into MP4', () => {
    expect(muxPlanFor('opus', false)).toEqual({ container: 'mp4', audioCodec: null });
  });

  it('exports video-only MP4 when no audio codec is supported', () => {
    expect(muxPlanFor(null, true)).toEqual({ container: 'mp4', audioCodec: null });
  });
});

describe('probeExportContainer (STEP 3)', () => {
  const g = globalThis as { AudioEncoder?: unknown; VideoEncoder?: unknown };
  const originalAudio = g.AudioEncoder;
  const originalVideo = g.VideoEncoder;

  afterEach(() => {
    g.AudioEncoder = originalAudio;
    g.VideoEncoder = originalVideo;
  });

  /** Audio encoder that supports the listed codecs; absent from the list means unsupported. */
  function stubAudio(supported: string[]): void {
    g.AudioEncoder = {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({
        supported: supported.includes(config.codec),
      })),
    };
  }

  function stubVideo(supported: string[]): void {
    g.VideoEncoder = {
      isConfigSupported: vi.fn(async (config: { codec: string }) => ({
        supported: supported.includes(config.codec),
      })),
    };
  }

  it('reports mp4 when AAC isConfigSupported accepts mp4a.40.2', async () => {
    stubAudio(['mp4a.40.2']);
    stubVideo(['vp09.00.10.08']);
    await expect(probeExportContainer()).resolves.toBe('mp4');
  });

  it('reports webm when only Opus and a WebM video codec are supported', async () => {
    stubAudio(['opus']);
    stubVideo(['vp09.00.10.08']);
    await expect(probeExportContainer()).resolves.toBe('webm');
  });

  it('reports mp4 when Opus is supported but no WebM video codec is', async () => {
    stubAudio(['opus']);
    stubVideo([]);
    await expect(probeExportContainer()).resolves.toBe('mp4');
  });

  it('reports mp4 when there is no AudioEncoder at all', async () => {
    // The export writes video-only MP4 here, so the label must say MP4. It said
    // WebM until this test existed: measured in a Chromium with the API deleted,
    // where the button read "Export WebM" and the downloaded file was an MP4.
    g.AudioEncoder = undefined;
    stubVideo(['vp09.00.10.08']);
    await expect(probeExportContainer()).resolves.toBe('mp4');
  });

  it('reports mp4 when both encoders are missing', async () => {
    g.AudioEncoder = undefined;
    g.VideoEncoder = undefined;
    await expect(probeExportContainer()).resolves.toBe('mp4');
  });

  it('treats a throwing probe as unsupported rather than rejecting', async () => {
    g.AudioEncoder = {
      isConfigSupported: vi.fn(async () => {
        throw new Error('nope');
      }),
    };
    g.VideoEncoder = {
      isConfigSupported: vi.fn(async () => {
        throw new Error('nope');
      }),
    };
    await expect(probeExportContainer()).resolves.toBe('mp4');
  });
});
