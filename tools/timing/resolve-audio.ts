/**
 * Resolve bundled reciter audio URLs per mp3quran moshaf ID (never by
 * name and never by constructing third-party folder paths).
 *
 * Distinct recordings share the same mp3quran reciter id — e.g. Husary
 * (118) and Husary Muallim (332) both live under reciter id 118, and
 * Minshawy Murattal (112) and Mujawwad (113) both live under id 112.
 * Matching strictly on `moshaf.id` guarantees two distinct recordings
 * can never collapse into one.
 *
 * CLI verification (used by CI job `verify-audio`):
 *   node --experimental-strip-types tools/timing/resolve-audio.ts --verify-bundled
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CanonicalChapterFile, ReciterIndex, ReciterManifest } from './schema.ts';

export const MP3QURAN_RECITERS_URL = 'https://www.mp3quran.net/api/v3/reciters?language=eng';

export interface Mp3QuranMoshaf {
  id: number;
  name: string;
  server: string;
  surah_total: number;
  surah_list?: string;
}

export interface Mp3QuranReciter {
  id: number;
  name: string;
  moshaf: Mp3QuranMoshaf[];
}

export interface ResolvedMoshaf {
  reciterId: number;
  moshafId: number;
  moshafName: string;
  server: string;
  surahTotal: number;
}

/**
 * Explicit slug -> mp3quran `moshaf.id` map for bundled reciters.
 * Never matched by display name.
 */
export const MOSHAF_ID_BY_SLUG: Record<string, number> = {
  'abdul-basit-mujawwad': 51,
  'abdul-basit-murattal': 53,
  'abu-bakr-al-shaatri': 4,
  'hani-ar-rifai': 89,
  husary: 118,
  'husary-muallim': 332,
  alafasy: 123,
  'mohammad-al-tablaway': 106,
  'muhammad-al-luhaidan': 107,
  'minshawy-mujawwad': 113,
  'minshawy-murattal': 112,
  'saood-ash-shuraym': 31,
};

/**
 * Resolve a moshaf server base strictly by numeric `moshaf.id`.
 * Throws if the ID is missing, duplicated, or carries a non-HTTPS URL.
 */
export function resolveMoshafServer(
  reciters: Mp3QuranReciter[],
  moshafId: number,
): ResolvedMoshaf {
  const matches: ResolvedMoshaf[] = [];
  for (const r of reciters) {
    for (const m of r.moshaf ?? []) {
      if (m.id === moshafId) {
        const raw = (m.server ?? '').trim();
        if (!raw.startsWith('https://')) {
          throw new Error(`moshaf ${moshafId} has invalid server URL: ${raw}`);
        }
        matches.push({
          reciterId: r.id,
          moshafId: m.id,
          moshafName: m.name,
          server: raw.endsWith('/') ? raw : `${raw}/`,
          surahTotal: m.surah_total,
        });
      }
    }
  }
  if (matches.length === 0) {
    throw new Error(`mp3quran moshaf_id ${moshafId} not found in catalog`);
  }
  if (matches.length > 1) {
    throw new Error(`mp3quran moshaf_id ${moshafId} is duplicated (${matches.length} entries)`);
  }
  return matches[0];
}

export function audioUrlForSurah(serverBase: string, surah: number): string {
  const base = serverBase.endsWith('/') ? serverBase : `${serverBase}/`;
  return `${base}${String(surah).padStart(3, '0')}.mp3`;
}

export async function fetchMp3QuranReciters(
  fetchImpl: typeof fetch = fetch,
): Promise<Mp3QuranReciter[]> {
  const res = await fetchImpl(MP3QURAN_RECITERS_URL);
  if (!res.ok) throw new Error(`GET ${MP3QURAN_RECITERS_URL} -> HTTP ${res.status}`);
  const data = (await res.json()) as { reciters?: Mp3QuranReciter[] };
  if (!Array.isArray(data.reciters)) {
    throw new Error(`${MP3QURAN_RECITERS_URL}: missing reciters array`);
  }
  return data.reciters;
}

/**
 * Confirm an audio URL responds with HTTP 200 (HEAD, falling back to
 * a 1-byte GET only if the server rejects HEAD with 405).
 */
export async function verifyAudioUrl(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number }> {
  const head = await fetchImpl(url, { method: 'HEAD' });
  if (head.status === 200) return { ok: true, status: 200 };
  if (head.status === 405) {
    const get = await fetchImpl(url, { method: 'GET', headers: { Range: 'bytes=0-0' } });
    return { ok: get.status === 200 || get.status === 206, status: get.status };
  }
  return { ok: false, status: head.status };
}

export async function verifyBundledReciters(
  outRoot = 'public/data/reciters',
  surah = 1,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; results: { slug: string; moshafId: number | null; url: string; status: number; ok: boolean }[] }> {
  const index = JSON.parse(readFileSync(join(outRoot, 'index.json'), 'utf8')) as ReciterIndex;
  const pad = String(surah).padStart(3, '0');
  const results: { slug: string; moshafId: number | null; url: string; status: number; ok: boolean }[] = [];

  for (const entry of index.reciters) {
    const manifest = JSON.parse(
      readFileSync(join(outRoot, entry.manifest), 'utf8'),
    ) as ReciterManifest;
    const chapter = JSON.parse(
      readFileSync(join(outRoot, entry.slug, 'chapter', `${pad}.json`), 'utf8'),
    ) as CanonicalChapterFile;
    const url = chapter.audio_url;
    const check = await verifyAudioUrl(url, fetchImpl);
    results.push({
      slug: entry.slug,
      moshafId: manifest.mp3quranMoshafId ?? null,
      url,
      status: check.status,
      ok: check.ok,
    });
  }

  return { ok: results.every((r) => r.ok), results };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.includes('--verify-bundled')) {
    console.error('usage: resolve-audio.ts --verify-bundled [--out public/data/reciters] [--surah 1]');
    process.exit(1);
  }
  const outIdx = args.indexOf('--out');
  const outRoot = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : 'public/data/reciters';
  const surahIdx = args.indexOf('--surah');
  const surah = surahIdx >= 0 && args[surahIdx + 1] ? Number(args[surahIdx + 1]) : 1;

  const { ok, results } = await verifyBundledReciters(outRoot, surah);
  for (const r of results) {
    const tag = r.ok ? 'OK' : 'FAIL';
    console.log(`${tag} ${r.slug} (moshaf=${r.moshafId ?? 'none'}) HTTP ${r.status} ${r.url}`);
  }
  const passed = results.filter((r) => r.ok).length;
  console.log(`verified ${passed}/${results.length} bundled reciters (surah ${surah})`);
  if (!ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
