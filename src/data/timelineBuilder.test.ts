import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  reconcileWords,
  timelineWarnings,
  validateTimeline,
} from './timelineBuilder';
import { resolveTiming } from './resolver';
import { QF_FIXTURES, stubQfFetch, unstubQfFetch } from '../../tests/helpers/qf-fixtures';
import type { TimelineRequest } from './types';

describe('reconcileWords', () => {
  it('splits the uthmani text on spaces and maps segments by index', () => {
    const words = reconcileWords('ق ۝١ ٱلْحَمْدُ', [
      { index: 0, startSeconds: 0, endSeconds: 0.5 },
      { index: 1, startSeconds: 0.5, endSeconds: 1 },
    ]);
    expect(words).not.toBeNull();
    expect(words!.map((w) => w.text)).toEqual(['ق', 'ٱلْحَمْدُ']);
    expect(words!.map((w) => w.index)).toEqual([0, 1]);
  });

  it('returns null when no segment is usable', () => {
    expect(reconcileWords('ق ۝١', [])).toBeNull();
    expect(reconcileWords('ق ۝١', [{ index: 0, startSeconds: 1, endSeconds: 0 }])).toBeNull();
  });

  // Reject, do not repair: the Uthmani text is canonical. A timing file
  // whose token count differs from the text is rejected outright, never
  // padded with 0,0 placeholders or truncated to fit.
  it('rejects an ayah when one word is missing from the timing file', () => {
    // Canonical 36:12 tokenises to 14 words with the app tokenizer (the
    // ۚ token is stripped). A file carrying 13 segments is one word short.
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    const segs = Array.from({ length: 13 }, (_, i) => ({
      index: i,
      startSeconds: i * 0.5,
      endSeconds: i * 0.5 + 0.4,
    }));
    const out = reconcileWords(text, segs);
    expect(out).toBeNull();
  });

  it('rejects an ayah when one word is extra in the timing file', () => {
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    const segs = Array.from({ length: 15 }, (_, i) => ({
      index: i,
      startSeconds: i * 0.5,
      endSeconds: i * 0.5 + 0.4,
    }));
    expect(reconcileWords(text, segs)).toBeNull();
  });

  it('rejects an ayah when a segment index is missing even if the count matches', () => {
    // 14 segments, but indices run 1..14 — index 0 has no timing. Padding
    // it with 0,0 would claim precision that does not exist.
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    const segs = Array.from({ length: 14 }, (_, k) => ({
      index: k + 1,
      startSeconds: k * 0.5,
      endSeconds: k * 0.5 + 0.4,
    }));
    expect(reconcileWords(text, segs)).toBeNull();
  });

  it('keeps a correctly-counted ayah unchanged, with every segment intact', () => {
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    const segs = Array.from({ length: 14 }, (_, i) => ({
      index: i,
      startSeconds: i * 0.5,
      endSeconds: i * 0.5 + 0.4,
    }));
    const out = reconcileWords(text, segs);
    expect(out).not.toBeNull();
    expect(out).toHaveLength(14);
    expect(out!.map((w) => w.index)).toEqual(segs.map((s) => s.index));
    expect(out!.map((w) => [w.startSeconds, w.endSeconds])).toEqual(
      segs.map((s) => [s.startSeconds, s.endSeconds]),
    );
  });
});

describe('buildTimeline rejection reasons', () => {
  it('records a rejection reason naming the ayah and both token counts when a word is missing', async () => {
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    stubQfFetch({
      '/quran/verses/uthmani': { verses: [{ verse_key: '36:12', text_uthmani: text }] },
    });
    try {
      const segs = Array.from({ length: 13 }, (_, i) => ({
        index: i,
        startSeconds: i * 0.5,
        endSeconds: i * 0.5 + 0.4,
      }));
      const tl = await buildTimeline(
        {
          range: { surah: 36, from: 12, to: 12 },
          reciterId: 'test',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        {
          granularity: 'word',
          wordTimingKind: 'measured',
          sourceChain: ['local:test:word'],
          perVerse: [{ verseKey: '36:12', startSeconds: 0, endSeconds: 7 }],
          wordSegments: { '36:12': segs },
          audioUrl: 'https://example/036.mp3',
          clipStartOffsetSeconds: 0,
          warnings: [],
        },
      );
      expect(tl.verses[0]?.words).toBeNull();
      // Granularity is the chapter's, not this range's: a rejected verse
      // is ayah-level itself but does not downgrade the whole timeline.
      expect(tl.meta.granularity).toBe('word');
      expect(tl.meta.rejectedAyahs).toEqual([
        {
          verseKey: '36:12',
          reason: '36:12 rejected: 13 tokens in file, 14 in canonical text',
        },
      ]);
    } finally {
      unstubQfFetch();
    }
  });

  it('records a rejection reason naming both counts when a word is extra', async () => {
    const text = 'إِنَّا نَحْنُ نُحْىِ ٱلْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا۟ وَءَاثَـٰرَهُمْ ۚ وَكُلَّ شَىْءٍ أَحْصَيْنَـٰهُ فِىٓ إِمَامٍ مُّبِينٍ';
    stubQfFetch({
      '/quran/verses/uthmani': { verses: [{ verse_key: '36:12', text_uthmani: text }] },
    });
    try {
      const segs = Array.from({ length: 15 }, (_, i) => ({
        index: i,
        startSeconds: i * 0.5,
        endSeconds: i * 0.5 + 0.4,
      }));
      const tl = await buildTimeline(
        {
          range: { surah: 36, from: 12, to: 12 },
          reciterId: 'test',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        {
          granularity: 'word',
          wordTimingKind: 'measured',
          sourceChain: ['local:test:word'],
          perVerse: [{ verseKey: '36:12', startSeconds: 0, endSeconds: 8 }],
          wordSegments: { '36:12': segs },
          audioUrl: 'https://example/036.mp3',
          clipStartOffsetSeconds: 0,
          warnings: [],
        },
      );
      expect(tl.verses[0]?.words).toBeNull();
      expect(tl.meta.granularity).toBe('word');
      expect(tl.meta.rejectedAyahs).toEqual([
        {
          verseKey: '36:12',
          reason: '36:12 rejected: 15 tokens in file, 14 in canonical text',
        },
      ]);
    } finally {
      unstubQfFetch();
    }
  });
});

describe('validateTimeline', () => {
  const timelineWith = (verses: unknown[]) =>
    ({
      version: 1,
      units: { time: 'seconds' },
      meta: {
        granularity: 'word',
        sourceChain: [],
        reciterId: '7',
        surah: 1,
        versesFrom: 1,
        versesTo: 1,
        audioUrl: '',
        clipStartOffsetSeconds: 0,
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      verses,
      fade: { inSeconds: 0.25, outSeconds: 0.25 },
    }) as never;

  it('flags a non-monotonic window', () => {
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '1:1',
          ayahNumber: 1,
          startSeconds: 2,
          endSeconds: 1,
          uthmani: 'ق',
          translation: '',
        },
      ]),
    );
    expect(issues.map((i) => i.message)).toContain('non-monotonic window');
  });

  it('tolerates a 260 ms gap between verse windows (reciter 97, surah 36)', () => {
    // Live QF: 36:1 ends at 7690 ms, 36:2 starts at 7950 ms — a 260 ms gap.
    // Gaps up to 2000 ms are absorbed (normalize.ts TILE_MAX_GAP_MS); the
    // timeline must keep word granularity, not downgrade to 'estimated'.
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '36:1',
          ayahNumber: 1,
          startSeconds: 0,
          endSeconds: 4.33,
          uthmani: 'يس',
          translation: '',
          words: [{ index: 0, text: 'يس', startSeconds: 0, endSeconds: 4.33 }],
        },
        {
          verseKey: '36:2',
          ayahNumber: 2,
          startSeconds: 4.59,
          endSeconds: 9.45,
          uthmani: 'وَذِى',
          translation: '',
          words: [{ index: 0, text: 'وَذِى', startSeconds: 4.59, endSeconds: 9.45 }],
        },
      ]),
    );
    expect(issues.map((i) => i.message)).not.toContain('gap between verse windows');
    expect(issues).toEqual([]);
  });

  it('keeps word granularity across a 4560 ms inter-ayah gap (a pause, not a defect)', () => {
    // MEASURED 2026-12-31: abdul-basit-mujawwad surah 36, 36:1 ends 16210 ms
    // and 36:2 starts 19081 ms. An inter-ayah pause is a property of the
    // recording; it must not downgrade the timeline. It is reported as a
    // warning instead of an issue.
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '36:1',
          ayahNumber: 1,
          startSeconds: 0,
          endSeconds: 4.21,
          uthmani: 'يس',
          translation: '',
          words: [{ index: 0, text: 'يس', startSeconds: 0, endSeconds: 4.21 }],
        },
        {
          verseKey: '36:2',
          ayahNumber: 2,
          startSeconds: 8.77,
          endSeconds: 12.78,
          uthmani: 'وَذِى',
          translation: '',
          words: [{ index: 0, text: 'وَذِى', startSeconds: 8.77, endSeconds: 12.78 }],
        },
      ]),
    );
    expect(issues).toEqual([]);
    const tl = timelineWith([
      {
        verseKey: '36:1',
        ayahNumber: 1,
        startSeconds: 0,
        endSeconds: 4.21,
        uthmani: 'يس',
        translation: '',
        words: [{ index: 0, text: 'يس', startSeconds: 0, endSeconds: 4.21 }],
      },
      {
        verseKey: '36:2',
        ayahNumber: 2,
        startSeconds: 8.77,
        endSeconds: 12.78,
        uthmani: 'وَذِى',
        translation: '',
        words: [{ index: 0, text: 'وَذِى', startSeconds: 8.77, endSeconds: 12.78 }],
      },
    ]) as never;
    expect(timelineWarnings(tl).join(' ')).toMatch(/4560 ms gap/);
  });

  it('reports any inter-ayah gap as a warning, never as an issue', () => {
    const tl = timelineWith([
      {
        verseKey: '1:1',
        ayahNumber: 1,
        startSeconds: 0,
        endSeconds: 1,
        uthmani: 'ق',
        translation: '',
        words: [{ index: 0, text: 'ق', startSeconds: 0, endSeconds: 1 }],
      },
      {
        verseKey: '1:2',
        ayahNumber: 2,
        startSeconds: 6,
        endSeconds: 7,
        uthmani: 'ق',
        translation: '',
        words: [{ index: 0, text: 'ق', startSeconds: 6, endSeconds: 7 }],
      },
    ]) as never;
    expect(validateTimeline(tl)).toEqual([]);
    expect(timelineWarnings(tl).join(' ')).toMatch(/5000 ms gap/);
  });

  it('flags an overlap: verse 2 starting 300 ms before verse 1 ends', () => {
    // Overlaps are violations independent of the gap tolerance: a verse
    // starting before its predecessor ends is a downgrade, not an
    // absorbed gap. Contrast the 260 ms gap test above, which stays
    // word-granularity. The overlap message is what buildTimeline
    // turns into 'estimated' via validateTimeline.
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '36:1',
          ayahNumber: 1,
          startSeconds: 0,
          endSeconds: 4.33,
          uthmani: 'يس',
          translation: '',
          words: [{ index: 0, text: 'يس', startSeconds: 0, endSeconds: 4.33 }],
        },
        {
          verseKey: '36:2',
          ayahNumber: 2,
          startSeconds: 4.03,
          endSeconds: 9.45,
          uthmani: 'وَذِى',
          translation: '',
          words: [{ index: 0, text: 'وَذِى', startSeconds: 4.03, endSeconds: 9.45 }],
        },
      ]),
    );
    expect(issues.map((i) => i.message)).toContain('verse windows overlap');
    expect(issues.length).toBeGreaterThan(0);
  });

  it('keeps word granularity across a 4560 ms gap when building, and counts a 300 ms overlap as one ayah', async () => {
    stubQfFetch({
      '/quran/verses/uthmani': {
        verses: [
          { verse_key: '36:1', text_uthmani: 'يسٓ' },
          { verse_key: '36:2', text_uthmani: 'وَذِىٓ زِىٓنُ الْعَرْشِ' },
        ],
      },
    });
    const base = {
      captions: {
        uthmani: true,
        translation: { enabled: false, translationId: 85, language: 'en' },
      },
    };
    try {
      const gapped = await buildTimeline(
        { range: { surah: 36, from: 1, to: 2 }, reciterId: 'test', ...base },
        {
          granularity: 'word',
          wordTimingKind: 'derived',
          sourceChain: ['local:test:word'],
          perVerse: [
            { verseKey: '36:1', startSeconds: 0, endSeconds: 4.21 },
            { verseKey: '36:2', startSeconds: 8.77, endSeconds: 12.78 },
          ],
          wordSegments: {
            '36:1': [{ index: 0, startSeconds: 0, endSeconds: 4.21 }],
            '36:2': [
              { index: 0, startSeconds: 8.77, endSeconds: 10.5 },
              { index: 1, startSeconds: 10.5, endSeconds: 11.5 },
              { index: 2, startSeconds: 11.5, endSeconds: 12.78 },
            ],
          },
          audioUrl: 'https://example/036.mp3',
          clipStartOffsetSeconds: 0,
          warnings: [],
        },
      );
      expect(gapped.meta.granularity).toBe('word');
      expect(gapped.meta.warnings?.join(' ')).toMatch(/4560 ms gap/);

      const overlapped = await buildTimeline(
        { range: { surah: 36, from: 1, to: 2 }, reciterId: 'test', ...base },
        {
          granularity: 'word',
          wordTimingKind: 'derived',
          sourceChain: ['local:test:word'],
          perVerse: [
            { verseKey: '36:1', startSeconds: 0, endSeconds: 4.21 },
            { verseKey: '36:2', startSeconds: 3.91, endSeconds: 12.78 },
          ],
          wordSegments: {
            '36:1': [{ index: 0, startSeconds: 0, endSeconds: 4.21 }],
            '36:2': [
              { index: 0, startSeconds: 3.91, endSeconds: 10.5 },
              { index: 1, startSeconds: 10.5, endSeconds: 11.5 },
              { index: 2, startSeconds: 11.5, endSeconds: 12.78 },
            ],
          },
          audioUrl: 'https://example/036.mp3',
          clipStartOffsetSeconds: 0,
          warnings: [],
        },
      );
      // A 300 ms overlap is still a defect and is still reported, but it is
      // the offending ayah's defect, not a new granularity for the reciter:
      // granularity is the chapter's, the count is the range's.
      expect(overlapped.meta.granularity).toBe('word');
      expect(overlapped.meta.rejectedAyahs?.map((r) => r.verseKey)).toEqual(['36:2']);
      expect(overlapped.verses.find((v) => v.verseKey === '36:2')?.words ?? null).toBeNull();
    } finally {
      unstubQfFetch();
    }
  });

  it('flags a word that falls outside its verse window', () => {
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '1:1',
          ayahNumber: 1,
          startSeconds: 0,
          endSeconds: 1,
          uthmani: 'ق',
          translation: '',
          words: [{ index: 0, text: 'ق', startSeconds: 0, endSeconds: 3 }],
        },
      ]),
    );
    expect(issues.map((i) => i.message)).toContain('word outside verse window');
  });

  it('does not flag a first word segment that starts within the lead tolerance (155 ms before the verse start)', () => {
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '1:1',
          ayahNumber: 1,
          startSeconds: 1,
          endSeconds: 2,
          uthmani: 'ق',
          translation: '',
          words: [{ index: 0, text: 'ق', startSeconds: 0.845, endSeconds: 1.5 }],
        },
      ]),
    );
    expect(issues.map((i) => i.message)).not.toContain('word outside verse window');
  });

  it('flags word granularity without any word data', () => {
    const issues = validateTimeline(
      timelineWith([
        {
          verseKey: '1:1',
          ayahNumber: 1,
          startSeconds: 0,
          endSeconds: 1,
          uthmani: 'ق',
          translation: '',
        },
      ]),
    );
    expect(issues.map((i) => i.message)).toContain('word granularity without words');
  });
});

describe('buildTimeline over recorded QF fixtures', () => {
  it('resolves word-level timings and builds a timeline for Al-Fatihah ayat 1-7', async () => {
    stubQfFetch();
    try {
      const timing = await resolveTiming({ reciterId: '7', surah: 1, verses: [1, 7] });
      expect(timing.sourceChain).toEqual(['qf-v4:chapter:word']);
      expect(timing.wordSegments).not.toBeNull();
      expect(timing.audioUrl).toContain('/api/proxy?url=');
      expect(timing.warnings).toEqual([]);

      const req: TimelineRequest = {
        range: { surah: 1, from: 1, to: 7 },
        reciterId: '7',
        captions: {
          uthmani: true,
          translation: { enabled: true, translationId: 85, language: 'en' },
        },
      };
      const timeline = await buildTimeline(req, timing);
      expect(timeline.version).toBe(1);
      expect(timeline.units).toEqual({ time: 'seconds' });
      // The recorded QF fixture's word segments lead their verse start
      // within the shared lead tolerance (65-1245 ms), so the timeline
      // keeps the word granularity (finding A-2 resolved by the
      // LEAD_TOLERANCE_MS/TAIL_TOLERANCE_MS tolerance in validateTimeline).
      expect(timeline.meta.granularity).toBe('word');
      expect(timeline.meta.sourceChain).toEqual(['qf-v4:chapter:word']);
      expect(timeline.meta.reciterId).toBe('7');
      expect(timeline.meta.surah).toBe(1);
      expect(timeline.meta.versesFrom).toBe(1);
      expect(timeline.meta.versesTo).toBe(7);
      expect(timeline.verses).toHaveLength(7);
      expect(timeline.verses.map((v) => v.ayahNumber)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(timeline.verses[0]?.startSeconds).toBeCloseTo(0, 10);
      expect(timeline.verses[0]?.endSeconds).toBeCloseTo(6.09, 10);
      expect(timeline.fade).toEqual({ inSeconds: 0.25, outSeconds: 0.25 });
      expect(timeline.verses[0]?.words).not.toBeNull();
      expect(timeline.verses[0]?.words?.length).toBeGreaterThan(0);
    } finally {
      unstubQfFetch();
    }
  });

  it('keeps word granularity for reciter 97 surah 36 despite non-contiguous verse windows', async () => {
    // Recorded live 2026-12-30: 36:1 ends at 7690 ms, 36:2 starts at
    // 7950 ms (260 ms gap; also 160/10/80/130 ms at the next windows).
    // The gap check used to reject any gap over 1 ms and downgrade the
    // whole timeline to 'estimated'; within the 2000 ms tile tolerance
    // it must now keep 'word'.
    stubQfFetch({
      '/quran/verses/uthmani': QF_FIXTURES.uthmani['36'],
      '/chapter_recitations/97/36': QF_FIXTURES.recitation97_36,
    });
    try {
      const timing = await resolveTiming({ reciterId: '97', surah: 36, verses: [1, 5] });
      expect(timing.granularity).toBe('word');
      expect(timing.perVerse.map((v) => v.verseKey)).toEqual([
        '36:1',
        '36:2',
        '36:3',
        '36:4',
        '36:5',
      ]);
      const timeline = await buildTimeline(
        {
          range: { surah: 36, from: 1, to: 5 },
          reciterId: '97',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      expect(timeline.meta.granularity).toBe('word');
      expect(timeline.verses[0]?.words?.length).toBeGreaterThan(0);
    } finally {
      unstubQfFetch();
    }
  });

  it('keeps every verse text byte-for-byte', async () => {
    stubQfFetch({
      '/quran/verses/uthmani?chapter_number=1': QF_FIXTURES.uthmani['1'],
      '/quran/translations/': QF_FIXTURES.translations,
      '/quran/verses/uthmani': QF_FIXTURES.uthmani['1'],
    });
    try {
      const timeline = await buildTimeline(
        {
          range: { surah: 1, from: 1, to: 7 },
          reciterId: '7',
          captions: {
            uthmani: true,
            translation: { enabled: true, translationId: 85, language: 'en' },
          },
        },
        await resolveTiming({ reciterId: '7', surah: 1, verses: [1, 7] }),
      );
      for (const verse of timeline.verses) {
        const recorded = QF_FIXTURES.uthmani['1'].verses.find(
          (v) => v.verse_key === verse.verseKey,
        );
        expect(verse.uthmani).toBe(recorded?.text_uthmani);
      }
    } finally {
      unstubQfFetch();
    }
  });

  it('disables translations when the v4 translation rows carry no verse keys', async () => {
    stubQfFetch({
      '/quran/translations/': QF_FIXTURES.translations,
      '/quran/verses/uthmani?chapter_number=1': QF_FIXTURES.uthmani['1'],
      '/resources/chapter_reciters': QF_FIXTURES.reciters,
      '/chapter_recitations/': QF_FIXTURES.recitation,
    });
    try {
      const timeline = await buildTimeline(
        {
          range: { surah: 1, from: 1, to: 7 },
          reciterId: '7',
          captions: {
            uthmani: true,
            translation: { enabled: true, translationId: 85, language: 'en' },
          },
        },
        await resolveTiming({ reciterId: '7', surah: 1, verses: [1, 7] }),
      );
      expect(timeline.verses[0]?.translation).toBe('');
    } finally {
      unstubQfFetch();
    }
  });
});
