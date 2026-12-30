import { describe, expect, it, vi } from 'vitest';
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
  const original = (globalThis as { AudioEncoder?: unknown }).AudioEncoder;
  function stubIsConfigSupported(supported: boolean): void {
    (globalThis as { AudioEncoder: unknown }).AudioEncoder = {
      isConfigSupported: vi.fn(async () => ({ supported })),
    };
  }
  it('reports webm when AAC isConfigSupported rejects mp4a.40.2', async () => {
    try {
      stubIsConfigSupported(false);
      await expect(probeExportContainer()).resolves.toBe('webm');
    } finally {
      (globalThis as { AudioEncoder?: unknown }).AudioEncoder = original;
    }
  });

  it('reports mp4 when AAC isConfigSupported accepts mp4a.40.2', async () => {
    try {
      stubIsConfigSupported(true);
      await expect(probeExportContainer()).resolves.toBe('mp4');
    } finally {
      (globalThis as { AudioEncoder?: unknown }).AudioEncoder = original;
    }
  });
});
