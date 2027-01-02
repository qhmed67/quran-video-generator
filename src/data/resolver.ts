import { msToSeconds, type RejectedAyah, type WordTimingKind } from '@qvg/core';
import { fetchLocalChapter, fetchLocalReciterIndex } from './localTimings';
import {
  dedupeWordSegments,
  fetchQfChapterAudio,
  fetchQfChapterReciters,
  proxiedUrl,
} from './sources';
import type {
  ChapterRejectedAyah,
  LocalChapterFile,
  QfChapterAudioFile,
  QfChapterTimestamp,
  ReciterCapability,
  ReciterOption,
  TimingResolution,
  VerseRange,
  WordTimingEvidence,
} from './types';

let catalogCache: Promise<ReciterCatalog> | null = null;

/** Test hook: drops the cached catalog between fetch stubs. */
export function clearReciterCatalogCache(): void {
  catalogCache = null;
}

export interface ReciterCatalog {
  options: ReciterOption[];
  /** Live-list failure, surfaced to the UI instead of swallowed. */
  remoteError: string | null;
}

/**
 * Reciter catalog: bundled local reciters first (no API call needed to list
 * them), then the QF chapter reciters. If the live list fails, the bundled
 * list still stands BUT `remoteError` carries the failure (with the upstream
 * response body) so the UI can say the list is incomplete. Only a failure
 * with no local reciters at all throws.
 */
export async function fetchReciterCatalog(): Promise<ReciterCatalog> {
  if (!catalogCache) {
    catalogCache = (async (): Promise<ReciterCatalog> => {
      const local = await fetchLocalReciterIndex();
      try {
        const qf = await fetchQfChapterReciters();
        return {
          options: [
            ...local,
            ...qf.map((r) => ({
              id: String(r.id),
              name: r.name,
              styleName: r.style?.name,
              qfReciterId: r.id,
              localSlug: null,
            })),
          ],
          remoteError: null,
        };
      } catch (err) {
        if (local.length > 0) {
          return { options: local, remoteError: (err as Error).message };
        }
        throw err;
      }
    })();
  }
  return catalogCache;
}

export async function lookupReciter(reciterId: string): Promise<ReciterCapability> {
  const catalog = await fetchReciterCatalog();
  const rec = catalog.options.find((r) => r.id === reciterId);
  // A numeric id is a QF id even when the catalog itself failed to load:
  // resolution should still be attempted (sources fall back to the public
  // host) instead of silently downgrading to estimated timing.
  const numericId = /^\d+$/.test(reciterId) ? Number(reciterId) : null;
  return {
    reciterId,
    name: rec?.name ?? reciterId,
    qfReciterId: rec?.qfReciterId ?? numericId,
    localSlug: rec?.localSlug ?? null,
    licenseId: rec?.licenseId ?? null,
    attribution: rec?.attribution ?? null,
  };
}

/**
 * Prove whether a reciter has a word-level timing source, from a real
 * chapter fetch. 'none' is returned only when a chapter came back with no
 * timestamps or with no word segments in range; a failed fetch is
 * 'unknown', never a guessed absence. Only 'none' is recorded on the
 * catalog entry — 'word' and 'unknown' leave it unmarked.
 */
export async function probeWordTiming(
  reciterId: string,
  surah: number,
): Promise<WordTimingEvidence> {
  const capability = await lookupReciter(reciterId);
  if (capability.localSlug) {
    const local = await fetchLocalChapter(capability.localSlug, surah);
    if (!local) return { status: 'unknown' };
    if (local.timestamps.length === 0)
      return { status: 'none', source: 'local', surah, reason: 'no-timestamps' };
    if (!local.timestamps.some((t) => Array.isArray(t.segments) && t.segments.length > 0)) {
      return { status: 'none', source: 'local', surah, reason: 'no-segments' };
    }
    return { status: 'word' };
  }
  if (capability.qfReciterId !== null) {
    const audio = await fetchQfChapterAudio(capability.qfReciterId, surah, true);
    if (!audio) return { status: 'unknown' };
    if (audio.timestamps.length === 0)
      return { status: 'none', source: 'qf-v4', surah, reason: 'no-timestamps' };
    if (!audio.timestamps.some((t) => Array.isArray(t.segments) && t.segments.length > 0)) {
      return { status: 'none', source: 'qf-v4', surah, reason: 'no-segments' };
    }
    return { status: 'word' };
  }
  return { status: 'unknown' };
}

/** Record a proven 'none' on the cached catalog option, if present. */
export function markNoWordTiming(reciterId: string, evidence: WordTimingEvidence): void {
  if (evidence.status !== 'none') return;
  const promise = catalogCache;
  if (!promise) return;
  void promise.then((catalog) => {
    const option = catalog.options.find((o) => o.id === reciterId);
    if (option) option.wordTiming = evidence;
  });
}

interface ChapterLike {
  audioUrl: string;
  timestamps: QfChapterTimestamp[];
  rejectedAyahs?: ChapterRejectedAyah[];
}

/**
 * Chapter-file rejections (token-count mismatch at ingest), restricted to
 * the selected range and worded exactly as the builder words its own:
 * "36:48 rejected: 6 tokens in file, 7 in canonical text (rejected at
 * ingest)". These ayahs have no word segments and render ayah-level;
 * they must reach the timeline and the studio, never be dropped here.
 */
function chapterRejectedAyahs(
  rejected: ChapterRejectedAyah[] | undefined,
  range: VerseRange,
): RejectedAyah[] {
  if (!rejected?.length) return [];
  const out: RejectedAyah[] = [];
  for (const r of rejected) {
    const [surah, ayah] = r.verseKey.split(':').map(Number);
    if (surah !== range.surah || ayah < range.from || ayah > range.to) continue;
    const reason =
      r.kind === 'token-count' && r.segmentCount !== undefined && r.expectedCount !== undefined
        ? `${r.verseKey} rejected: ${r.segmentCount} tokens in file, ${r.expectedCount} in canonical text (rejected at ingest)`
        : `${r.verseKey} rejected: ${r.kind} (rejected at ingest)`;
    out.push({ verseKey: r.verseKey, reason });
  }
  return out;
}

function resolutionFromChapter(
  chapter: ChapterLike,
  range: VerseRange,
  sourceChainWord: string,
  sourceChainAyah: string,
  opts: { skipFlaggedWords?: boolean; wordTimingKind?: WordTimingKind } = {},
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

  // Granularity is a property of the whole chapter, never of the
  // selected range: the same chapter must resolve identically at 1-5,
  // 1-10 and 1-83. Word segments and rejected ayahs below stay
  // range-scoped — a range covering only rejected ayahs still resolves
  // word (chapter truth) with those verses ayah-level inside it.
  const chapterHasWords = chapter.timestamps.some(
    (t) =>
      Array.isArray(t.segments) &&
      t.segments.length > 0 &&
      !(opts.skipFlaggedWords && (t.flags ?? []).includes('needs_review')),
  );
  const rejectedAyahs = chapterRejectedAyahs(chapter.rejectedAyahs, range);
  return {
    granularity: chapterHasWords ? 'word' : 'no-word-timing',
    // The caller's recorded provenance wins; a chapter with no segments
    // has no word timing to describe at all.
    wordTimingKind: chapterHasWords ? (opts.wordTimingKind ?? 'measured') : 'none',
    sourceChain: chapterHasWords ? [sourceChainWord] : [sourceChainAyah],
    perVerse,
    wordSegments: hasSegments ? wordSegments : null,
    audioUrl: proxiedUrl(chapter.audioUrl),
    clipStartOffsetSeconds: msToSeconds(clipStartMs),
    warnings: chapterHasWords
      ? warnings
      : [...warnings, 'no word timing data available; captions have no word timing'],
    ...(rejectedAyahs.length > 0 ? { rejectedAyahs } : {}),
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
      if (local.granularity === 'no-word-timing') {
        const recorded = local.wordTimingReason ?? local.wordTiming?.reason ?? null;
        markNoWordTiming(req.reciterId, {
          status: 'none',
          source: 'local',
          surah: range.surah,
          reason: local.timestamps.length === 0 ? 'no-timestamps' : 'no-segments',
          // The file's own explanation travels with the mark: 'no-segments'
          // alone told the user nothing about why the timing is missing.
          ...(recorded ? { detail: recorded } : {}),
        });
        const inRange = local.timestamps
          .filter((t) => {
            const ayah = Number(t.verse_key.split(':')[1]);
            return ayah >= range.from && ayah <= range.to;
          })
          .sort((a, b) => Number(a.verse_key.split(':')[1]) - Number(b.verse_key.split(':')[1]));
        const clipStartMs = inRange[0]?.timestamp_from ?? 0;
        const perVerse = inRange.map((t) => ({
          verseKey: t.verse_key,
          startSeconds: Math.max(0, msToSeconds(t.timestamp_from - clipStartMs)),
          endSeconds: Math.max(0, msToSeconds(t.timestamp_to - clipStartMs)),
        }));
        const rejectedAyahs = chapterRejectedAyahs(local.rejectedAyahs, range);
        return {
          granularity: 'no-word-timing',
          wordTimingKind: 'none',
          sourceChain: [`local:${capability.localSlug}:no-word-timing`],
          perVerse,
          wordSegments: null,
          audioUrl: proxiedUrl(local.audio_url),
          clipStartOffsetSeconds: msToSeconds(clipStartMs),
          warnings: [
            local.wordTimingReason ?? 'no word timing data available; captions have no word timing',
          ],
          ...(rejectedAyahs.length > 0 ? { rejectedAyahs } : {}),
        };
      }
      const recorded = local.wordTimingReason ?? local.wordTiming?.reason ?? null;
      if (local.timestamps.length === 0) {
        markNoWordTiming(req.reciterId, {
          status: 'none',
          source: 'local',
          surah: range.surah,
          reason: 'no-timestamps',
          ...(recorded ? { detail: recorded } : {}),
        });
      } else if (
        !local.timestamps.some((t) => Array.isArray(t.segments) && t.segments.length > 0)
      ) {
        markNoWordTiming(req.reciterId, {
          status: 'none',
          source: 'local',
          surah: range.surah,
          reason: 'no-segments',
          ...(recorded ? { detail: recorded } : {}),
        });
      }
      const resolution = resolutionFromChapter(
        {
          audioUrl: local.audio_url,
          timestamps: local.timestamps,
          rejectedAyahs: local.rejectedAyahs,
        },
        range,
        `local:${capability.localSlug}:word`,
        `local:${capability.localSlug}:ayah`,
        {
          skipFlaggedWords: true,
          // The shipped file's own provenance, never a guess: a derived
          // timeline must reach the badge as derived.
          wordTimingKind:
            local.wordTiming?.kind === 'derived' || local.wordTiming?.kind === 'measured'
              ? local.wordTiming.kind
              : undefined,
        },
      );
      if (resolution) return resolution;
    }
    return noWordTimingResolution([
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
      if (audio.timestamps.length === 0) {
        markNoWordTiming(req.reciterId, {
          status: 'none',
          source: 'qf-v4',
          surah: range.surah,
          reason: 'no-timestamps',
        });
      } else if (
        !audio.timestamps.some((t) => Array.isArray(t.segments) && t.segments.length > 0)
      ) {
        markNoWordTiming(req.reciterId, {
          status: 'none',
          source: 'qf-v4',
          surah: range.surah,
          reason: 'no-segments',
        });
      }
      const resolution = resolutionFromChapter(
        {
          audioUrl: audio.audio_url,
          timestamps: audio.timestamps,
          rejectedAyahs: audio.rejectedAyahs,
        },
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

  return noWordTimingResolution(warnings);
}

/**
 * Resolution when no word timing exists. Nothing without word data may
 * reach an estimated path: we do not invent 4-second verse windows or
 * claim precision we do not have.
 */
function noWordTimingResolution(warnings: string[]): TimingResolution {
  return {
    granularity: 'no-word-timing',
    wordTimingKind: 'none',
    sourceChain: ['no-word-timing'],
    perVerse: [],
    wordSegments: null,
    audioUrl: '',
    clipStartOffsetSeconds: 0,
    warnings: [...warnings, 'no word timing data available; captions have no word timing'],
  };
}
