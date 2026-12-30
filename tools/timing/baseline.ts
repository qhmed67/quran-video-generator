/**
 * Phase-0 external baseline (plan §0.3): score one surah from each of
 * quran-align's 12 CC-BY reciter files with the same harness, so a
 * downloaded file and a computed file are held to the same bar.
 *
 * quran-align segments are `[zeroBasedIndex, wordPosition, startMs, endMs]`
 * relative to their ayah; they become a chapter whose ayah window spans the
 * first segment start to the last segment end.
 *
 * Usage:
 *   node --experimental-strip-types tools/timing/baseline.ts <quran-align-data-dir> [--write]
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scoreChapter } from './score.ts';
import { appWordCount } from './schema.ts';
import type { ChapterTimestamp } from './schema.ts';

interface QuranAlignEntry {
  surah: number;
  ayah: number;
  segments: [number, number, number, number][];
}

function toChapter(entries: QuranAlignEntry[], surah: number): { timestamps: ChapterTimestamp[] } {
  return {
    timestamps: entries
      .filter((e) => e.surah === surah)
      .sort((a, b) => a.ayah - b.ayah)
      .map((e) => ({
        verse_key: `${e.surah}:${e.ayah}`,
        timestamp_from: Math.min(...e.segments.map((s) => s[2])),
        timestamp_to: Math.max(...e.segments.map((s) => s[3])),
        segments: e.segments.map((s) => [s[1], s[2], s[3]] as [number, number, number]),
      })),
  };
}

export function formatBaseline(
  rows: {
    reciter: string;
    ayahs: number;
    m1: number | null;
    m2: number;
    m4: number;
    sts: number | null;
  }[],
  skipped: string[] = [],
): string {
  const lines = [
    '# Timing baseline — quran-align (CC-BY-4.0), surah 1',
    '',
    'Scored with `tools/timing/score.ts` (provisional STS, no boundary',
    'reference; M3 not claimed). Source: cpfair/quran-align release',
    '2016-11-24. M4 rates the ayah window spanned by its own segments.',
    '',
    '| Reciter | Ayahs | M1 | M2 | M4 | STS* |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const r of rows) {
    lines.push(
      `| ${r.reciter} | ${r.ayahs} | ${r.m1?.toFixed(3) ?? '—'} | ${r.m2.toFixed(3)} | ${r.m4.toFixed(3)} | ${r.sts?.toFixed(3) ?? '—'} |`,
    );
  }
  for (const name of skipped) {
    lines.push('', `Skipped (unparseable upstream file): ${name}`);
  }
  lines.push('');
  return lines.join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith('--'));
  if (!dir) {
    console.error('usage: baseline.ts <quran-align-data-dir> [--write]');
    process.exit(2);
  }
  const surah = 1;
  const uthmani = JSON.parse(
    readFileSync(join(process.cwd(), 'tests/fixtures/qf/uthmani-1.json'), 'utf8'),
  ) as { verses: { verse_key: string; text_uthmani: string }[] };
  const expected = new Map(uthmani.verses.map((v) => [v.verse_key, appWordCount(v.text_uthmani)]));

  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const skipped: string[] = [];
  const rows = files.flatMap((file) => {
    let entries: QuranAlignEntry[];
    try {
      const parsed = JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown;
      if (!Array.isArray(parsed)) throw new Error('not an array');
      entries = parsed as QuranAlignEntry[];
    } catch {
      // The Sudais file in the 2016 release is a crash dump, not JSON.
      skipped.push(file);
      return [];
    }
    const chapter = toChapter(entries, surah);
    const score = scoreChapter(chapter, { expectedWordCounts: expected });
    return [
      {
        reciter: file.replace(/\.json$/, ''),
        ayahs: score.ayahCount,
        m1: score.m1,
        m2: score.m2,
        m4: score.m4,
        sts: score.sts,
      },
    ];
  });
  const out = formatBaseline(rows, skipped);
  if (args.includes('--write')) {
    writeFileSync(join(process.cwd(), 'docs/timing-baseline.md'), out);
    console.error('wrote docs/timing-baseline.md');
  }
  console.log(out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
