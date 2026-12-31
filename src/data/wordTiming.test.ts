import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRANULARITY_LABEL, timingBadgeLabel } from '../components/studioControls';
import { clearLocalTimingsCache } from './localTimings';
import {
  clearReciterCatalogCache,
  fetchReciterCatalog,
  markNoWordTiming,
  probeWordTiming,
  resolveTiming,
} from './resolver';
import { buildTimeline } from './timelineBuilder';
import { fetchLocalReciterIndex, reciterBadge } from './localTimings';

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
      const url = raw.startsWith('/api/proxy')
        ? decodeURIComponent(raw.split('url=')[1] ?? raw)
        : raw;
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
      '/chapter_recitations/161/36': () =>
        json({
          audio_file: {
            id: 161,
            chapter_id: 36,
            audio_url: 'https://example/036.mp3',
            timestamps: [],
          },
        }),
    });
    const evidence = await probeWordTiming('161', 36);
    expect(evidence).toEqual({
      status: 'none',
      source: 'qf-v4',
      surah: 36,
      reason: 'no-timestamps',
    });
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
      '/chapter_recitations/161/36': () =>
        json({
          audio_file: {
            id: 161,
            chapter_id: 36,
            audio_url: 'https://example/036.mp3',
            timestamps: [],
          },
        }),
    });
    const catalog = await fetchReciterCatalog();
    expect(catalog.options.find((o) => o.id === '161')?.wordTiming).toBeUndefined();
    markNoWordTiming('161', {
      status: 'none',
      source: 'qf-v4',
      surah: 36,
      reason: 'no-timestamps',
    });
    await vi.waitFor(() => {
      expect(catalog.options.find((o) => o.id === '161')?.wordTiming?.status).toBe('none');
    });
    // A 'word' verdict never overwrites the proven mark.
    markNoWordTiming('161', { status: 'word' });
    expect(catalog.options.find((o) => o.id === '161')?.wordTiming?.status).toBe('none');
  });
});

describe('no-word-timing granularity (never estimated)', () => {
  const UTHMANI_36_1 = {
    verses: [{ verse_key: '36:1', text_uthmani: 'يسٓ' }],
  };

  it('resolves a reciter with no word segments to no-word-timing', async () => {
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
      '/quran/verses/uthmani': () => json(UTHMANI_36_1),
    });
    const timing = await resolveTiming({ reciterId: '161', surah: 36, verses: [1, 1] });
    expect(timing.granularity).toBe('no-word-timing');
    expect(timing.wordSegments).toBeNull();
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: 1, to: 1 },
        reciterId: '161',
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    expect(timeline.meta.granularity).toBe('no-word-timing');
    expect(timeline.meta.granularity).not.toBe('estimated');
  });

  it('never yields an estimated timeline for any reciter without word data', async () => {
    const cases: { name: string; reciterId: string; routes: Record<string, () => Response> }[] = [
      {
        name: 'local chapter missing',
        reciterId: 'muhammad-al-luhaidan',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/data/reciters/muhammad-al-luhaidan/chapter/036.json': () => json({}, 404),
          '/resources/chapter_reciters': () => json({ reciters: [] }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'local empty timestamps',
        reciterId: 'muhammad-al-luhaidan',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/data/reciters/muhammad-al-luhaidan/chapter/036.json': () =>
            json({
              schema: 'qvg.timing.v1',
              surah: 36,
              audio_url: 'https://example/036.mp3',
              timestamps: [],
            }),
          '/resources/chapter_reciters': () => json({ reciters: [] }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'local timestamps without segments',
        reciterId: 'muhammad-al-luhaidan',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/data/reciters/muhammad-al-luhaidan/chapter/036.json': () =>
            json({
              schema: 'qvg.timing.v1',
              surah: 36,
              audio_url: 'https://example/036.mp3',
              timestamps: [
                { verse_key: '36:1', timestamp_from: 1000, timestamp_to: 3000, segments: [] },
              ],
            }),
          '/resources/chapter_reciters': () => json({ reciters: [] }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'local chapter marked no-word-timing',
        reciterId: 'muhammad-al-luhaidan',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/data/reciters/muhammad-al-luhaidan/chapter/036.json': () =>
            json({
              schema: 'qvg.timing.v1',
              granularity: 'no-word-timing',
              surah: 36,
              audio_url: 'https://example/036.mp3',
              timestamps: [
                {
                  verse_key: '36:1',
                  timestamp_from: 1000,
                  timestamp_to: 3000,
                  segments: [[1, 1000, 3000]],
                },
              ],
            }),
          '/resources/chapter_reciters': () => json({ reciters: [] }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'QF chapter audio unavailable',
        reciterId: '161',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/resources/chapter_reciters': () =>
            json({ reciters: [{ id: 161, name: 'Test QF', style: { name: 'Murattal' } }] }),
          '/chapter_recitations/161/36': () => json({ message: 'not found' }, 404),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'QF empty timestamps',
        reciterId: '161',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/resources/chapter_reciters': () =>
            json({ reciters: [{ id: 161, name: 'Test QF', style: { name: 'Murattal' } }] }),
          '/chapter_recitations/161/36': () =>
            json({
              audio_file: {
                id: 161,
                chapter_id: 36,
                audio_url: 'https://example/036.mp3',
                timestamps: [],
              },
            }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
      {
        name: 'unknown non-numeric reciter',
        reciterId: 'qatami',
        routes: {
          '/data/reciters/index.json': () => json(CATALOG),
          '/resources/chapter_reciters': () => json({ reciters: [] }),
          '/quran/verses/uthmani': () => json(UTHMANI_36_1),
        },
      },
    ];

    for (const c of cases) {
      stubFetch(c.routes);
      const timing = await resolveTiming({ reciterId: c.reciterId, surah: 36, verses: [1, 1] });
      expect(timing.granularity, c.name).toBe('no-word-timing');
      expect(timing.granularity, c.name).not.toBe('estimated');
      expect(timing.sourceChain, c.name).not.toContain('estimated:even-split');
      const timeline = await buildTimeline(
        {
          range: { surah: 36, from: 1, to: 1 },
          reciterId: c.reciterId,
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      expect(timeline.meta.granularity, c.name).toBe('no-word-timing');
      expect(timeline.meta.granularity, c.name).not.toBe('estimated');
    }
  });

  it('labels no-word-timing as "No word timing" in studio controls', () => {
    expect((GRANULARITY_LABEL as Record<string, string>)['no-word-timing']).toBe('No word timing');
  });
});

describe('measured vs derived word timing (never render derived as measured)', () => {
  const LOCAL_CHAPTER = (kind: 'measured' | 'derived') => ({
    schema: 'qvg.timing.v1',
    surah: 36,
    audio_url: 'https://example/036.mp3',
    granularity: 'word',
    wordTiming: { status: 'word', kind, method: 'test', reference: null, reason: null },
    timestamps: [
      {
        verse_key: '36:1',
        timestamp_from: 1000,
        timestamp_to: 3000,
        segments: [[1, 1000, 3000]],
      },
    ],
  });
  const routesFor = (kind: 'measured' | 'derived') => ({
    '/data/reciters/index.json': () =>
      json({
        reciters: [
          {
            slug: 'mishari-alafasy',
            name: 'Mishary al-Afasy',
            license: { id: 'CC-BY-4.0', attribution: null },
          },
        ],
      }),
    '/data/reciters/mishari-alafasy/chapter/036.json': () => json(LOCAL_CHAPTER(kind)),
    '/resources/chapter_reciters': () => json({ reciters: [] }),
    '/quran/verses/uthmani': () => json({ verses: [{ verse_key: '36:1', text_uthmani: 'يسٓ' }] }),
  });

  it('resolves a measured chapter as word/measured and labels it "Word timing"', async () => {
    stubFetch(routesFor('measured'));
    const timing = await resolveTiming({ reciterId: 'mishari-alafasy', surah: 36, verses: [1, 1] });
    expect(timing.granularity).toBe('word');
    expect(timing.wordTimingKind).toBe('measured');
    expect(timingBadgeLabel(timing.granularity, timing.wordTimingKind)).toBe('Word timing');
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: 1, to: 1 },
        reciterId: 'mishari-alafasy',
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    expect(timeline.meta.wordTimingKind).toBe('measured');
  });

  it('resolves a derived chapter as word/derived and labels it "Word timing (derived)"', async () => {
    stubFetch(routesFor('derived'));
    const timing = await resolveTiming({ reciterId: 'mishari-alafasy', surah: 36, verses: [1, 1] });
    expect(timing.granularity).toBe('word');
    expect(timing.wordTimingKind).toBe('derived');
    expect(timing.wordTimingKind).not.toBe('measured');
    expect(timingBadgeLabel(timing.granularity, timing.wordTimingKind)).toBe(
      'Word timing (derived)',
    );
    expect(timingBadgeLabel(timing.granularity, timing.wordTimingKind)).not.toBe('Word timing');
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: 1, to: 1 },
        reciterId: 'mishari-alafasy',
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    expect(timeline.meta.wordTimingKind).toBe('derived');
  });

  it('resolves a no-word-timing chapter as none and labels it "No word timing"', async () => {
    stubFetch({
      '/data/reciters/index.json': () =>
        json({
          reciters: [
            {
              slug: 'abdul-basit-murattal',
              name: 'Abdul Basit (Murattal)',
              license: { id: 'CC-BY-4.0', attribution: null },
            },
          ],
        }),
      '/data/reciters/abdul-basit-murattal/chapter/036.json': () =>
        json({
          schema: 'qvg.timing.v1',
          surah: 36,
          audio_url: 'https://example/036.mp3',
          granularity: 'no-word-timing',
          wordTiming: {
            status: 'no-word-timing',
            kind: 'none',
            method: 'none',
            reference: null,
            reason: 'duration mismatch',
          },
          timestamps: [
            {
              verse_key: '36:1',
              timestamp_from: 1000,
              timestamp_to: 3000,
              segments: [[1, 1000, 3000]],
            },
          ],
        }),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
      '/quran/verses/uthmani': () => json({ verses: [{ verse_key: '36:1', text_uthmani: 'يسٓ' }] }),
    });
    const timing = await resolveTiming({
      reciterId: 'abdul-basit-murattal',
      surah: 36,
      verses: [1, 1],
    });
    expect(timing.granularity).toBe('no-word-timing');
    expect(timing.wordTimingKind).toBe('none');
    expect(timing.wordSegments).toBeNull();
    expect(timingBadgeLabel(timing.granularity, timing.wordTimingKind)).toBe('No word timing');
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: 1, to: 1 },
        reciterId: 'abdul-basit-murattal',
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    expect(timeline.meta.wordTimingKind).toBe('none');
  });

  it('badge is identical for two different verse ranges (data, not selection)', async () => {
    const indexEntry = {
      slug: 'husary-muallim',
      name: 'Mahmoud Khalil Al-Husary (Muallim)',
      granularity: 'word',
      wordTiming: { status: 'word', kind: 'derived' },
      license: { id: 'CC-BY-4.0', attribution: null },
    };
    stubFetch({
      '/data/reciters/index.json': () => json({ reciters: [indexEntry] }),
      '/data/reciters/husary-muallim/chapter/036.json': () =>
        json({
          schema: 'qvg.timing.v1',
          surah: 36,
          audio_url: 'https://example/036.mp3',
          granularity: 'word',
          wordTiming: {
            status: 'word',
            kind: 'derived',
            method: 'test',
            reference: null,
            reason: null,
          },
          // 36:2 starts 3000 ms after 36:1 ends: an inter-ayah pause that
          // used to downgrade 36:1-5 to 'ayah' while 36:1-10 kept 'word'.
          timestamps: [
            {
              verse_key: '36:1',
              timestamp_from: 9970,
              timestamp_to: 14030,
              segments: [[1, 9970, 14030]],
            },
            {
              verse_key: '36:2',
              timestamp_from: 17030,
              timestamp_to: 21290,
              segments: [
                [1, 17030, 19000],
                [2, 19000, 21290],
              ],
            },
            {
              verse_key: '36:3',
              timestamp_from: 24420,
              timestamp_to: 29370,
              segments: [
                [1, 24420, 26000],
                [2, 26000, 28000],
                [3, 28000, 29370],
              ],
            },
            {
              verse_key: '36:4',
              timestamp_from: 32350,
              timestamp_to: 37460,
              segments: [
                [1, 32350, 34000],
                [2, 34000, 36000],
                [3, 36000, 37460],
              ],
            },
            {
              verse_key: '36:5',
              timestamp_from: 42020,
              timestamp_to: 47680,
              segments: [
                [1, 42020, 44000],
                [2, 44000, 46000],
                [3, 46000, 47680],
              ],
            },
          ],
        }),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
      '/quran/verses/uthmani': () =>
        json({
          // Token counts must match the stubbed segment counts above
          // (1, 2, 3, 3, 3): a mismatch is a rejected ayah, which would
          // downgrade the timeline for a reason unrelated to the gap.
          verses: [
            { verse_key: '36:1', text_uthmani: 'يسٓ' },
            { verse_key: '36:2', text_uthmani: 'وَذِىٓ زِىٓنُ' },
            { verse_key: '36:3', text_uthmani: 'أَنتَ الْقُرْءَانُ الْحَكِيمُ' },
            { verse_key: '36:4', text_uthmani: 'خَلِيلِكَ إِذْ نَادَىٰ' },
            { verse_key: '36:5', text_uthmani: 'قَالَ أَوْلَىٰ لَكَ' },
          ],
        }),
    });
    const options = await fetchLocalReciterIndex();
    const option = options.find((o) => o.id === 'husary-muallim');
    expect(option).toBeDefined();
    // The badge comes from the reciter's own data, computed once, so it
    // cannot depend on which verses the user happens to have selected.
    expect(reciterBadge(option!)).toBe('Word timing (derived)');
    const badgeFor = async (range: [number, number]) => {
      const timing = await resolveTiming({ reciterId: 'husary-muallim', surah: 36, verses: range });
      const timeline = await buildTimeline(
        {
          range: { surah: 36, from: range[0], to: range[1] },
          reciterId: 'husary-muallim',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      return timingBadgeLabel(timeline.meta.granularity, timeline.meta.wordTimingKind);
    };
    const first = await badgeFor([1, 5]);
    const second = await badgeFor([1, 10]);
    expect(first).toBe('Word timing (derived)');
    expect(second).toBe(first);
  });

  it('never renders a derived timeline as measured in the badge helper', () => {
    expect(timingBadgeLabel('word', 'derived')).toBe('Word timing (derived)');
    expect(timingBadgeLabel('word', 'measured')).toBe('Word timing');
    expect(timingBadgeLabel('word', undefined)).toBe('Word timing');
    expect(timingBadgeLabel('word', 'none')).toBe('No word timing');
    expect(timingBadgeLabel('no-word-timing', 'none')).toBe('No word timing');
    expect(timingBadgeLabel('no-word-timing', undefined)).toBe('No word timing');
  });
});
