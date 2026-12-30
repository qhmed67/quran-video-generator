/**
 * Ingest normalisation (plan §C.2): turns a third-party chapter file into
 * the canonical `qvg.timing.v1` shape the app consumes.
 *
 * 1. Tile verse windows (gap < 2 s absorbed into the earlier verse) so the
 *    app's `validateTimeline` contiguity check holds.
 * 2. Dedupe repeated word positions (first start, last end); flag repeats.
 * 3. Clamp segments inside the (tiled) ayah window.
 * 4. Drop zero-length segments, resolve overlaps, count them as violations.
 * 5. The audio SHA-256 travels in the file (set by the caller at ingest);
 *    if the provider's file changed, timings must be regenerated, not shipped.
 *
 * Normalising twice is a no-op (idempotence is unit-tested).
 */
import { dedupeSegments, ayahNumberOf } from './schema.ts';
import type {
  CanonicalChapterFile,
  ChapterTimestamp,
  ExternalChapterFile,
  WordSegmentMs,
} from './schema.ts';

export interface NormalizeMeta {
  reciter: CanonicalChapterFile['reciter'];
  license: CanonicalChapterFile['license'];
  provenance: CanonicalChapterFile['provenance'];
  audio: CanonicalChapterFile['audio'];
  /** Extra per-ayah flags from the source detail file (aligner unsure, …). */
  flagsByVerse?: ReadonlyMap<string, string[]> | Record<string, string[]>;
  /** Verbatim upstream flag strings per ayah (see schema.ts upstreamFlags). */
  upstreamFlagsByVerse?: ReadonlyMap<string, string[]> | Record<string, string[]>;
}

const TILE_MAX_GAP_MS = 2000;

function flagsFor(
  fb: NormalizeMeta['flagsByVerse'] | NormalizeMeta['upstreamFlagsByVerse'],
  verseKey: string,
): string[] {
  if (!fb) return [];
  const extra =
    typeof (fb as ReadonlyMap<string, string[]>).get === 'function'
      ? (fb as ReadonlyMap<string, string[]>).get(verseKey)
      : (fb as Record<string, string[]>)[verseKey];
  return extra ? [...extra] : [];
}

function rawTimestampsOf(input: ExternalChapterFile | CanonicalChapterFile): ChapterTimestamp[] {
  return 'timestamps' in input ? input.timestamps : input.verse_timings;
}

export function normalizeChapter(
  input: ExternalChapterFile | CanonicalChapterFile,
  meta: NormalizeMeta,
): CanonicalChapterFile {
  const raw = [...rawTimestampsOf(input)].sort(
    (a, b) => ayahNumberOf(a.verse_key) - ayahNumberOf(b.verse_key),
  );

  let dropped = 0;
  const timestamps: ChapterTimestamp[] = [];

  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    let from = t.timestamp_from;
    let to = t.timestamp_to;

    // 1. Tile: absorb a short gap (or overlap) into the earlier verse.
    const prev = timestamps[i - 1];
    if (prev) {
      const gap = from - prev.timestamp_to;
      if (gap < TILE_MAX_GAP_MS) from = prev.timestamp_to;
    }

    const rawSegs: WordSegmentMs[] = t.segments ?? [];
    if (!(to > from)) {
      to = Math.max(to, from + 1, ...rawSegs.map(([, , e]) => e));
    }
    const hadRepeat = new Set(rawSegs.map(([wi]) => wi)).size !== rawSegs.length;

    // 2. Dedupe repeats.
    let segs = dedupeSegments(rawSegs);

    // 3+4. Clamp into the window, drop zero-length, resolve overlaps.
    segs = segs
      .map(([wi, s, e]): WordSegmentMs => [wi, Math.max(s, from), Math.min(e, Math.max(to, from))])
      .filter(([wi, s, e]) => {
        if (e > s) return true;
        dropped += 1;
        void wi;
        return false;
      })
      .sort((a, b) => a[1] - b[1]);

    for (let k = 1; k < segs.length; k++) {
      if (segs[k][1] < segs[k - 1][2]) {
        if (segs[k][1] > segs[k - 1][1]) {
          segs[k - 1][2] = segs[k][1];
        } else {
          dropped += 1;
          segs.splice(k - 1, 1);
          k -= 1;
        }
      }
    }
    segs = segs.filter(([, s, e]) => {
      if (e > s) return true;
      dropped += 1;
      return false;
    });
    segs.sort((a, b) => a[0] - b[0]);

    if (!(to > from)) to = Math.max(to, segs.length ? segs[segs.length - 1][2] : from + 1);

    const flags = new Set<string>([
      ...(t.flags ?? []),
      ...flagsFor(meta.flagsByVerse, t.verse_key),
    ]);
    if (hadRepeat) flags.add('repeated');

    const upstreamFlags = [
      ...new Set([...(t.upstreamFlags ?? []), ...flagsFor(meta.upstreamFlagsByVerse, t.verse_key)]),
    ].sort();

    timestamps.push({
      verse_key: t.verse_key,
      timestamp_from: Math.round(from),
      timestamp_to: Math.round(to),
      segments:
        segs.length > 0
          ? segs.map(([wi, s, e]) => [wi, Math.round(s), Math.round(e)] as WordSegmentMs)
          : null,
      flags: [...flags].sort(),
      ...(upstreamFlags.length > 0 ? { upstreamFlags } : {}),
    });
  }

  const priorViolations =
    'qc' in input && typeof input.qc?.structuralViolations === 'number'
      ? input.qc.structuralViolations
      : 0;

  return {
    schema: 'qvg.timing.v1',
    reciter: meta.reciter,
    surah: input.surah,
    audio: meta.audio,
    license: meta.license,
    provenance: meta.provenance,
    audio_url: meta.audio.url,
    timestamps,
    qc: {
      score: 'qc' in input ? (input.qc.score ?? null) : null,
      provisional: 'qc' in input ? (input.qc.provisional ?? true) : true,
      coverage: 'qc' in input ? (input.qc.coverage ?? null) : null,
      meanBoundaryErrorMs: 'qc' in input ? (input.qc.meanBoundaryErrorMs ?? null) : null,
      p95BoundaryErrorMs: 'qc' in input ? (input.qc.p95BoundaryErrorMs ?? null) : null,
      structuralViolations: Math.max(priorViolations, dropped),
      flaggedAyahs: timestamps.filter((t) => (t.flags?.length ?? 0) > 0).length,
    },
  };
}
