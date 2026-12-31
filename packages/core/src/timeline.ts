export type TimingGranularity = 'word' | 'ayah' | 'estimated' | 'no-word-timing';

/**
 * How the word timing was obtained. 'measured' = taken from a timing
 * dataset aligned to this recording; 'derived' = proportionally scaled
 * from ayah windows (never verified); 'none' = no word timing claimed.
 * A derived timeline must never render as measured.
 */
export type WordTimingKind = 'measured' | 'derived' | 'none';

export interface RejectedAyah {
  verseKey: string;
  reason: string;
}

export interface WordSegmentSeconds {
  index: number;
  text: string;
  startSeconds: number;
  endSeconds: number;
}

export interface VerseTimelineEntry {
  verseKey: string;
  ayahNumber: number;
  startSeconds: number;
  endSeconds: number;
  uthmani: string;
  translation: string;
  words: WordSegmentSeconds[] | null;
}

export interface CaptionTimeline {
  version: 1;
  units: { time: 'seconds' };
  meta: {
    granularity: TimingGranularity;
    /** Provenance of the word timing for this resolution (undefined when not applicable). */
    wordTimingKind?: WordTimingKind;
    sourceChain: string[];
    reciterId: string;
    surah: number;
    versesFrom: number;
    versesTo: number;
    audioUrl: string;
    clipStartOffsetSeconds: number;
    captions: {
      uthmani: boolean;
      translation: { enabled: boolean; translationId: number; language: string };
    };
    rejectedAyahs?: RejectedAyah[];
    /** Non-fatal observations (e.g. long inter-ayah pauses). Never downgrades granularity. */
    warnings?: string[];
  };
  verses: VerseTimelineEntry[];
  fade: { inSeconds: number; outSeconds: number };
}
