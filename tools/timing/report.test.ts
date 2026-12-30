import { describe, expect, it } from 'vitest';
import { formatReport } from './report.ts';
import type { CanonicalChapterFile, ReciterManifest } from './schema.ts';

function chapterFile(
  surah: number,
  timestamps: CanonicalChapterFile['timestamps'],
  qc: Partial<CanonicalChapterFile['qc']>,
): CanonicalChapterFile {
  return {
    schema: 'qvg.timing.v1',
    reciter: { slug: 'test', name: 'Test', mp3quranId: null, style: 'murattal', qiraa: 'hafs' },
    surah,
    audio: { url: 'https://example.test/x.mp3', sha256: null, durationMs: null, bytes: null },
    license: { id: 'CC0-1.0', attribution: null, source: 'test', retrievedAt: '2026-12-30' },
    provenance: {
      method: 'external',
      tool: null,
      version: null,
      generatedAt: null,
      alignerConfidence: null,
    },
    audio_url: 'https://example.test/x.mp3',
    timestamps,
    qc: {
      score: 1,
      provisional: true,
      coverage: 1,
      meanBoundaryErrorMs: null,
      p95BoundaryErrorMs: null,
      structuralViolations: 0,
      flaggedAyahs: 0,
      ...qc,
    },
  };
}

describe('formatReport verdicts (P0.3)', () => {
  it('shows a PASS and a FAIL row from the same run, even when provisional', () => {
    const pass = chapterFile(
      1,
      [
        {
          verse_key: '1:1',
          timestamp_from: 0,
          timestamp_to: 2000,
          segments: [
            [1, 0, 1000],
            [2, 1000, 2000],
          ],
          flags: [],
        },
      ],
      { score: 1, coverage: 1 },
    );
    const fail = chapterFile(
      2,
      [
        {
          verse_key: '2:1',
          timestamp_from: 0,
          timestamp_to: 6000,
          segments: [
            [1, 0, 5000],
            [2, 5000, 6000],
          ],
          flags: [],
        },
      ],
      // Provisional STS computed from the same renormalised formula; the
      // 5s word makes M4 = 0.5, which misses the 0.99 bar -> FAIL.
      { score: 0.9583, coverage: 1 },
    );
    const manifest = {
      slug: 'test',
      name: 'Test',
      surahCount: 2,
      wordCount: 4,
      hours: 0.01,
      generatedAt: '2026-12-30',
      license: { id: 'CC0-1.0', attribution: null, source: 'test', retrievedAt: '2026-12-30' },
      surahs: [
        { surah: 1, ayahs: 1, words: 2, score: 1, file: 'chapter/001.json' },
        { surah: 2, ayahs: 1, words: 2, score: 0.9583, file: 'chapter/002.json' },
      ],
    } as unknown as ReciterManifest;

    const out = formatReport(manifest, [pass, fail]);
    expect(out).toMatch(/\| 1 \| 1\.000\* \| 1\.000 \| 1\.000 \| — \| 0 \| PASS \| — \|/);
    // Every FAIL row carries a non-empty Reasons entry naming the failing bar.
    expect(out).toMatch(
      /\| 2 \| 0\.958\* \| 1\.000 \| 1\.000 \| — \| 0 \| FAIL \| M4 0\.500 \(1\/2 words outside 0\.12-4 s\) \|/,
    );
    // Thresholds are written next to the numbers they came from.
    expect(out).toContain('PASS = STS ≥ 0.95, M1 ≥ 0.98, M2 = 1.00, M4 ≥ 0.95');
  });
});
