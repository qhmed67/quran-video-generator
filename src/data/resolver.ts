import { msToSeconds } from '@qvg/core';
import { fetchLocalChapter, fetchLocalReciterIndex } from './localTimings';
import {
  dedupeWordSegments,
  fetchQfChapterAudio,
  fetchQfChapterReciters,
  proxiedUrl,
} from './sources';
import type {
  LocalChapterFile,
  QfChapterAudioFile,
  QfChapterTimestamp,
  ReciterCapability,
  ReciterOption,
  TimingResolution,
  VerseRange,
} from './types';

let catalogCache: Promise<ReciterOption[]> | null = null;

/** Test hook: drops the cached catalog between fetch stubs. */
export function clearReciterCatalogCache(): void {
  catalogCache = null;
}

/**
 * Reciter catalog: bundled local reciters first (no API call needed to list
 * them), then the QF chapter reciters. If QF is unreachable the local list
 * still stands; only a total failure throws.
 */
export async function fetchReciterCatalog(): Promise<ReciterOption[]> {
  if (!catalogCache) {
    catalogCache = (async (): Promise<ReciterOption[]> => {
      const local = await fetchLocalReciterIndex();
      try {
        const qf = await fetchQfChapterReciters();
        return [
          ...local,
          ...qf.map((r) => ({
            id: String(r.id),
            name: r.name,
            styleName: r.style?.name,
            qfReciterId: r.id,
            localSlug: null,
          })),
        ];
      } catch (err) {
        if (local.length > 0) return local;
        throw err;
      }
    })();
  }
  return catalogCache;
}

export async function lookupReciter(reciterId: string): Promise<ReciterCapability> {
  const reciters = await fetchReciterCatalog();
  const rec = reciters.find((r) => r.id === reciterId);
  return {
    reciterId,
    name: rec?.name ?? reciterId,
    qfReciterId: rec?.qfReciterId ?? null,
    localSlug: rec?.localSlug ?? null,
    licenseId: rec?.licenseId ?? null,
    attribution: rec?.attribution ?? null,
  };
}

interface ChapterLike {
  audioUrl: string;
  timestamps: QfChapterTimestamp[];
}

function resolutionFromChapter(
  chapter: ChapterLike,
  range: VerseRange,
  sourceChainWord: string,
  sourceChainAyah: string,
  opts: { skipFlaggedWords?: boolean } = {},
): TimingResolution | null {
  const inRange = chapter.timestamps
    .filter((t) => {
      const ayah = Number(t.verse_key.split(':')[1]);
      return ayah >= range.from && ayah <= range.to;
    })
    .sort((a, b) => Number(a.verse_key.split(':')[1]) - Number(b.verse_key.split(':')[1]));

  if (inRange.length === 0) return null;

  const clipStartMs = inRange[0].timestamp_from;
  const perVerse = inRange.map((t) => ({
    verseKey: t.verse_key,
    startSeconds: Math.max(0, msToSeconds(t.timestamp_from - clipStartMs)),
    endSeconds: Math.max(0, msToSeconds(t.timestamp_to - clipStartMs)),
  }));

  const wordSegments: TimingResolution['wordSegments'] = {};
  let hasSegments = false;
  let flaggedAyahs = 0;
  for (const t of inRange) {
    if (!t.segments || t.segments.length === 0) continue;
    // Flagged ayahs degrade to ayah-level timing for that ayah alone (§B.5).
    if (opts.skipFlaggedWords && (t.flags ?? []).includes('needs_review')) {
      flaggedAyahs += 1;
      continue;
    }
    const deduped = dedupeWordSegments(t.segments);
    if (deduped.length === 0) continue;
    hasSegments = true;
    wordSegments![t.verse_key] = deduped.map(([wi, s, e]) => ({
      index: wi - 1,
      startSeconds: Math.max(0, msToSeconds(s - clipStartMs)),
      endSeconds: Math.max(0, msToSeconds(e - clipStartMs)),
    }));
  }

  const warnings: string[] = [];
  if (flaggedAyahs > 0) {
    warnings.push(
      `${flaggedAyahs} ayah(s) use verse-level timing because their word timing was flagged in the source data.`,
    );
  }

  return {
    granularity: hasSegments ? 'word' : 'ayah',
    sourceChain: hasSegments ? [sourceChainWord] : [sourceChainAyah],
    perVerse,
    wordSegments: hasSegments ? wordSegments : null,
    audioUrl: proxiedUrl(chapter.audioUrl),
    clipStartOffsetSeconds: msToSeconds(clipStartMs),
    warnings,
  };
}

export async function resolveTiming(req: {
  reciterId: string;
  surah: number;
  verses: [number, number];
}): Promise<TimingResolution> {
  const capability = await lookupReciter(req.reciterId);
  const range: VerseRange = { surah: req.surah, from: req.verses[0], to: req.verses[1] };

  // Bundled local data first (§C.5): same chapter shape, no renderer change.
  if (capability.localSlug) {
    const local: LocalChapterFile | null = await fetchLocalChapter(
      capability.localSlug,
      range.surah,
    );
    if (local) {
      const resolution = resolutionFromChapter(
        { audioUrl: local.audio_url, timestamps: local.timestamps },
        range,
        `local:${capability.localSlug}:word`,
        `local:${capability.localSlug}:ayah`,
        { skipFlaggedWords: true },
      );
      if (resolution) return resolution;
    }
    return estimatedResolution(range, [
      `Bundled timing data for this reciter was unavailable for surah ${range.surah}.`,
    ]);
  }

  const warnings: string[] = [];
  if (capability.qfReciterId !== null) {
    const audio: QfChapterAudioFile | null = await fetchQfChapterAudio(
      capability.qfReciterId,
      range.surah,
      true,
    );
    if (audio) {
      const resolution = resolutionFromChapter(
        { audioUrl: audio.audio_url, timestamps: audio.timestamps },
        range,
        'qf-v4:chapter:word',
        'qf-v4:chapter:ayah',
      );
      if (resolution) return resolution;
      warnings.push('qf-v4 returned no timestamps for the selected range');
    } else {
      warnings.push('qf-v4 chapter audio unavailable for this surah');
    }
  }

  return estimatedResolution(range, warnings);
}

function estimatedResolution(range: VerseRange, warnings: string[]): TimingResolution {
  return {
    granularity: 'estimated',
    sourceChain: ['estimated:even-split'],
    perVerse: estimatePerVerse(range),
    wordSegments: null,
    audioUrl: '',
    clipStartOffsetSeconds: 0,
    warnings: [...warnings, 'no verified timing source; captions are estimated'],
  };
}

function estimatePerVerse(range: VerseRange): {
  verseKey: string;
  startSeconds: number;
  endSeconds: number;
}[] {
  const count = range.to - range.from + 1;
  const perVerseSeconds = 4;
  return Array.from({ length: count }, (_, i) => ({
    verseKey: `${range.surah}:${range.from + i}`,
    startSeconds: i * perVerseSeconds,
    endSeconds: (i + 1) * perVerseSeconds,
  }));
}
