import { describe, expect, it } from 'vitest';
import { muxPlanFor } from './webcodecs';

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
