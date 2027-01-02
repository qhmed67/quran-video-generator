import { describe, expect, it } from 'vitest';
import { normalizeChapter } from './normalize.ts';
import { scoreChapter, verdictFor } from './score.ts';
import type { CanonicalChapterFile, ExternalChapterFile } from './schema.ts';

const META = {
  reciter: {
    slug: 'test-reciter',
    name: 'Test Reciter',
    mp3quranId: 1,
    style: 'murattal',
    qiraa: 'hafs',
  },
  license: { id: 'CC0-1.0', attribution: null, source: 'test', retrievedAt: '2026-12-30' },
  provenance: {
    method: 'external',
    tool: null,
    version: null,
    generatedAt: null,
    alignerConfidence: null,
  },
  audio: { url: 'https://example.test/001.mp3', sha256: 'abc', durationMs: 20000, bytes: null },
};

function chapter(verseTimings: ExternalChapterFile['verse_timings']): ExternalChapterFile {
  return { surah: 1, audio_url: META.audio.url, verse_timings: verseTimings };
}

describe('normalizeChapter', () => {
  it('tiles windows, dedupes repeats and clamps segments into the window', () => {
    const out = normalizeChapter(
      chapter([
        {
          verse_key: '1:1',
          timestamp_from: 1000,
          timestamp_to: 5000,
          segments: [
            [1, 900, 2000],
            [2, 2000, 3000],
            [2, 3100, 3500],
          ],
        },
        {
          verse_key: '1:2',
          timestamp_from: 5800,
          timestamp_to: 9000,
          segments: [
            [1, 5900, 7000],
            [2, 7000, 9500],
          ],
        },
      ]),
      META,
    );
    // 800 ms gap absorbed into verse 1.
    expect(out.timestamps[1].timestamp_from).toBe(5000);
    // Repeat of word 2 collapsed to first-start / last-end and flagged.
    expect(out.timestamps[0].segments).toEqual([
      [1, 1000, 2000],
      [2, 2000, 3500],
    ]);
    expect(out.timestamps[0].flags).toContain('repeated');
    // Segment end clamped to the verse window.
    expect(out.timestamps[1].segments).toEqual([
      [1, 5900, 7000],
      [2, 7000, 9000],
    ]);
    expect(out.audio_url).toBe(META.audio.url);
    expect(out.schema).toBe('qvg.timing.v1');
  });

  it('preserves verbatim upstream flags in upstreamFlags (P0.4)', () => {
    const out = normalizeChapter(
      chapter([
        {
          verse_key: '1:1',
          timestamp_from: 1000,
          timestamp_to: 5000,
          segments: [[1, 1000, 2000]],
        },
      ]),
      {
        ...META,
        flagsByVerse: { '1:1': ['upstream_flag'] },
        upstreamFlagsByVerse: { '1:1': ['aligner unsure', 'the two AIs disagree'] },
      },
    );
    expect(out.timestamps[0].flags).toContain('upstream_flag');
    expect(out.timestamps[0].upstreamFlags).toEqual(['aligner unsure', 'the two AIs disagree']);
    const twice = normalizeChapter(out, META);
    expect(twice.timestamps[0].upstreamFlags).toEqual(out.timestamps[0].upstreamFlags);
  });

  it('is idempotent', () => {
    const once = normalizeChapter(
      chapter([
        {
          verse_key: '1:1',
          timestamp_from: 1000,
          timestamp_to: 5000,
          segments: [
            [1, 900, 2000],
            [2, 2000, 2000],
            [2, 2100, 3500],
            [3, 3400, 6000],
          ],
        },
        {
          verse_key: '1:2',
          timestamp_from: 8000,
          timestamp_to: 12000,
          segments: [[1, 8100, 9000]],
        },
      ]),
      META,
    );
    const twice = normalizeChapter(once, META);
    expect(twice.timestamps).toEqual(once.timestamps);
    expect(twice.qc.structuralViolations).toBe(once.qc.structuralViolations);
  });
});

describe('scoreChapter', () => {
  const clean = chapter([
    {
      verse_key: '1:1',
      timestamp_from: 1000,
      timestamp_to: 3000,
      segments: [
        [1, 1000, 2000],
        [2, 2000, 3000],
      ],
    },
    {
      verse_key: '1:2',
      timestamp_from: 3000,
      timestamp_to: 5000,
      segments: [
        [1, 3000, 4000],
        [2, 4000, 5000],
      ],
    },
  ]);

  it('scores a clean file with known counts', () => {
    const s = scoreChapter(clean, { expectedWordCounts: { '1:1': 2, '1:2': 2 } });
    expect(s.m1).toBe(1);
    expect(s.m1Matched).toBe(2);
    expect(s.m2).toBe(1);
    expect(s.m4).toBe(1);
    // No reference: M3 is null and the score is provisional. Provisional is
    // a label only (P0.3) — the verdict comes from the bars, all met here.
    expect(s.m3MeanMs).toBeNull();
    expect(s.provisional).toBe(true);
    expect(s.verdict).toBe('PASS');
    expect(s.sts).toBeCloseTo(1, 10);
  });

  it('measures boundary error against an identical reference as 0', () => {
    const s = scoreChapter(clean, {
      expectedWordCounts: { '1:1': 2, '1:2': 2 },
      reference: clean,
    });
    expect(s.m3MeanMs).toBe(0);
    expect(s.m3P95Ms).toBe(0);
    expect(s.m3Samples).toBe(8);
    expect(s.provisional).toBe(false);
    expect(s.verdict).toBe('PASS');
  });

  it('measures a shifted reference', () => {
    const shifted: ExternalChapterFile = {
      surah: 1,
      audio_url: META.audio.url,
      verse_timings: clean.verse_timings.map((t) => ({
        ...t,
        segments:
          t.segments?.map(([wi, a, b]) => [wi, a + 100, b + 100] as [number, number, number]) ??
          null,
      })),
    };
    const s = scoreChapter(clean, {
      expectedWordCounts: { '1:1': 2, '1:2': 2 },
      reference: shifted,
    });
    expect(s.m3MeanMs).toBe(100);
    expect(s.sts).toBeCloseTo(0.3 + 0.2 + 0.4 * 0.75 + 0.1, 10);
  });

  it('M3 rises by ~500 ms when every boundary is shifted by 500 ms (Phase 3 red-first)', () => {
    // RED FIRST for the Phase 3 alignment bake-off: the scorer must
    // detect a uniformly bad alignment. If shifting every candidate
    // boundary by +500 ms does not move M3 by ~500 ms, the scorer is
    // not measuring boundary error and Phase 3 numbers are worthless.
    const shifted = clean.verse_timings.map((t) => ({
      ...t,
      segments:
        t.segments?.map(([wi, a, b]) => [wi, a + 500, b + 500] as [number, number, number]) ?? null,
    }));
    const bad: ExternalChapterFile = {
      surah: 1,
      audio_url: META.audio.url,
      verse_timings: shifted,
    };
    const s = scoreChapter(bad, {
      expectedWordCounts: { '1:1': 2, '1:2': 2 },
      reference: clean,
    });
    // Baseline: identical reference scores 0 (previous test).
    // Shifting every start AND end by 500 ms must give mean ~500 ms.
    expect(s.m3MeanMs).toBeCloseTo(500, 0);
    expect(s.m3P95Ms).toBe(500);
    // A 500 ms mean is far over the 150 ms accept bar: FAIL, not a pass.
    expect(s.verdict).toBe('FAIL');
    expect(s.reasons.some((r) => r.startsWith('M3 mean 500'))).toBe(true);
  });

  it('fails structural gates for zero-length and overlapping segments', () => {
    const bad = chapter([
      {
        verse_key: '1:1',
        timestamp_from: 0,
        timestamp_to: 4000,
        segments: [
          [1, 0, 0],
          [2, 1000, 2500],
          [3, 2000, 3000],
        ],
      },
    ]);
    const s = scoreChapter(bad, { expectedWordCounts: { '1:1': 3 } });
    expect(s.m2).toBe(0);
    expect(s.structuralViolations).toBe(1);
    expect(s.perAyah[0].flags).toContain('zero-length-segment');
    expect(s.perAyah[0].flags).toContain('overlapping-segments');
  });

  it('counts token mismatches in M1 even when repeats dedupe to a match', () => {
    const repeated = chapter([
      {
        verse_key: '36:1',
        timestamp_from: 4000,
        timestamp_to: 10000,
        segments: [
          [1, 4000, 5000],
          [1, 5200, 6000],
        ],
      },
    ]);
    const s = scoreChapter(repeated, { expectedWordCounts: { '36:1': 1 } });
    expect(s.m1).toBe(1);
    expect(s.m1Matched).toBe(1);
  });

  it('keeps a canonical file scorable after normalisation', () => {
    const canonical: CanonicalChapterFile = normalizeChapter(clean, META);
    const s = scoreChapter(canonical, { expectedWordCounts: { '1:1': 2, '1:2': 2 } });
    expect(s.m2).toBe(1);
    // Bars all met; provisional (no reference) does not block PASS (P0.3).
    expect(s.verdict).toBe('PASS');
  });

  it('returns FAIL when a bar is missed (P0.3)', () => {
    const longWord = chapter([
      {
        verse_key: '1:1',
        timestamp_from: 0,
        timestamp_to: 6000,
        segments: [
          [1, 0, 5000],
          [2, 5000, 6000],
        ],
      },
    ]);
    const s = scoreChapter(longWord, { expectedWordCounts: { '1:1': 2 } });
    expect(s.m4).toBe(0.5); // 5s word exceeds the 4s duration gate
    expect(s.verdict).toBe('FAIL');
  });
});

describe('verdictFor (P0.3)', () => {
  it('is REVIEW only when STS is unmeasurable', () => {
    expect(verdictFor({ sts: null, m1: null, m2: 1, m4: 1 })).toBe('REVIEW');
  });

  it('passes at the bars and fails below any one of them', () => {
    const base = { sts: 0.99, m1: 1, m2: 1, m4: 1 };
    expect(verdictFor(base)).toBe('PASS');
    expect(verdictFor({ ...base, sts: 0.94 })).toBe('FAIL');
    expect(verdictFor({ ...base, m1: 0.97 })).toBe('FAIL');
    expect(verdictFor({ ...base, m2: 0.99 })).toBe('FAIL');
    // M4 bar is 0.95 (measured median 0.980 across 114 surahs): 0.98 passes.
    expect(verdictFor({ ...base, m4: 0.98 })).toBe('PASS');
    expect(verdictFor({ ...base, m4: 0.94 })).toBe('FAIL');
    expect(verdictFor({ ...base, m3MeanMs: 200, m3P95Ms: 300 })).toBe('FAIL');
  });

  it('passes a chapter at M4 0.98 with no other failure, and fails a 0.05 s word with a duration-gate reason', () => {
    const manyWords: [number, number, number][] = [];
    for (let i = 0; i < 100; i++) {
      manyWords.push([i + 1, i * 1000, i * 1000 + (i === 0 || i === 1 ? 50 : 1000)]);
    }
    const nearBar = chapter([
      { verse_key: '1:1', timestamp_from: 0, timestamp_to: 100000, segments: manyWords },
    ]);
    const s = scoreChapter(nearBar, { expectedWordCounts: { '1:1': 100 } });
    expect(s.m4).toBe(0.98);
    expect(s.verdict).toBe('PASS');
    expect(s.reasons).toEqual([]);

    const tinyWord = chapter([
      {
        verse_key: '1:1',
        timestamp_from: 0,
        timestamp_to: 2000,
        segments: [
          [1, 0, 50],
          [2, 50, 2000],
        ],
      },
    ]);
    const t = scoreChapter(tinyWord, { expectedWordCounts: { '1:1': 2 } });
    expect(t.verdict).toBe('FAIL');
    expect(t.reasons.join(' ')).toMatch(/outside 0\.12-4 s/);
  });
});
