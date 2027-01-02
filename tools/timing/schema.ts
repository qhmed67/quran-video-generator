/**
 * Canonical timing-file schema (`qvg.timing.v1`), shared by the ingest tool,
 * the scorer and the app's local-data branch.
 *
 * The rule (plan §C): nothing downstream changes. `audio_url` + `timestamps`
 * are exactly the fields the app's `QfChapterAudioFile` already carries, and
 * `segments` are QF's own 1-based `[wordPosition, startMs, endMs]` triples in
 * absolute milliseconds inside the surah audio file.
 */
import {
  countArabicLetters,
  stripAyahOrnaments,
  stripQuranicMarks,
} from '../../packages/core/src/text.ts';

export type WordSegmentMs = [number, number, number];

export interface ChapterTimestamp {
  verse_key: string;
  timestamp_from: number;
  timestamp_to: number;
  segments: WordSegmentMs[] | null;
  flags?: string[];
  /** Per-ayah scale factor when derived from ayat_timing (Part 2 Option B). */
  scaleFactor?: number;
  /**
   * Verbatim flag strings from the upstream dataset's detail file.
   * Documented upstream meanings (its3li/quran-word-timings README):
   * "aligner unsure" — the upstream aligner was unsure of that word;
   * "the two AIs disagree" — its two models placed the boundary
   * differently; "speech before this word that is not in the text" —
   * audio before the word that is not in the text (quoted fragment).
   * The generic `upstream_flag` entry in `flags` says only that at
   * least one such upstream flag exists on this ayah.
   */
  upstreamFlags?: string[];
}

export interface ChapterQc {
  /** Surah Timing Score, or null when it cannot be measured honestly. */
  score: number | null;
  /** True when M3 (boundary accuracy) had no reference to measure against. */
  provisional: boolean;
  coverage: number | null;
  meanBoundaryErrorMs: number | null;
  p95BoundaryErrorMs: number | null;
  structuralViolations: number;
  flaggedAyahs: number;
}

export interface CanonicalChapterFile {
  schema: 'qvg.timing.v1';
  reciter: {
    slug: string;
    name: string;
    nameArabic?: string;
    mp3quranId: number | null;
    mp3quranMoshafId?: number | null;
    style: string;
    qiraa: string;
  };
  surah: number;
  audio: {
    url: string;
    sha256: string | null;
    durationMs: number | null;
    bytes: number | null;
  };
  license: {
    id: string;
    attribution: string | null;
    source: string;
    retrievedAt: string;
  };
  provenance: {
    method: string;
    tool: string | null;
    version: string | null;
    generatedAt: string | null;
    alignerConfidence: number | null;
  };
  audio_url: string;
  timestamps: ChapterTimestamp[];
  qc: ChapterQc;
  /** Timing granularity recorded in the file (word | ayah | estimated | no-word-timing). */
  granularity?: 'word' | 'ayah' | 'estimated' | 'no-word-timing';
  /** Provenance of the word timing, recorded per file so the app never guesses. */
  wordTiming?: WordTimingMeta;
  /** Why a chapter carries no word timing, recorded on no-word-timing files. */
  wordTimingReason?: string | null;
  /**
   * Ayahs dropped by the ship guard (exact canonical token count + M2 = 1.0)
   * before this file was written. Named, never repaired. Absent for
   * sources whose ingest did not run the guard (e.g. the CC0 ingest).
   */
  rejectedAyahs?: {
    verseKey: string;
    kind: string;
    segmentCount?: number;
    expectedCount?: number;
  }[];
}

/** Shape of third-party "quran-com / QUL format" chapter files. */
export interface ExternalChapterFile {
  surah: number;
  audio_url: string;
  verse_timings: ChapterTimestamp[];
}

export interface DurationCheckMeta {
  surah: number;
  timingSeconds: number;
  audioSeconds: number;
  deltaSeconds: number;
  deltaPercent: number;
  checkedAt: string;
}

export interface WordTimingMeta {
  status: 'word' | 'no-word-timing';
  /** 'measured' = from a timing dataset matching this audio; 'derived' = scaled/shifted via ayat_timing; 'none' = no word timing claimed. */
  kind: 'measured' | 'derived' | 'none';
  method: string;
  /** Reference dataset/check measured against, or null when unverified/derived. */
  reference: string | null;
  reason: string | null;
  durationCheck?: DurationCheckMeta;
}

export interface VerifiedAudioSource {
  provider: 'mp3quran';
  reciterId: number;
  moshafId: number;
  moshafName: string;
  server: string;
  verifiedSurah: number;
  verifiedStatus: number;
  verifiedAt: string;
}

/** Per-reciter manifest (plan §C.4). */
export interface ReciterManifest {
  schema: 'qvg.timing.v1';
  slug: string;
  name: string;
  nameArabic?: string;
  mp3quranId: number | null;
  mp3quranMoshafId?: number | null;
  granularity?: 'word' | 'ayah' | 'estimated' | 'no-word-timing';
  wordTiming?: WordTimingMeta;
  /**
   * Whether this reciter's timestamps line up with the audio at `audio_url`.
   * Absent means yes. Only a reciter whose timing was taken from a different
   * recording sets it false, and that is what exempts it from the duration
   * gate — not its granularity, which says nothing about alignment.
   */
  timingAlignedToServedAudio?: boolean;
  audio?: VerifiedAudioSource;
  surahCount: number;
  wordCount: number;
  hours: number | null;
  license: CanonicalChapterFile['license'];
  qc: { minScore: number | null; flaggedAyahs: number; provisional: boolean };
  generatedAt: string;
  surahs: {
    surah: number;
    ayahs: number;
    words: number;
    score: number | null;
    file: string;
  }[];
}

/** Index the app reads to build its reciter list from local data. */
export interface ReciterIndex {
  reciters: {
    slug: string;
    name: string;
    nameArabic?: string;
    mp3quranId: number | null;
    mp3quranMoshafId?: number | null;
    granularity?: 'word' | 'ayah' | 'estimated' | 'no-word-timing';
    wordTiming?: WordTimingMeta;
    audio?: VerifiedAudioSource;
    license: CanonicalChapterFile['license'];
    manifest: string;
  }[];
}

/**
 * Collapses repeated word positions to first-start / last-end — the same rule
 * the app's `dedupeWordSegments` applies, so file and client always agree.
 */
export function dedupeSegments(segments: WordSegmentMs[]): WordSegmentMs[] {
  const byIndex = new Map<number, WordSegmentMs>();
  for (const [wi, s, e] of segments) {
    const cur = byIndex.get(wi);
    if (!cur) {
      byIndex.set(wi, [wi, s, e]);
    } else {
      if (s < cur[1]) cur[1] = s;
      if (e > cur[2]) cur[2] = e;
    }
  }
  return [...byIndex.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * The app's own tokeniser (see `reconcileWords` in the timeline builder):
 * strip ornaments/marks, split on spaces, drop tokens with no Arabic letters.
 * Word counts from this are what M1 (token coverage) is measured against.
 */
export function appWordCount(uthmaniText: string): number {
  return stripAyahOrnaments(stripQuranicMarks(uthmaniText))
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && countArabicLetters(w) > 0).length;
}

export function ayahNumberOf(verseKey: string): number {
  return Number(verseKey.split(':')[1]);
}
