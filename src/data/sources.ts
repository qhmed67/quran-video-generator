import type { QfChapterAudioFile, QfChapterReciter, VerseRange } from './types';

/**
 * The CORS proxy is a server function (`api/proxy.ts`) on Vercel. A purely
 * static host has no such function, so `VITE_PROXY_BASE=''` switches the app
 * to direct requests: both upstreams the app talks to answer with
 * `access-control-allow-origin: *` (measured 2027-01-01 on api.quran.com and
 * cdn.mp3quran.net), so the browser can fetch them without a proxy.
 */
const PROXY_BASE = (import.meta.env.VITE_PROXY_BASE as string | undefined) ?? '/api/proxy';
/**
 * CHOSEN route (P0.1 revision): B — the public QF v4 host, no auth.
 * Measured 2026-12-30: apis.quran.foundation returns HTTP 400
 * "Missing required authentication headers: x-client-id and x-auth-token"
 * with no credentials configured (fresh clone), while api.quran.com
 * serves the same reciter list, chapter audio and word segments with
 * HTTP 200 and no key. Route B is therefore the default; a deployment
 * with Quran Foundation credentials can still override via
 * VITE_QF_API_BASE to the authenticated host (route A, unverified in
 * the no-credentials environment where this was measured).
 */
const QF_BASE =
  (import.meta.env.VITE_QF_API_BASE as string | undefined) ?? 'https://api.quran.com/api/v4';

export function proxiedUrl(targetUrl: string): string {
  if (!PROXY_BASE) return targetUrl;
  return `${PROXY_BASE}?url=${encodeURIComponent(targetUrl)}`;
}

async function proxiedFetch(targetUrl: string): Promise<Response> {
  return fetch(proxiedUrl(targetUrl));
}

async function proxiedJson<T>(targetUrl: string): Promise<T> {
  const res = await proxiedFetch(targetUrl);
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    // Keep the upstream body: status alone hid the real cause (missing
    // auth headers) behind a bare "proxy 400" for months.
    throw new Error(
      `proxy ${res.status} for ${targetUrl}: ${text.slice(0, 300) || '(empty body)'}`,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new Error(
      `proxy invalid JSON for ${targetUrl}: ${text.slice(0, 300)} (${(err as Error).message})`,
    );
  }
}

export async function fetchQfChapterReciters(language = 'en'): Promise<QfChapterReciter[]> {
  // Single route (B): errors propagate with the upstream body intact so
  // the resolver/UI surface them instead of silently showing fewer reciters.
  const data = await proxiedJson<{ reciters: QfChapterReciter[] }>(
    `${QF_BASE}/resources/chapter_reciters?language=${language}`,
  );
  return data.reciters;
}

export async function fetchQfChapterAudio(
  reciterId: number,
  chapter: number,
  withSegments = true,
): Promise<QfChapterAudioFile | null> {
  const qs = withSegments ? '?segments=true' : '';
  try {
    const data = await proxiedJson<{ audio_file: QfChapterAudioFile }>(
      `${QF_BASE}/chapter_recitations/${reciterId}/${chapter}${qs}`,
    );
    if (!data.audio_file || !Array.isArray(data.audio_file.timestamps)) return null;
    return data.audio_file;
  } catch (err) {
    // Not silent: logged with the upstream body, and resolveTiming turns
    // the null into a user-visible warning + no-word-timing fallback.
    console.warn(
      `chapter audio unavailable for reciter ${reciterId} surah ${chapter}: ${(err as Error).message}`,
    );
    return null;
  }
}

function inRange(verseKey: string, range: VerseRange): boolean {
  const ayah = Number(verseKey.split(':')[1]);
  return ayah >= range.from && ayah <= range.to;
}

export async function fetchQfUthmani(
  range: VerseRange,
): Promise<{ verseKey: string; textUthmani: string }[]> {
  const params = new URLSearchParams({ chapter_number: String(range.surah) });
  const data = await proxiedJson<{
    verses: { verse_key: string; text_uthmani: string }[];
  }>(`${QF_BASE}/quran/verses/uthmani?${params.toString()}`);
  if (data.verses.length === 0) throw new Error('empty qf verses');
  return data.verses
    .filter((v) => inRange(v.verse_key, range))
    .map((v) => ({ verseKey: v.verse_key, textUthmani: v.text_uthmani }));
}

/**
 * The whole chapter, unfiltered.
 *
 * The Mushaf page shows out-of-range ayat as context, so it needs every verse
 * of the chapter, not only the selected range. Same request, same host, same
 * error behaviour as `fetchQfUthmani`; only the range filter is skipped, and
 * that function is left untouched so the timeline path cannot move with it.
 */
export async function fetchQfUthmaniChapter(
  surah: number,
): Promise<{ verseKey: string; textUthmani: string }[]> {
  const params = new URLSearchParams({ chapter_number: String(surah) });
  const data = await proxiedJson<{
    verses: { verse_key: string; text_uthmani: string }[];
  }>(`${QF_BASE}/quran/verses/uthmani?${params.toString()}`);
  if (data.verses.length === 0) throw new Error('empty qf verses');
  return data.verses.map((v) => ({ verseKey: v.verse_key, textUthmani: v.text_uthmani }));
}

export async function fetchQfTranslation(
  range: VerseRange,
  translationId: number,
): Promise<{ verseKey: string; text: string }[]> {
  const params = new URLSearchParams({ chapter_number: String(range.surah) });
  const data = await proxiedJson<{
    translations: { verse_key: string; text: string }[];
  }>(`${QF_BASE}/quran/translations/${translationId}?${params.toString()}`);
  return data.translations
    .filter((t) => inRange(t.verse_key, range))
    .map((t) => ({ verseKey: t.verse_key, text: t.text }));
}

export function dedupeWordSegments(
  segments: [number, number, number][],
): [number, number, number][] {
  const byIndex = new Map<number, [number, number, number]>();
  for (const [wi, s, e] of segments) {
    const cur = byIndex.get(wi);
    if (!cur) {
      byIndex.set(wi, [wi, s, e]);
    } else {
      if (s < cur[1]) cur[1] = s;
      if (e > cur[2]) cur[2] = e;
    }
  }
  return Array.from(byIndex.values()).sort((a, b) => a[0] - b[0]);
}
