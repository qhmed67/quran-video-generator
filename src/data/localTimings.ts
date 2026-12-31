/**
 * Bundled local timing data (plan §C.5): reciters whose word timings ship
 * with the app as static JSON under `public/data/reciters/`. The index is
 * what the reciter dropdown is built from first; chapter files are fetched
 * on demand per surah. Audio is never bundled — it stays hotlinked at the
 * provider URL recorded in the file.
 */
import { timingBadgeLabel } from '../components/studioControls';
import type { LocalChapterFile, ReciterOption } from './types';

export const LOCAL_RECITER_INDEX_URL = '/data/reciters/index.json';

export function localChapterUrl(slug: string, surah: number): string {
  return `/data/reciters/${slug}/chapter/${String(surah).padStart(3, '0')}.json`;
}

interface LocalReciterIndexEntry {
  slug: string;
  name: string;
  nameArabic?: string;
  license?: { id: string; attribution: string | null };
  granularity?: LocalChapterFile['granularity'];
  wordTiming?: { status?: string; kind?: LocalChapterFile['wordTimingKind'] };
}

/**
 * The badge for a bundled reciter, from the reciter's own recorded data
 * (granularity and wordTiming.kind in the index), computed once — never
 * from the selected verse range, so the same reciter cannot read as
 * "Word timing (derived)" at 36:1-5 and "Ayah timing" at 36:1-10.
 * QF reciters carry no index data; their badge comes from the built
 * timeline instead, and this returns null for them.
 */
export function reciterBadge(option: ReciterOption): string | null {
  if (!option.dataGranularity || !option.dataWordTimingKind) return null;
  return timingBadgeLabel(option.dataGranularity, option.dataWordTimingKind);
}

let indexCache: Promise<ReciterOption[]> | null = null;
const chapterCache = new Map<string, LocalChapterFile | null>();

/** Test hook: drops cached index/chapter responses between fetch stubs. */
export function clearLocalTimingsCache(): void {
  indexCache = null;
  chapterCache.clear();
}

export function fetchLocalReciterIndex(): Promise<ReciterOption[]> {
  if (!indexCache) {
    indexCache = (async (): Promise<ReciterOption[]> => {
      const res = await fetch(LOCAL_RECITER_INDEX_URL);
      if (!res.ok) return [];
      const data = (await res.json()) as { reciters?: LocalReciterIndexEntry[] };
      if (!Array.isArray(data.reciters)) return [];
      return data.reciters
        .filter((r) => r && typeof r.slug === 'string' && typeof r.name === 'string')
        .map((r) => ({
          id: r.slug,
          name: r.name,
          nameArabic: r.nameArabic,
          qfReciterId: null,
          localSlug: r.slug,
          licenseId: r.license?.id ?? null,
          attribution: r.license?.attribution ?? null,
          // The shipped data's own granularity and provenance, so the
          // badge is a property of the reciter, not of the range.
          dataGranularity: r.granularity,
          dataWordTimingKind: r.wordTiming?.kind,
        }));
    })().catch(() => []);
  }
  return indexCache;
}

export async function fetchLocalChapter(
  slug: string,
  surah: number,
): Promise<LocalChapterFile | null> {
  const url = localChapterUrl(slug, surah);
  const cached = chapterCache.get(url);
  if (cached !== undefined) return cached;
  let file: LocalChapterFile | null = null;
  try {
    const res = await fetch(url);
    if (res.ok) {
      const data = (await res.json()) as LocalChapterFile;
      if (data && Array.isArray(data.timestamps) && typeof data.audio_url === 'string') {
        // The chapter file carries the provenance block; map it onto the
        // flattened field the resolver reads, so a derived chapter never
        // presents as measured.
        file = { ...data, wordTimingKind: data.wordTiming?.kind ?? undefined };
      }
    }
  } catch {
    file = null;
  }
  chapterCache.set(url, file);
  return file;
}
