/**
 * `npm run timing:report -- <slug>` — prints the per-surah timing table and,
 * with `--write`, commits it to `data/reciters/<slug>/REPORT.md` (plan §D.4).
 * The report is the product's honesty: it says exactly how good each surah
 * is, including when a score is provisional because no reference exists.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scoreChapter } from './score.ts';
import type { CanonicalChapterFile, ReciterManifest } from './schema.ts';

function fmt(value: number | null | undefined, digits = 3): string {
  return value === null || value === undefined ? '—' : value.toFixed(digits);
}

export function formatReport(manifest: ReciterManifest, files: CanonicalChapterFile[]): string {
  const bySurah = new Map(files.map((f) => [f.surah, f]));
  const lines: string[] = [
    `# Timing report — ${manifest.name} (${manifest.slug})`,
    '',
    `Licence: \`${manifest.license.id}\` · source: ${manifest.license.source} · generated ${manifest.generatedAt}`,
    '',
    'STS is the Surah Timing Score (plan §D.2). A provisional STS (`*`) was',
    'computed without a boundary-accuracy reference (M3 = —): structural',
    'gates M1/M2/M4 are measured, boundary error is not claimed.',
    'M4 keeps the plan duration gate; its rate floor is 0.3 words/s (see',
    'score.ts) because slow murattal legitimately runs below 0.8.',
    '',
    '| Surah | STS | M1 coverage | M2 structural | M3 mean err (ms) | Flagged ayahs | Verdict |',
    '|---:|---:|---:|---:|---:|---:|---|',
  ];
  for (const entry of manifest.surahs) {
    const file = bySurah.get(entry.surah);
    if (!file) continue;
    const structural = scoreChapter(file);
    const verdict = file.qc.provisional ? 'REVIEW' : structural.verdict;
    lines.push(
      `| ${entry.surah} | ${fmt(file.qc.score)}${file.qc.provisional ? '*' : ''} | ${fmt(file.qc.coverage)} | ${fmt(structural.m2)} | ${fmt(file.qc.meanBoundaryErrorMs, 0)} | ${file.qc.flaggedAyahs} | ${verdict} |`,
    );
  }
  lines.push(
    '',
    `Totals: ${manifest.surahCount} surahs, ${manifest.wordCount} word timings, ` +
      `${manifest.hours ?? '?'} h of audio (hotlinked, never bundled).`,
    '',
  );
  return lines.join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith('--'));
  if (!slug) {
    console.error('usage: timing:report -- <slug> [--write] [--dir public/data/reciters]');
    process.exit(2);
  }
  const dirIdx = args.indexOf('--dir');
  const root = dirIdx >= 0 ? args[dirIdx + 1] : 'public/data/reciters';
  const slugDir = join(root, slug);
  const manifest = JSON.parse(
    readFileSync(join(slugDir, 'manifest.json'), 'utf8'),
  ) as ReciterManifest;
  const files = manifest.surahs.map(
    (s) => JSON.parse(readFileSync(join(slugDir, s.file), 'utf8')) as CanonicalChapterFile,
  );
  const report = formatReport(manifest, files);
  if (args.includes('--write')) {
    writeFileSync(join(slugDir, 'REPORT.md'), report);
    console.error(`wrote ${join(slugDir, 'REPORT.md')}`);
  }
  console.log(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
