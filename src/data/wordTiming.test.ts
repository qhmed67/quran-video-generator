import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLocalTimingsCache } from './localTimings';
import {
  clearReciterCatalogCache,
  fetchReciterCatalog,
  markNoWordTiming,
  probeWordTiming,
} from './resolver';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFetch(routes: Record<string, () => Response>): void {
  clearLocalTimingsCache();
  clearReciterCatalogCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = raw.startsWith('/api/proxy') ? decodeURIComponent(raw.split('url=')[1] ?? raw) : raw;
      for (const [key, make] of Object.entries(routes)) {
        if (url.includes(key)) return make();
      }
      return json({}, 404);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearLocalTimingsCache();
  clearReciterCatalogCache();
});

const CATALOG = {
  reciters: [
    {
      slug: 'muhammad-al-luhaidan',
      name: 'Mohammed Al-Lohaidan',
      license: { id: 'CC0-1.0', attribution: null },
    },
  ],
};

describe('word-timing evidence (proven by fetch, never guessed)', () => {
  it('marks a QF reciter no word timing when the chapter returns no timestamps', async () => {
    stubFetch({
      '/data/reciters/index.json': () => json(CATALOG),
      '/resources/chapter_reciters': () =>
        json({ reciters: [{ id: 161, name: 'Khalifah Al Tunaiji', style: { name: 'Murattal' } }] }),
      '/chapter_recitations/161/36': () => json({ audio_file: { id: 161, chapter_id: 36, audio_url: 'https://example/036.mp3', timestamps: [] } }),
    });
    const evidence = await probeWordTiming('161', 36);
    expect(evidence).toEqual({ status: 'none', source: 'qf-v4', surah: 36, reason: 'no-timestamps' });
  });

  it('marks no word timing when timestamps exist but carry no word segments', async () => {
    stubFetch({
      '/data/reciters/index.json': () => json(CATALOG),
      '/resources/chapter_reciters': () =>
        json({ reciters: [{ id: 161, name: 'Khalifah Al Tunaiji', style: { name: 'Murattal' } }] }),
      '/chapter_recitations/161/36': () =>
        json({
          audio_file: {
            id: 161,
            chapter_id: 36,
            audio_url: 'https://example/036.mp3',
            timestamps: [
              { verse_key: '36:1', timestamp_from: 1000, timestamp_to: 3000, segments: null },
            ],
          },
        }),
    });
    expect(await probeWordTiming('161', 36)).toEqual({
      status: 'none',
      source: 'qf-v4',
      surah: 36,
      reason: 'no-segments',
    });
  });

  it('reports unknown, not none, when the chapter fetch fails', async () => {
    stubFetch({
      '/data/reciters/index.json': () => json(CATALOG),
      '/resources/chapter_reciters': () =>
        json({ reciters: [{ id: 161, name: 'Khalifah Al Tunaiji', style: { name: 'Murattal' } }] }),
      '/chapter_recitations/161/36': () => json({ message: 'boom' }, 500),
    });
    expect(await probeWordTiming('161', 36)).toEqual({ status: 'unknown' });
  });

  it('reports word when word segments exist', async () => {
    stubFetch({
      '/data/reciters/index.json': () => json(CATALOG),
      '/resources/chapter_reciters': () =>
        json({ reciters: [{ id: 97, name: 'Yasser ad-Dussary', style: { name: 'Murattal' } }] }),
      '/chapter_recitations/97/36': () =>
        json({
          audio_file: {
            id: 97,
            chapter_id: 36,
            audio_url: 'https://example/036.mp3',
            timestamps: [
              {
                verse_key: '36:1',
                timestamp_from: 1000,
                timestamp_to: 3000,
                segments: [[1, 1000, 3000]],
              },
            ],
          },
        }),
    });
    expect(await probeWordTiming('97', 36)).toEqual({ status: 'word' });
  });

  it('records a proven none on the catalog entry only', async () => {
    stubFetch({
      '/data/reciters/index.json': () => json(CATALOG),
      '/resources/chapter_reciters': () =>
        json({ reciters: [{ id: 161, name: 'Khalifah Al Tunaiji', style: { name: 'Murattal' } }] }),
      '/chapter_recitations/161/36': () => json({ audio_file: { id: 161, chapter_id: 36, audio_url: 'https://example/036.mp3', timestamps: [] } }),
    });
    const catalog = await fetchReciterCatalog();
    expect(catalog.options.find((o) => o.id === '161')?.wordTiming).toBeUndefined();
    markNoWordTiming('161', { status: 'none', source: 'qf-v4', surah: 36, reason: 'no-timestamps' });
    await vi.waitFor(() => {
      expect(catalog.options.find((o) => o.id === '161')?.wordTiming?.status).toBe('none');
    });
    // A 'word' verdict never overwrites the proven mark.
    markNoWordTiming('161', { status: 'word' });
    expect(catalog.options.find((o) => o.id === '161')?.wordTiming?.status).toBe('none');
  });
});
