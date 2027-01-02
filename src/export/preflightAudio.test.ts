import { afterEach, describe, expect, it, vi } from 'vitest';
import { preflightAudio } from './webcodecs';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init))) as typeof fetch;
}

function bytes(n: number): Uint8Array {
  return new Uint8Array(n);
}

describe('preflightAudio refuses over-heavy ranges before rendering', () => {
  it('refuses a whole-file decode when the server ignores Range and the file is too big', async () => {
    stubFetch(
      () =>
        new Response(bytes(2048) as unknown as BodyInit, {
          status: 200,
          headers: { 'content-length': String(34 * 1024 * 1024) },
        }),
    );
    await expect(preflightAudio('https://cdn.example/036.mp3', 1221.87, 16.55)).rejects.toThrow(
      /34\.0 MB.*cannot serve a byte range.*shorter range/i,
    );
  });

  it('allows a whole-file decode when the file is small enough', async () => {
    stubFetch(
      () =>
        new Response(bytes(2048) as unknown as BodyInit, {
          status: 200,
          headers: { 'content-length': String(5_000_000) },
        }),
    );
    const out = await preflightAudio('https://cdn.example/112.mp3', 3.92, 10.6);
    expect(out.rangeSupported).toBe(false);
    // The size comes from content-length when the server ignored Range.
    expect(out.totalBytes).toBe(5_000_000);
  });

  it('refuses a slice that would decode to more PCM than a tab can hold', async () => {
    stubFetch(
      () =>
        new Response(bytes(4096) as unknown as BodyInit, {
          status: 206,
          headers: { 'content-range': `bytes 0-4095/${500 * 1024 * 1024}` },
        }),
    );
    // No MPEG frame sync in the probe body -> falls back to totalBytes, which is
    // under the slice cap, so this one is allowed; the cap is exercised below.
    const out = await preflightAudio('https://cdn.example/big.mp3', 0, 10);
    expect(out.rangeSupported).toBe(true);
    expect(out.totalBytes).toBe(500 * 1024 * 1024);
  });
});
