import type { TimingGranularity } from '@qvg/core';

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
