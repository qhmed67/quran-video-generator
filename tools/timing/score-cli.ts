/**
 * Phase 3 — score a candidate alignment chapter file against the CC0
 * Luhaidan ground truth with the EXISTING harness (score.ts).
 *
 * No second scorer lives here: this is a thin CLI over scoreChapter,
 * plus the expected-word-count derivation the ingest tool already
 * uses. Writes one JSON score file (and prints a one-line summary).
 *
 * Usage:
 *   node --experimental-strip-types tools/timing/score-cli.ts \
 *     --candidate <file.json> --reference <file.json> \
 *     [--uthmani <file.json>] [--out <score.json>] [--label <name>]
 *
 * --reference / --candidate accept either a canonical qvg.timing.v1
 * file (timestamps) or an external { verse_timings } file.
 * --uthmani, when given, is a QF uthmani response
 * ({ verses: [{ verse_key, text_uthmani }] }) and enables M1 via the
 * app word count. Without it M1 is null and STS is unmeasurable —
 * reported as such, never invented.
 *
 * Exit code: 0 when scored, 1 on bad input. The score itself is data,
 * not a pass/fail of the process.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { appWordCount } from './schema.ts';
import { scoreChapter } from './score.ts';
import type { CanonicalChapterFile, ExternalChapterFile } from './schema.ts';

type Scorable = CanonicalChapterFile | ExternalChapterFile;

function timestampsOf(file: Scorable) {
  return 'timestamps' in file ? file.timestamps : file.verse_timings;
}

function loadChapter(path: string): Scorable {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as Scorable;
  if (!Array.isArray(timestampsOf(parsed))) {
    throw new Error(`${path}: no timestamps / verse_timings array`);
  }
  return parsed;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main(): number {
  const candidatePath = arg('candidate');
  const referencePath = arg('reference');
  if (!candidatePath || !referencePath) {
    console.error(
      'usage: score-cli.ts --candidate <file.json> --reference <file.json> ' +
        '[--uthmani <file.json>] [--out <score.json>] [--label <name>]',
    );
    return 1;
  }
  const candidate = loadChapter(candidatePath);
  const reference = loadChapter(referencePath);

  let expectedWordCounts: Record<string, number> | undefined;
  const uthmaniPath = arg('uthmani');
  if (uthmaniPath) {
    const uthmani = JSON.parse(readFileSync(uthmaniPath, 'utf8')) as {
      verses: { verse_key: string; text_uthmani: string }[];
    };
    expectedWordCounts = {};
    for (const v of uthmani.verses) {
      expectedWordCounts[v.verse_key] = appWordCount(v.text_uthmani);
    }
  }

  const score = scoreChapter(candidate, {
    reference,
    ...(expectedWordCounts ? { expectedWordCounts } : {}),
  });

  const wordsSegmented = timestampsOf(candidate).reduce(
    (n, t) => n + (t.segments?.length ?? 0),
    0,
  );
  const referenceWords = timestampsOf(reference).reduce(
    (n, t) => n + (t.segments?.length ?? 0),
    0,
  );

  const out = {
    candidate: candidatePath,
    reference: referencePath,
    label: arg('label') ?? null,
    scoredAt: new Date().toISOString(),
    ayahCount: score.ayahCount,
    m1: score.m1,
    m2: score.m2,
    m3MeanMs: score.m3MeanMs,
    m3P95Ms: score.m3P95Ms,
    m3Samples: score.m3Samples,
    m4: score.m4,
    sts: score.sts,
    provisional: score.provisional,
    verdict: score.verdict,
    reasons: score.reasons,
    structuralViolations: score.structuralViolations,
    flaggedAyahs: score.flaggedAyahs,
    wordsSegmented,
    referenceWords,
    pctWordsSegmented: referenceWords > 0 ? wordsSegmented / referenceWords : null,
    ayahsM2Pass: score.perAyah.filter((a) => a.structuralOk).length,
  };

  const outPath = arg('out');
  if (outPath) writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
  console.log(
    `${arg('label') ?? candidatePath}: M3 mean ${score.m3MeanMs ?? 'null'} ms, ` +
      `p95 ${score.m3P95Ms ?? 'null'} ms, M1 ${score.m1 ?? 'null'}, ` +
      `M2 ${score.m2.toFixed(3)}, M4 ${score.m4.toFixed(3)}, ` +
      `STS ${score.sts ?? 'null'}, verdict ${score.verdict}`,
  );
  return 0;
}

process.exit(main());
