import { describe, expect, it, vi } from 'vitest';
import type { CanvasLike } from '@qvg/core';
import type {
  ExportCapability,
  ExportEngine,
  ExportEngineId,
  ExportJob,
  ExportProgress,
  ExportResult,
} from '../ports/ExportEngine';
import { FakeWakeLock } from './fakeBridge';
import { ScreenWakeLock } from './keepAwake';
import { NativeExportEngine } from './NativeExportEngine';

/**
 * The shell's export engine adds exactly one thing to the engine it wraps:
 * the screen stays awake for the duration, and the lock is released on every
 * way out. The tests pin that, and pin that it never claims to be the native
 * hardware encoder it is not.
 */

const capability: ExportCapability = {
  supported: true,
  codecs: ['h264'],
  maxResolution: { width: 1080, height: 1920 },
  estimatedFps: 30,
};

function job(): ExportJob {
  return {
    id: 'job-1',
    width: 1080,
    height: 1920,
    fps: 30,
    totalFrames: 10,
    codec: 'h264',
    renderFrame: (_index: number, _target: CanvasLike) => {},
  };
}

class FakeEngine implements ExportEngine {
  readonly id: ExportEngineId = 'webcodecs';
  calls = 0;
  constructor(private readonly outcome: 'resolve' | 'reject' = 'resolve') {}

  async isSupported(): Promise<ExportCapability> {
    return capability;
  }

  async export(
    _job: ExportJob,
    onProgress: (p: ExportProgress) => void,
    _signal: AbortSignal,
  ): Promise<ExportResult> {
    this.calls += 1;
    onProgress({ phase: 'encode', frame: 1, totalFrames: 10 });
    if (this.outcome === 'reject') throw new Error('encode failed');
    return {
      output: new Blob(['x']),
      mimeType: 'video/mp4',
      durationMs: 333,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
      used: { codec: 'avc1.42001f' },
    };
  }
}

describe('NativeExportEngine', () => {
  it('keeps the wrapped engine id instead of claiming the native encoder', () => {
    const engine = new NativeExportEngine(new FakeEngine(), new ScreenWakeLock(new FakeWakeLock()));
    expect(engine.id).toBe('webcodecs');
  });

  it('holds the wake lock for the whole export and releases it after', async () => {
    const wakeLock = new FakeWakeLock();
    const inner = new FakeEngine();
    const engine = new NativeExportEngine(inner, new ScreenWakeLock(wakeLock));
    const onProgress = vi.fn();

    const result = await engine.export(job(), onProgress, new AbortController().signal);

    expect(result.hasAudio).toBe(true);
    expect(inner.calls).toBe(1);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(wakeLock.requests).toBe(1);
    expect(wakeLock.releases).toBe(1);
  });

  it('releases the wake lock when the export fails', async () => {
    const wakeLock = new FakeWakeLock();
    const engine = new NativeExportEngine(new FakeEngine('reject'), new ScreenWakeLock(wakeLock));

    await expect(engine.export(job(), () => {}, new AbortController().signal)).rejects.toThrow(
      'encode failed',
    );
    expect(wakeLock.releases).toBe(1);
  });

  it('still exports when the device refuses a wake lock', async () => {
    const wakeLock = new FakeWakeLock(new Error('denied'));
    const engine = new NativeExportEngine(new FakeEngine(), new ScreenWakeLock(wakeLock));

    await expect(
      engine.export(job(), () => {}, new AbortController().signal),
    ).resolves.toMatchObject({ width: 1080 });
    expect(wakeLock.requests).toBe(1);
    expect(wakeLock.releases).toBe(0);
  });
});

describe('ScreenWakeLock', () => {
  it('is a no-op when the WebView has no wake-lock API', async () => {
    const lock = new ScreenWakeLock(null);
    expect(lock.available).toBe(false);
    const release = await lock.acquire();
    await expect(release()).resolves.toBeUndefined();
  });

  it('releases only once, however many times the caller calls it', async () => {
    const wakeLock = new FakeWakeLock();
    const lock = new ScreenWakeLock(wakeLock);
    const release = await lock.acquire();

    await release();
    await release();

    expect(wakeLock.releases).toBe(1);
  });
});
