import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLocalTimingsCache } from './localTimings';
import { clearReciterCatalogCache, resolveTiming } from './resolver';
import { buildTimeline } from './timelineBuilder';
import type { TimelineRequest } from './types';

const CHAPTER = {
  schema: 'qvg.timing.v1',
  surah: 36,
  audio_url: 'https://cdn.mp3quran.net/audio/muhammad-luhaidan/r1/036.mp3',
  timestamps: [
    {
      verse_key: '36:1',
      timestamp_from: 4180,
      timestamp_to: 6000,
      segments: [[1, 4180, 5200]],
      flags: [],
    },
    {
      verse_key: '36:2',
      timestamp_from: 6000,
      timestamp_to: 9000,
      segments: [[1, 6000, 7000]],
      flags: ['needs_review'],
    },
  ],
};

function stubLocalFetch(): void {
  clearLocalTimingsCache();
  clearReciterCatalogCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = raw.startsWith('/api/proxy')
        ? decodeURIComponent(raw.split('url=')[1] ?? raw)
        : raw;
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
      if (url.includes('/data/reciters/index.json')) {
        return json({
          reciters: [
            {
              slug: 'muhammad-al-luhaidan',
              name: 'Mohammed Al-Lohaidan',
              license: { id: 'CC0-1.0', attribution: null },
            },
          ],
        });
      }
      if (url.includes('/data/reciters/muhammad-al-luhaidan/chapter/036.json')) {
        return json(CHAPTER);
      }
      if (url.includes('/resources/chapter_reciters')) return json({ reciters: [] });
      if (url.includes('/quran/verses/uthmani')) {
        return json({
          verses: [
            { verse_key: '36:1', text_uthmani: 'يسٓ' },
            { verse_key: '36:2', text_uthmani: 'وَٱلْقُرْءَانِ ٱلْحَكِيمِ' },
          ],
        });
      }
      return json({});
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearLocalTimingsCache();
  clearReciterCatalogCache();
});

describe('local bundled timing data (§C.5)', () => {
  it('resolves word timing from the local chapter file', async () => {
    stubLocalFetch();
    const timing = await resolveTiming({
      reciterId: 'muhammad-al-luhaidan',
      surah: 36,
      verses: [1, 2],
    });
    expect(timing.sourceChain).toEqual(['local:muhammad-al-luhaidan:word']);
    expect(timing.granularity).toBe('word');
    expect(timing.audioUrl).toContain('/api/proxy?url=');
    expect(timing.audioUrl).toContain('mp3quran');
    expect(timing.wordSegments?.['36:1']).toEqual([
      { index: 0, startSeconds: 0, endSeconds: 1.02 },
    ]);
    // The flagged ayah degrades to verse-level timing for that ayah alone.
    expect(timing.wordSegments?.['36:2']).toBeUndefined();
    expect(timing.warnings.join(' ')).toContain('verse-level timing');
    expect(timing.perVerse).toHaveLength(2);
    expect(timing.clipStartOffsetSeconds).toBeCloseTo(4.18, 10);
  });

  it('builds a word-level timeline that passes validation', async () => {
    stubLocalFetch();
    const timing = await resolveTiming({
      reciterId: 'muhammad-al-luhaidan',
      surah: 36,
      verses: [1, 2],
    });
    const req: TimelineRequest = {
      range: { surah: 36, from: 1, to: 2 },
      reciterId: 'muhammad-al-luhaidan',
      captions: {
        uthmani: true,
        translation: { enabled: false, translationId: 131, language: 'en' },
      },
    };
    const timeline = await buildTimeline(req, timing);
    expect(timeline.meta.granularity).toBe('word');
    expect(timeline.verses[0]?.words?.[0]?.text).toBe('يسٓ');
  });
});
