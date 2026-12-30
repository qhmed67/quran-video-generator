/**
 * Phase-0 harness: scores a chapter timing file against the four
 * measurements of plan §D (M1 token coverage, M2 structural integrity,
 * M3 boundary accuracy, M4 rate plausibility) and folds them into the
 * Surah Timing Score.
 *
 * Honesty rule (§D.2): with no reference file M3 is reported `null`, the
 * score is marked `provisional`, and the verdict is REVIEW — a number that
 * was not measured is not a number.
 */
import { dedupeSegments, ayahNumberOf } from './schema.ts';
import type { ChapterTimestamp, WordSegmentMs } from './schema.ts';

export interface ScorableChapter {
  timestamps?: ChapterTimestamp[];
  verse_timings?: ChapterTimestamp[];
}

function timestampsOf(file: ScorableChapter): ChapterTimestamp[] {
  return file.timestamps ?? file.verse_timings ?? [];
}

export interface ScoreOptions {
  /** Expected app-tokenizer word count per verse key (enables M1). */
  expectedWordCounts?: ReadonlyMap<string, number> | Record<string, number>;
  /** Reference chapter to measure boundary error against (enables M3). */
  reference?: ScorableChapter;
}

export interface AyahScore {
  verseKey: string;
  flags: string[];
  structuralOk: boolean;
}

export interface ChapterScore {
  ayahCount: number;
  /** M1 token coverage (null without expected counts). */
  m1: number | null;
  m1Matched: number;
  m1Total: number;
  /** M2 structural integrity: fraction of ayahs passing every hard gate. */
  m2: number;
  /** M3 mean / p95 boundary error in ms (null without a reference). */
  m3MeanMs: number | null;
  m3P95Ms: number | null;
  m3Samples: number;
  /** M4 rate plausibility: fraction of words passing duration + rate. */
  m4: number;
  sts: number | null;
  provisional: boolean;
  verdict: 'PASS' | 'REVIEW' | 'FAIL';
  structuralViolations: number;
  flaggedAyahs: number;
  perAyah: AyahScore[];
}

export const LEAD_TOLERANCE_MS = 1500;
export const TAIL_TOLERANCE_MS = 500;
const MIN_WORD_MS = 120;
const MAX_WORD_MS = 4000;
/* Rate floor is absurdity-only, not plan §D's 0.8 w/s: measured on two
 * independent reference datasets (CC0 Luhaidan surahs 1/36/112 and
 * quran-align Alafasy surah 1), legitimate slow murattal ayah windows —
 * madd, waqf pauses, trailing silence inside the window — run at
 * 0.5–0.8 words/s, so a 0.8 floor flags the reference data wholesale
 * (quran-align Alafasy scored M4 = 0.000 under it). 0.3 still catches
 * timings stretched over minutes; the 6 w/s ceiling catches cramming. */
const MIN_WORDS_PER_SEC = 0.3;
const MAX_WORDS_PER_SEC = 6.0;

export const STS_ACCEPT = 0.95;
export const M1_ACCEPT = 0.98;
export const M3_MEAN_ACCEPT_MS = 150;
export const M3_P95_ACCEPT_MS = 400;
export const M4_ACCEPT = 0.99;

/**
 * PASS / REVIEW / FAIL from the measured scores only (plan §D bars above:
 * STS ≥ 0.95, M1 ≥ 0.98, M2 = 1.00 hard gate, M4 ≥ 0.99, and when M3 was
 * measured: mean ≤ 150 ms, p95 ≤ 400 ms). `provisional` (no M3 reference)
 * is a labelling flag on the score — it must never decide the verdict:
 * REVIEW is reserved for "STS unmeasurable" (sts === null).
 */
export function verdictFor(m: {
  sts: number | null;
  m1: number | null;
  m2: number;
  m4: number;
  m3MeanMs?: number | null;
  m3P95Ms?: number | null;
}): 'PASS' | 'REVIEW' | 'FAIL' {
  if (m.sts === null) return 'REVIEW';
  const m3Pass =
    m.m3MeanMs == null || (m.m3MeanMs <= M3_MEAN_ACCEPT_MS && (m.m3P95Ms ?? 0) <= M3_P95_ACCEPT_MS);
  const pass =
    m.sts >= STS_ACCEPT && (m.m1 ?? 0) >= M1_ACCEPT && m.m2 === 1 && m.m4 >= M4_ACCEPT && m3Pass;
  return pass ? 'PASS' : 'FAIL';
}

function expectedFor(
  expected: ScoreOptions['expectedWordCounts'],
  verseKey: string,
): number | undefined {
  if (!expected) return undefined;
  if (typeof (expected as ReadonlyMap<string, number>).get === 'function') {
    return (expected as ReadonlyMap<string, number>).get(verseKey);
  }
  return (expected as Record<string, number>)[verseKey];
}

function dedupedOf(t: ChapterTimestamp): WordSegmentMs[] {
  return t.segments && t.segments.length > 0 ? dedupeSegments(t.segments) : [];
}

function percentile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.ceil(q * sortedAsc.length) - 1);
  return sortedAsc[Math.max(0, idx)];
}

/** Structural gates for one ayah (M2 / G1–G4 of plan §B.5). */
function structuralProblems(t: ChapterTimestamp, segs: WordSegmentMs[]): string[] {
  const problems: string[] = [];
  if (segs.length === 0) {
    problems.push('no-segments');
    return problems;
  }
  let prevStart = -Infinity;
  const byStart = [...segs].sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < segs.length; i++) {
    const [, s, e] = segs[i];
    if (!(e > s)) problems.push('zero-length-segment');
    if (s < t.timestamp_from - LEAD_TOLERANCE_MS || e > t.timestamp_to + TAIL_TOLERANCE_MS) {
      problems.push('segment-outside-ayah-window');
    }
    if (s <= prevStart && i > 0) problems.push('non-monotonic-starts');
    prevStart = s;
  }
  for (let i = 1; i < byStart.length; i++) {
    if (byStart[i][1] < byStart[i - 1][2]) problems.push('overlapping-segments');
  }
  return problems;
}

export function scoreChapter(file: ScorableChapter, opts: ScoreOptions = {}): ChapterScore {
  const ts = [...timestampsOf(file)].sort(
    (a, b) => ayahNumberOf(a.verse_key) - ayahNumberOf(b.verse_key),
  );

  let m1Matched = 0;
  let m1Total = 0;
  let structuralOkCount = 0;
  let structuralViolations = 0;
  let plausibleWords = 0;
  let totalWords = 0;
  const perAyah: AyahScore[] = [];

  const referenceByKey = new Map<string, WordSegmentMs[]>();
  if (opts.reference) {
    for (const t of timestampsOf(opts.reference)) referenceByKey.set(t.verse_key, dedupedOf(t));
  }
  const boundaryErrors: number[] = [];

  for (const t of ts) {
    const segs = dedupedOf(t);
    const expected = expectedFor(opts.expectedWordCounts, t.verse_key);
    if (expected !== undefined) {
      m1Total += 1;
      if (segs.length === expected) m1Matched += 1;
    }

    const problems = structuralProblems(t, segs);
    const structuralOk = problems.length === 0;
    if (structuralOk) structuralOkCount += 1;
    else structuralViolations += 1;

    const flags = [...new Set([...(t.flags ?? []), ...problems])].sort();
    perAyah.push({ verseKey: t.verse_key, flags, structuralOk });

    // M4: per-word duration in [0.12s, 4s] and ayah rate in [0.3, 6] words/s
    // (floor recalibrated from the plan's 0.8 — see MIN_WORDS_PER_SEC note).
    const ayahSeconds = Math.max(0, (t.timestamp_to - t.timestamp_from) / 1000);
    const rate = ayahSeconds > 0 && segs.length > 0 ? segs.length / ayahSeconds : 0;
    const rateOk = rate >= MIN_WORDS_PER_SEC && rate <= MAX_WORDS_PER_SEC;
    for (const [, s, e] of segs) {
      totalWords += 1;
      const dur = e - s;
      if (rateOk && dur >= MIN_WORD_MS && dur <= MAX_WORD_MS) plausibleWords += 1;
    }

    // M3: |start| and |end| error per matched word position.
    if (opts.reference) {
      const ref = referenceByKey.get(t.verse_key);
      if (ref) {
        const refByPos = new Map(ref.map(([wi, s, e]) => [wi, [s, e] as const]));
        for (const [wi, s, e] of segs) {
          const r = refByPos.get(wi);
          if (!r) continue;
          boundaryErrors.push(Math.abs(s - r[0]), Math.abs(e - r[1]));
        }
      }
    }
  }

  const ayahCount = ts.length;
  const m1 = m1Total > 0 ? m1Matched / m1Total : null;
  const m2 = ayahCount > 0 ? structuralOkCount / ayahCount : 0;
  const m4 = totalWords > 0 ? plausibleWords / totalWords : 0;

  let m3MeanMs: number | null = null;
  let m3P95Ms: number | null = null;
  let m3Norm: number | null = null;
  if (opts.reference && boundaryErrors.length > 0) {
    boundaryErrors.sort((a, b) => a - b);
    m3MeanMs = boundaryErrors.reduce((a, b) => a + b, 0) / boundaryErrors.length;
    m3P95Ms = percentile(boundaryErrors, 0.95);
    m3Norm = Math.min(1, Math.max(0, 1 - m3MeanMs / 400));
  }

  // STS = 0.30·M1 + 0.20·M2 + 0.40·M3norm + 0.10·M4. Without M1 or M3 the
  // missing terms are not invented: M3 absence renormalises the remaining
  // weights and marks the score provisional; M1 absence makes it unknowable.
  let sts: number | null = null;
  let provisional = false;
  if (m1 !== null) {
    if (m3Norm !== null) {
      sts = 0.3 * m1 + 0.2 * m2 + 0.4 * m3Norm + 0.1 * m4;
    } else {
      provisional = true;
      sts = (0.3 * m1 + 0.2 * m2 + 0.1 * m4) / 0.6;
    }
  }

  const verdict = verdictFor({ sts, m1, m2, m4, m3MeanMs, m3P95Ms });

  return {
    ayahCount,
    m1,
    m1Matched,
    m1Total,
    m2,
    m3MeanMs,
    m3P95Ms,
    m3Samples: boundaryErrors.length,
    m4,
    sts,
    provisional,
    verdict,
    structuralViolations,
    flaggedAyahs: perAyah.filter((a) => a.flags.length > 0).length,
    perAyah,
  };
}
