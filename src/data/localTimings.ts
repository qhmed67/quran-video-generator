/**
 * Bundled local timing data (plan §C.5): reciters whose word timings ship
 * with the app as static JSON under `public/data/reciters/`. The index is
 * what the reciter dropdown is built from first; chapter files are fetched
 * on demand per surah. Audio is never bundled — it stays hotlinked at the
 * provider URL recorded in the file.
 */
import type { LocalChapterFile, ReciterOption } from './types';

// BASE_URL is '/' by default and './' in the static build, so the same code
// serves the app from a domain root and from a subpath.
const DATA_BASE = `${import.meta.env.BASE_URL}data/reciters`;

export const LOCAL_RECITER_INDEX_URL = `${DATA_BASE}/index.json`;

export function localChapterUrl(slug: string, surah: number): string {
  return `${DATA_BASE}/${slug}/chapter/${String(surah).padStart(3, '0')}.json`;
}

interface LocalReciterIndexEntry {
  slug: string;
  name: string;
  nameArabic?: string;
  license?: { id: string; attribution: string | null };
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
