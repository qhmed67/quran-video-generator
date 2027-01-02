import type { RejectedAyah, TimingGranularity, WordTimingKind } from '@qvg/core';

export interface RawWordSegmentSeconds {
  index: number;
  startSeconds: number;
  endSeconds: number;
}

export interface VerseRange {
  surah: number;
  from: number;
  to: number;
}

export interface ReciterCapability {
  reciterId: string;
  name: string;
  qfReciterId: number | null;
  /** Slug under `data/reciters/<slug>/` for bundled local timing data. */
  localSlug?: string | null;
  licenseId?: string | null;
  attribution?: string | null;
}

/**
 * Word-level source evidence, proven by a chapter fetch, not a static list.
 * 'none' means a chapter came back with no timestamps at all, or with
 * timestamps but no word segments in the requested range. 'unknown' means
 * the chapter could not be fetched, so absence is unproven.
 */
export type WordTimingEvidence =
  | { status: 'word' }
  | {
      status: 'none';
      source: 'local' | 'qf-v4';
      surah: number;
      reason: 'no-timestamps' | 'no-segments';
      /**
       * The reason the shipped file records, verbatim. 'no-segments' says what
       * the file lacks; this says why, which is what the studio shows.
       */
      detail?: string;
    }
  | { status: 'unknown' };

/** One dropdown entry: a bundled local reciter or a QF chapter reciter. */
export interface ReciterOption {
  /** UI id: the local slug, or the QF reciter id as a string. */
  id: string;
  name: string;
  nameArabic?: string;
  styleName?: string;
  qfReciterId: number | null;
  localSlug: string | null;
  licenseId?: string | null;
  attribution?: string | null;
  /**
   * Set only after a chapter fetch proves no word-level source exists
   * (status 'none'); undefined means unproven, not 'word'. Never guessed.
   */
  wordTiming?: WordTimingEvidence;
}

/** Ayahs rejected at ingest, as recorded in a chapter file. */
export interface ChapterRejectedAyah {
  verseKey: string;
  kind: string;
  segmentCount?: number;
  expectedCount?: number;
}

export interface QfChapterReciter {
  id: number;
  name: string;
  style?: { name?: string };
  qirat?: { name?: string };
}

export interface QfChapterTimestamp {
  verse_key: string;
  timestamp_from: number;
  timestamp_to: number;
  segments: [number, number, number][] | null;
  /** Local files only: per-ayah QC flags (plan §C.1). */
  flags?: string[];
  /** Local files only: verbatim upstream dataset flags (see tools schema). */
  upstreamFlags?: string[];
}

/** Canonical local chapter file (`qvg.timing.v1`), plan §C.1. */
export interface LocalChapterFile {
  schema?: string;
  granularity?: TimingGranularity;
  wordTimingReason?: string | null;
  /** Provenance recorded on the shipped file: measured, derived, or none. */
  wordTiming?: {
    status?: string;
    kind?: WordTimingKind;
    method?: string;
    reference?: string | null;
    reason?: string | null;
  };
  /** Flattened from `wordTiming.kind` when the chapter is fetched. */
  wordTimingKind?: WordTimingKind;
  /** Ayahs rejected at ingest (token-count mismatch): ayah-level only. */
  rejectedAyahs?: ChapterRejectedAyah[];
  surah: number;
  audio_url: string;
  timestamps: QfChapterTimestamp[];
  reciter?: { slug: string; name: string };
  license?: { id: string; attribution: string | null; source: string; retrievedAt: string };
}

export interface QfChapterAudioFile {
  id: number;
  chapter_id: number;
  audio_url: string;
  format?: string;
  timestamps: QfChapterTimestamp[];
  rejectedAyahs?: ChapterRejectedAyah[];
}

export interface VerseTimingSeconds {
  verseKey: string;
  startSeconds: number;
  endSeconds: number;
}

export interface TimingResolution {
  granularity: TimingGranularity;
  /**
   * Provenance of the word timing: 'measured' (aligned to this recording),
   * 'derived' (proportionally scaled from ayah windows, never verified),
   * or 'none'. Present on every resolution so the UI never has to guess.
   */
  wordTimingKind: WordTimingKind;
  sourceChain: string[];
  perVerse: VerseTimingSeconds[];
  wordSegments: Record<string, RawWordSegmentSeconds[]> | null;
  audioUrl: string;
  clipStartOffsetSeconds: number;
  warnings: string[];
  /**
   * Ayahs in the selected range rejected at ingest (chapter file) — they
   * carry no word timing and render at ayah level. Carried into
   * timeline.meta.rejectedAyahs by buildTimeline; never dropped.
   */
  rejectedAyahs?: RejectedAyah[];
}

export interface TimelineRequest {
  range: VerseRange;
  reciterId: string;
  captions: {
    uthmani: boolean;
    translation: { enabled: boolean; translationId: number; language: string };
  };
}
