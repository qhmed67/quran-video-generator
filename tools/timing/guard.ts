/**
 * Ship guard — the hard gate on wrong text (Phase 3, data-only).
 *
 * A chapter ships only if EVERY ayah passes both:
 *   1. M1 exact: the deduped segment count equals the canonical Uthmani
 *      token count for that ayah (computed with the app's own tokenizer,
 *      `appWordCount`). M1 = 1.0 by construction, not the 0.98 verdict bar.
 *   2. M2 = 1.0: the ayah passes every structural gate (non-empty, positive
 *      length, inside the ayah window, monotonic starts, no overlaps).
 *
 * Violating ayahs are rejected outright. The guard never repairs: it does
 * not edit text, drop words, or re-time segments. Callers drop the rejected
 * ayah from the file and mark it in `rejectedAyahs` — the shipped text is
 * always the canonical Uthmani text fetched from the API, never a repair.
 *
 * This is stricter than `scoreChapter`'s verdict bars (M1 ≥ 0.98, M2 = 1.0):
 * scoring rates quality, this gates whether the file may ship at all.
 * `scoreChapter` still runs after the guard for the QC block.
 */
import { scoreChapter } from './score.ts';
import { dedupeSegments, ayahNumberOf } from './schema.ts';
import type { ChapterTimestamp } from './schema.ts';

export type GuardViolationKind = 'token-count' | 'structural' | 'no-expectation';

export interface GuardViolation {
  verseKey: string;
  kind: GuardViolationKind;
  /** Observed segment count (after dedupe), when applicable. */
  segmentCount?: number;
  /** Canonical Uthmani token count, when an expectation exists. */
  expectedCount?: number;
  /** Structural problems, when kind is 'structural'. */
  problems?: string[];
}

export type GuardInput =
  | { timestamps: ChapterTimestamp[] }
  | { verse_timings: ChapterTimestamp[] };

function timestampsOf(file: GuardInput): ChapterTimestamp[] {
  return 'timestamps' in file ? file.timestamps : file.verse_timings;
}

function expectedFor(
  expected: ReadonlyMap<string, number> | Record<string, number>,
  verseKey: string,
): number | undefined {
  if (typeof (expected as ReadonlyMap<string, number>).get === 'function') {
    return (expected as ReadonlyMap<string, number>).get(verseKey);
  }
  return (expected as Record<string, number>)[verseKey];
}

/**
 * Every ayah that must not ship, in surah order. Empty when the chapter
 * is shipable as-is. M2 is measured through `scoreChapter`'s per-ayah
 * structural gates, not a second implementation.
 */
export function findGuardViolations(
  file: GuardInput,
  expectedWordCounts: ReadonlyMap<string, number> | Record<string, number>,
): GuardViolation[] {
  const violations: GuardViolation[] = [];
  const ts = [...timestampsOf(file)].sort((a, b) => ayahNumberOf(a.verse_key) - ayahNumberOf(b.verse_key));
  const score = scoreChapter(
    { timestamps: ts },
    { expectedWordCounts },
  );
  const structuralByKey = new Map(score.perAyah.map((a) => [a.verseKey, a]));

  for (const t of ts) {
    const expected = expectedFor(expectedWordCounts, t.verse_key);
    if (expected === undefined) {
      violations.push({ verseKey: t.verse_key, kind: 'no-expectation' });
      continue;
    }
    const segmentCount = t.segments && t.segments.length > 0 ? dedupeSegments(t.segments).length : 0;
    if (segmentCount !== expected) {
      violations.push({
        verseKey: t.verse_key,
        kind: 'token-count',
        segmentCount,
        expectedCount: expected,
      });
      continue;
    }
    const ayah = structuralByKey.get(t.verse_key);
    if (ayah && !ayah.structuralOk) {
      violations.push({
        verseKey: t.verse_key,
        kind: 'structural',
        segmentCount,
        expectedCount: expected,
        problems: ayah.flags.filter((f) => f !== 'needs_review'),
      });
    }
  }
  return violations;
}

export function guardViolations(
  file: GuardInput,
  expectedWordCounts: ReadonlyMap<string, number> | Record<string, number>,
): GuardViolation[] {
  return findGuardViolations(file, expectedWordCounts);
}

/** Throws (naming every violating ayah) unless the chapter is shipable. */
export function assertShipable(
  file: GuardInput,
  expectedWordCounts: ReadonlyMap<string, number> | Record<string, number>,
): void {
  const violations = findGuardViolations(file, expectedWordCounts);
  if (violations.length > 0) {
    const detail = violations
      .map((v) =>
        v.kind === 'token-count'
          ? `${v.verseKey} (segment count ${v.segmentCount} ≠ canonical ${v.expectedCount})`
          : v.kind === 'no-expectation'
            ? `${v.verseKey} (no canonical expectation)`
            : `${v.verseKey} (structural: ${(v.problems ?? []).join(', ') || 'unknown'})`,
      )
      .join('; ');
    throw new Error(
      `ship guard rejected chapter: ${violations.length} ayah(s) fail M1-exact/M2 — ${detail}. ` +
        'Rejected ayahs are dropped, never repaired by editing text.',
    );
  }
}

/**
 * Split a chapter into the ayahs that pass the guard and the rejected ones.
 * The input is not mutated. Rejected ayahs are reported, not repaired.
 * @deprecated use applyGuard for ingest: dropping an ayah leaves a hole
 * in the timeline; degrading it to ayah-level timing keeps its window.
 */
export function splitByGuard(
  file: GuardInput,
  expectedWordCounts: ReadonlyMap<string, number> | Record<string, number>,
): { kept: ChapterTimestamp[]; rejected: GuardViolation[] } {
  const violations = findGuardViolations(file, expectedWordCounts);
  const rejectedKeys = new Set(violations.map((v) => v.verseKey));
  const kept = timestampsOf(file).filter((t) => !rejectedKeys.has(t.verse_key));
  return { kept, rejected: violations };
}

/**
 * Ship-guard application for ingest, run on the NORMALISED chapter (so
 * dedupe of repeated word positions is applied before the count check,
 * and the M2 gates see the shipped representation).
 *
 * Rejected ayahs keep their window but lose their word segments: they
 * degrade to ayah-level timing, flagged `needs_review` (the flag the
 * resolver already honours) plus `guard-rejected`. The text is never
 * edited and the timing is never re-estimated — the ayah simply has no
 * word timing. Returns a new chapter object; the input is not mutated.
 */
export function applyGuard<T extends GuardInput>(
  file: T,
  expectedWordCounts: ReadonlyMap<string, number> | Record<string, number>,
): { chapter: T; rejected: GuardViolation[] } {
  const violations = findGuardViolations(file, expectedWordCounts);
  if (violations.length === 0) return { chapter: file, rejected: [] };
  const rejectedKeys = new Set(violations.map((v) => v.verseKey));
  const degraded = timestampsOf(file).map((t) => {
    if (!rejectedKeys.has(t.verse_key)) return t;
    return {
      ...t,
      segments: null,
      flags: [...new Set([...(t.flags ?? []), 'needs_review', 'guard-rejected'])].sort(),
    };
  });
  const chapter = (
    'timestamps' in file ? { ...file, timestamps: degraded } : { ...file, verse_timings: degraded }
  ) as T;
  return { chapter, rejected: violations };
}
