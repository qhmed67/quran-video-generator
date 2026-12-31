import type { TimingGranularity, WordTimingKind } from '@qvg/core';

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
  /**
   * Granularity recorded in the bundled reciter index (public/data/reciters/
   * index.json), copied from the shipped chapter files at ingest. This is
   * a property of the reciter's data, not of any one selected range, so
   * the badge reads it directly instead of re-deriving it per build.
   * undefined for QF reciters, whose granularity is proven per chapter.
   */
  dataGranularity?: TimingGranularity;
  /** wordTiming.kind recorded in the bundled index: measured, derived, or none. */
  dataWordTimingKind?: WordTimingKind;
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
}

export interface TimelineRequest {
  range: VerseRange;
  reciterId: string;
  captions: {
    uthmani: boolean;
    translation: { enabled: boolean; translationId: number; language: string };
  };
}
