import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GRANULARITY_LABEL,
  exportFileName,
  exportTimingStatement,
  rejectedAyahsNotice,
  timingBadgeLabel,
  wordHighlightHint,
} from '../components/studioControls';
import { clearLocalTimingsCache } from './localTimings';
import {
  clearReciterCatalogCache,
  fetchReciterCatalog,
  markNoWordTiming,
  probeWordTiming,
  resolveTiming,
} from './resolver';
import { buildTimeline } from './timelineBuilder';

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

  it('timeline badge is identical for two different verse ranges without rejections', async () => {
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
    // The badge is a readout of the built timeline. With no rejected
    // ayahs and no overlaps in either range, both ranges must read the
    // same — a long inter-ayah pause alone must not flip the badge.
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
      return timingBadgeLabel(
        timeline.meta.granularity,
        timeline.meta.wordTimingKind,
        timeline.meta.rejectedAyahs,
      );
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

describe('rejected ayahs carried end to end; badge reads the timeline', () => {
  // Mirrors the shipped chapter shape: rejected ayahs carry null segments
  // and guard-rejected/needs_review flags, and are named in the chapter
  // file's rejectedAyahs with ingest counts (abdul-basit-mujawwad surah 36
  // ships exactly this for 36:48 and 36:75).
  const UTHMANI_1_5 = [
    { verse_key: '36:1', text_uthmani: 'يسٓ' },
    { verse_key: '36:2', text_uthmani: 'وَذِىٓ زِىٓنُ' },
    { verse_key: '36:3', text_uthmani: 'أَنتَ الْقُرْءَانُ الْحَكِيمُ' },
    { verse_key: '36:4', text_uthmani: 'خَلِيلِكَ إِذْ نَادَىٰ' },
    { verse_key: '36:5', text_uthmani: 'قَالَ أَوْلَىٰ لَكَ' },
  ];
  const REJECTED = [
    { verseKey: '36:2', kind: 'token-count', segmentCount: 1, expectedCount: 2 },
    { verseKey: '36:4', kind: 'token-count', segmentCount: 2, expectedCount: 3 },
  ];
  const EXPECTED_REASONS = [
    {
      verseKey: '36:2',
      reason: '36:2 rejected: 1 tokens in file, 2 in canonical text (rejected at ingest)',
    },
    {
      verseKey: '36:4',
      reason: '36:4 rejected: 2 tokens in file, 3 in canonical text (rejected at ingest)',
    },
  ];
  const chapterWithRejected = {
    schema: 'qvg.timing.v1',
    surah: 36,
    audio_url: 'https://example/036.mp3',
    granularity: 'word',
    wordTiming: { status: 'word', kind: 'derived', method: 'test', reference: null, reason: null },
    rejectedAyahs: REJECTED,
    timestamps: [
      { verse_key: '36:1', timestamp_from: 1000, timestamp_to: 3000, segments: [[1, 1000, 3000]] },
      {
        verse_key: '36:2',
        timestamp_from: 4000,
        timestamp_to: 7000,
        segments: null,
        flags: ['guard-rejected', 'needs_review'],
      },
      {
        verse_key: '36:3',
        timestamp_from: 8000,
        timestamp_to: 11000,
        segments: [
          [1, 8000, 9000],
          [2, 9000, 10000],
          [3, 10000, 11000],
        ],
      },
      {
        verse_key: '36:4',
        timestamp_from: 12000,
        timestamp_to: 15000,
        segments: null,
        flags: ['guard-rejected', 'needs_review'],
      },
      {
        verse_key: '36:5',
        timestamp_from: 16000,
        timestamp_to: 19000,
        segments: [
          [1, 16000, 17000],
          [2, 17000, 18000],
          [3, 18000, 19000],
        ],
      },
    ],
  };
  const stubRejectedChapter = () =>
    stubFetch({
      '/data/reciters/index.json': () =>
        json({
          reciters: [
            {
              slug: 'husary-muallim',
              name: 'Mahmoud Khalil Al-Husary (Muallim)',
              license: { id: 'CC-BY-4.0', attribution: null },
            },
          ],
        }),
      '/data/reciters/husary-muallim/chapter/036.json': () => json(chapterWithRejected),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
      '/quran/verses/uthmani': () => json({ verses: UTHMANI_1_5 }),
    });
  const buildFor = async (reciterId: string, range: [number, number]) => {
    const timing = await resolveTiming({ reciterId, surah: 36, verses: range });
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: range[0], to: range[1] },
        reciterId,
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    return { timing, timeline };
  };

  it('carries chapter rejectedAyahs through resolver and builder, with ingest reasons', async () => {
    stubRejectedChapter();
    const { timing, timeline } = await buildFor('husary-muallim', [1, 5]);
    expect(timing.rejectedAyahs).toEqual(EXPECTED_REASONS);
    expect(timeline.meta.rejectedAyahs).toEqual(EXPECTED_REASONS);
    // Chapter granularity stays word; only the rejected verses drop to
    // ayah level inside it.
    expect(timeline.meta.granularity).toBe('word');
    const byKey = new Map(timeline.verses.map((v) => [v.verseKey, v]));
    expect(byKey.get('36:2')?.words ?? null).toBeNull();
    expect(byKey.get('36:4')?.words ?? null).toBeNull();
    expect(byKey.get('36:1')?.words).toHaveLength(1);
    expect(byKey.get('36:3')?.words).toHaveLength(3);
    expect(byKey.get('36:5')?.words).toHaveLength(3);
  });

  it('badge: chapter granularity plus range-scoped ayah-level count', async () => {
    stubRejectedChapter();
    const { timeline } = await buildFor('husary-muallim', [1, 5]);
    const badge = timingBadgeLabel(
      timeline.meta.granularity,
      timeline.meta.wordTimingKind,
      timeline.meta.rejectedAyahs,
    );
    expect(badge).toBe('Word timing (derived) · 2 ayahs at ayah level in this range');
    expect(badge.startsWith('Word timing (derived)')).toBe(true);
    expect(timingBadgeLabel('word', 'derived', [{ verseKey: '36:2', reason: 'x' }])).toBe(
      'Word timing (derived) · 1 ayah at ayah level in this range',
    );
    expect(timingBadgeLabel('word', 'derived', [])).toBe('Word timing (derived)');
    expect(timingBadgeLabel('word', 'derived', undefined)).toBe('Word timing (derived)');
  });

  it('surfaces rejected ayahs in studio copy; serialized timeline (export) carries them', async () => {
    stubRejectedChapter();
    const { timeline } = await buildFor('husary-muallim', [1, 5]);
    const notice = rejectedAyahsNotice(timeline.meta.rejectedAyahs);
    expect(notice).not.toBeNull();
    const text = (notice ?? []).join('\n');
    expect(text).toContain(
      '36:2 rejected: 1 tokens in file, 2 in canonical text (rejected at ingest)',
    );
    expect(text).toContain(
      '36:4 rejected: 2 tokens in file, 3 in canonical text (rejected at ingest)',
    );
    expect(text).toContain('ayah level');
    expect(rejectedAyahsNotice(undefined)).toBeNull();
    expect(rejectedAyahsNotice([])).toBeNull();
    // What the project/export JSON carries: the same rejectedAyahs, and the
    // rejected verses have no words, so the renderer paints them ayah-level
    // (renderFrame gates word tiers on verse.words presence).
    const serialized = JSON.parse(JSON.stringify(timeline));
    expect(serialized.meta.rejectedAyahs).toEqual(EXPECTED_REASONS);
    for (const v of serialized.verses) {
      const rejected = EXPECTED_REASONS.some((r) => r.verseKey === v.verseKey);
      if (rejected) expect(v.words ?? null).toBeNull();
      else expect(v.words).toEqual(expect.any(Array));
    }
  });

  it('runtime degradation of the timeline shows as a count, not a different granularity', async () => {
    const chapter = (overlap: boolean) => ({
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
      timestamps: [
        {
          verse_key: '36:1',
          timestamp_from: 1000,
          timestamp_to: 3000,
          segments: [[1, 1000, 3000]],
        },
        overlap
          ? {
              verse_key: '36:2',
              timestamp_from: 2700,
              timestamp_to: 6000,
              segments: [
                [1, 2700, 4000],
                [2, 4000, 6000],
              ],
            }
          : {
              verse_key: '36:2',
              timestamp_from: 4000,
              timestamp_to: 7000,
              segments: [
                [1, 4000, 5500],
                [2, 5500, 7000],
              ],
            },
      ],
    });
    const stub = (overlap: boolean) =>
      stubFetch({
        '/data/reciters/index.json': () =>
          json({
            reciters: [
              {
                slug: 'husary-muallim',
                name: 'Mahmoud Khalil Al-Husary (Muallim)',
                license: { id: 'CC-BY-4.0', attribution: null },
              },
            ],
          }),
        '/data/reciters/husary-muallim/chapter/036.json': () => json(chapter(overlap)),
        '/resources/chapter_reciters': () => json({ reciters: [] }),
        '/quran/verses/uthmani': () => json({ verses: UTHMANI_1_5.slice(0, 2) }),
      });
    stub(false);
    const clean = await buildFor('husary-muallim', [1, 2]);
    const cleanBadge = timingBadgeLabel(
      clean.timeline.meta.granularity,
      clean.timeline.meta.wordTimingKind,
      clean.timeline.meta.rejectedAyahs,
    );
    expect(clean.timeline.meta.granularity).toBe('word');
    expect(cleanBadge).toBe('Word timing (derived)');

    stub(true);
    const degraded = await buildFor('husary-muallim', [1, 2]);
    const degradedBadge = timingBadgeLabel(
      degraded.timeline.meta.granularity,
      degraded.timeline.meta.wordTimingKind,
      degraded.timeline.meta.rejectedAyahs,
    );
    // The overlap is a defect in that ayah, reported and counted, but the
    // reciter keeps its granularity: the range must not change the badge.
    expect(degraded.timeline.meta.granularity).toBe('word');
    expect(degradedBadge).toBe('Word timing (derived) · 1 ayah at ayah level in this range');
    expect(degradedBadge).not.toBe(cleanBadge);
  });
});

describe('a bad word in one ayah does not change the reciter’s granularity', () => {
  // The real QF case: id 5 (Hani ar-Rifai) has a word at 36:27 running
  // 1191 ms past its verse window, and id 168 has one-element segments. That
  // used to downgrade the whole timeline, so the same reciter read
  // "Word timing" at 36:1-5 and "Ayah timing" at 36:83.
  const chapterWithBadAyah = () => ({
    schema: 'qvg.timing.v1',
    surah: 36,
    audio_url: 'https://example/036.mp3',
    granularity: 'word',
    wordTiming: { status: 'word', kind: 'measured', method: 'test', reference: null, reason: null },
    timestamps: [
      {
        verse_key: '36:1',
        timestamp_from: 1000,
        timestamp_to: 3000,
        segments: [
          [1, 1000, 2000],
          [2, 2000, 3000],
        ],
      },
      {
        verse_key: '36:2',
        timestamp_from: 4000,
        timestamp_to: 6000,
        segments: [
          [1, 4000, 5000],
          [2, 5000, 6000],
        ],
      },
      // word 2 runs 1191 ms past the verse end, beyond the tail tolerance
      {
        verse_key: '36:3',
        timestamp_from: 7000,
        timestamp_to: 9000,
        segments: [
          [1, 7000, 8000],
          [2, 8000, 10191],
        ],
      },
    ],
  });
  const stubBad = () =>
    stubFetch({
      '/data/reciters/index.json': () =>
        json({
          reciters: [
            {
              slug: 'hani-ar-rifai',
              name: 'Hani ar-Rifai',
              license: { id: 'CC-BY-4.0', attribution: null },
            },
          ],
        }),
      '/data/reciters/hani-ar-rifai/chapter/036.json': () => json(chapterWithBadAyah()),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
      '/quran/verses/uthmani': () =>
        json({
          verses: [
            { verse_key: '36:1', text_uthmani: 'قل هو' },
            { verse_key: '36:2', text_uthmani: 'الله أحد' },
            { verse_key: '36:3', text_uthmani: 'لم يلد' },
          ],
        }),
    });

  const buildFor = async (reciterId: string, range: [number, number]) => {
    const timing = await resolveTiming({ reciterId, surah: 36, verses: range });
    const timeline = await buildTimeline(
      {
        range: { surah: 36, from: range[0], to: range[1] },
        reciterId,
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    return { timing, timeline };
  };

  it('keeps word granularity and counts the ayah, for a short range and a long one', async () => {
    stubBad();
    for (const range of [
      [1, 2],
      [1, 3],
    ] as const) {
      const built = await buildFor('hani-ar-rifai', [range[0], range[1]]);
      expect(built.timeline.meta.granularity).toBe('word');
      const badge = timingBadgeLabel(
        built.timeline.meta.granularity,
        built.timeline.meta.wordTimingKind,
        built.timeline.meta.rejectedAyahs,
      );
      if (range[1] < 3) {
        expect(badge).toBe('Word timing');
        expect(built.timeline.meta.rejectedAyahs ?? []).toHaveLength(0);
      } else {
        expect(badge).toBe('Word timing · 1 ayah at ayah level in this range');
        expect(built.timeline.meta.rejectedAyahs?.[0]?.verseKey).toBe('36:3');
        // Only the bad ayah loses its words; its siblings keep theirs.
        const v3 = built.timeline.verses.find((v) => v.verseKey === '36:3');
        const v1 = built.timeline.verses.find((v) => v.verseKey === '36:1');
        expect(v3?.words ?? null).toBeNull();
        expect(v1?.words).toEqual(expect.any(Array));
      }
    }
  });

  it('the hint names the count instead of claiming the reciter has no word timing', () => {
    expect(wordHighlightHint(true, 1)).toMatch(/1 ayah renders at ayah level in this range/);
    expect(wordHighlightHint(true, 3)).toMatch(/3 ayahs render at ayah level in this range/);
    expect(wordHighlightHint(true, 0)).toBe('Lights the word being recited.');
    expect(wordHighlightHint(true, 1)).not.toMatch(/no word timing/i);
  });
});

describe('granularity is the chapter’s, rejected count is the range’s', () => {
  // Ten-ayah chapter, 36:7 and 36:9 rejected at ingest. The chapter is
  // word-timed; the rejected count must appear only for ranges covering
  // them, and must never flip the chapter granularity.
  const rejectedAt = new Set([7, 9]);
  const tenAyahChapter = {
    schema: 'qvg.timing.v1',
    surah: 36,
    audio_url: 'https://example/036.mp3',
    granularity: 'word',
    wordTiming: { status: 'word', kind: 'derived', method: 'test', reference: null, reason: null },
    rejectedAyahs: [7, 9].map((n) => ({
      verseKey: `36:${n}`,
      kind: 'token-count',
      segmentCount: 1,
      expectedCount: 2,
    })),
    timestamps: Array.from({ length: 10 }, (_, i) => {
      const n = i + 1;
      const from = 1000 + i * 4000;
      const rejected = rejectedAt.has(n);
      return {
        verse_key: `36:${n}`,
        timestamp_from: from,
        timestamp_to: from + 3000,
        segments: rejected
          ? null
          : [
              [1, from, from + 1500],
              [2, from + 1500, from + 3000],
            ],
        ...(rejected ? { flags: ['guard-rejected', 'needs_review'] } : {}),
      };
    }),
  };
  const stubTenAyahChapter = () =>
    stubFetch({
      '/data/reciters/index.json': () =>
        json({
          reciters: [
            {
              slug: 'husary-muallim',
              name: 'Mahmoud Khalil Al-Husary (Muallim)',
              license: { id: 'CC-BY-4.0', attribution: null },
            },
          ],
        }),
      '/data/reciters/husary-muallim/chapter/036.json': () => json(tenAyahChapter),
      '/resources/chapter_reciters': () => json({ reciters: [] }),
      '/quran/verses/uthmani': () =>
        json({
          verses: Array.from({ length: 10 }, (_, i) => ({
            verse_key: `36:${i + 1}`,
            text_uthmani: 'وَذِىٓ زِىٓنُ',
          })),
        }),
    });
  const buildRange = async (range: [number, number]) => {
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
    return {
      timing,
      timeline,
      badge: timingBadgeLabel(
        timeline.meta.granularity,
        timeline.meta.wordTimingKind,
        timeline.meta.rejectedAyahs,
      ),
    };
  };

  it('identical badge granularity at 1-5, 1-10 and 1-83; count only where rejected ayahs are in range', async () => {
    stubTenAyahChapter();
    const r5 = await buildRange([1, 5]);
    const r10 = await buildRange([1, 10]);
    const r83 = await buildRange([1, 83]);
    for (const r of [r5, r10, r83]) {
      expect(r.timeline.meta.granularity).toBe('word');
      expect(r.timing.granularity).toBe('word');
      expect(r.badge.startsWith('Word timing (derived)')).toBe(true);
    }
    // No rejected ayah in 1-5: no count appended.
    expect(r5.badge).toBe('Word timing (derived)');
    expect(r5.timeline.meta.rejectedAyahs ?? []).toEqual([]);
    // 36:7 and 36:9 in range: count appended, granularity unchanged.
    expect(r10.badge).toBe('Word timing (derived) · 2 ayahs at ayah level in this range');
    expect(r10.timeline.meta.rejectedAyahs?.map((x) => x.verseKey)).toEqual(['36:7', '36:9']);
    expect(r83.badge).toBe(r10.badge);
    expect(r83.timeline.meta.granularity).toBe(r5.timeline.meta.granularity);
  });

  it('keeps word granularity for verses with words; only rejected verses are ayah-level', async () => {
    stubTenAyahChapter();
    const { timeline } = await buildRange([1, 10]);
    expect(timeline.meta.granularity).toBe('word');
    const byKey = new Map(timeline.verses.map((v) => [v.verseKey, v]));
    expect(byKey.get('36:7')?.words ?? null).toBeNull();
    expect(byKey.get('36:9')?.words ?? null).toBeNull();
    for (const n of [1, 2, 3, 4, 5, 6, 8, 10]) {
      expect(byKey.get(`36:${n}`)?.words, `36:${n}`).toHaveLength(2);
    }
  });

  it('a range covering only rejected ayahs still reads the chapter granularity', async () => {
    stubTenAyahChapter();
    const { timeline, badge } = await buildRange([7, 7]);
    expect(timeline.meta.granularity).toBe('word');
    expect(badge).toBe('Word timing (derived) · 1 ayah at ayah level in this range');
    expect(timeline.verses[0]?.words ?? null).toBeNull();
  });
});

describe('word highlight default and export statement', () => {
  it('names word highlighting only when the file actually carries it', () => {
    expect(exportTimingStatement('word-highlight')).toMatch(/word highlighting/i);
    const ayah = exportTimingStatement('ayah-level');
    expect(ayah).toMatch(/ayah level/i);
    expect(ayah).toMatch(/no word is highlighted/i);
    expect(ayah).not.toMatch(/word highlighting/i);
  });

  it('says why the switch is unavailable instead of leaving it unexplained', () => {
    expect(wordHighlightHint(true)).toMatch(/lights the word/i);
    const off = wordHighlightHint(false);
    expect(off).toMatch(/unavailable/i);
    expect(off).toMatch(/no word timing/i);
    expect(off).toMatch(/ayah level/i);
  });
});

describe('export file name states the mode', () => {
  it('marks a word-highlighted export', () => {
    expect(
      exportFileName({ surah: 36, from: 1, to: 5, container: 'webm', wordHighlighted: true }),
    ).toBe('quran-36-1-5-word.webm');
  });

  it('marks an ayah-level export, including when the switch was on but the data had no words', () => {
    expect(
      exportFileName({ surah: 112, from: 1, to: 4, container: 'webm', wordHighlighted: false }),
    ).toBe('quran-112-1-4-ayah.webm');
    expect(
      exportFileName({ surah: 1, from: 1, to: 7, container: 'mp4', wordHighlighted: false }),
    ).toBe('quran-1-1-7-ayah.mp4');
  });
});
