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
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CanonicalChapterFile, ReciterIndex, ReciterManifest } from './schema.ts';

export const MP3QURAN_RECITERS_URL = 'https://www.mp3quran.net/api/v3/reciters?language=eng';
/** Maximum tolerated |timing duration - served audio duration| (Part 1 gate). */
export const DURATION_TOLERANCE_SECONDS = 1.0;

export interface DurationMatchResult {
  ok: boolean;
  timingSeconds: number;
  audioSeconds: number;
  /** audioSeconds - timingSeconds, raw (includes trailing silence). */
  deltaSeconds: number;
  deltaPercent: number;
  /** Silence between the last timed segment's end and the end of the file, if measured. */
  trailingSilenceSeconds?: number;
  /** audioSeconds - trailingSilenceSeconds - timingSeconds: the mismatch that matters. */
  effectiveDeltaSeconds?: number;
  reason: string | null;
}

/**
 * Cap on how much terminal silence the probe may excuse: mp3quran files
 * routinely append a pause after the last ayah (MEASURED 2026-12-30/31
 * surah 36, ffmpeg silencedetect -40dB d=0.3: Luhaidan 2.915 s, Alafasy
 * 0.900 s, husary-muallim 3.760 s, husary 3.736 s, hani-ar-rifai 7.226 s,
 * minshawy-mujawwad 0.75 s; in each case the detected onset of the last
 * word is within 40-165 ms of its segment start, so the excess is
 * silence, not missing speech). Silence alone never fails the gate:
 * only the mismatch left after it is subtracted counts. Tolerance stays
 * 1.0 s (unchanged); this only stops measuring silence as misalignment.
 * The cap is 10 s: the largest terminal silence measured across all
 * 12 bundled reciters' surah 36 is 7.23 s. A gap beyond the cap is
 * treated as unmeasured and judged raw.
 */
export const TRAILING_SILENCE_LIMIT_SECONDS = 10.0;

export function checkDurationMatch(
  timingSeconds: number,
  audioSeconds: number,
  toleranceSeconds = DURATION_TOLERANCE_SECONDS,
  opts: { trailingSilenceSeconds?: number } = {},
): DurationMatchResult {
  const deltaSeconds = audioSeconds - timingSeconds;
  const deltaPercent = timingSeconds > 0 ? (deltaSeconds / timingSeconds) * 100 : 0;
  // Measure trailing silence separately: only the gap that remains after
  // silence is subtracted is treated as misalignment. Unmeasured silence
  // (the plain-verify path) keeps the raw-comparison behaviour.
  const trailingSilenceSeconds = opts.trailingSilenceSeconds;
  const effectiveDelta =
    trailingSilenceSeconds === undefined ? deltaSeconds : deltaSeconds - trailingSilenceSeconds;
  const ok = Math.abs(effectiveDelta) <= toleranceSeconds;
  const reason = ok
    ? null
    : trailingSilenceSeconds === undefined
      ? `duration mismatch: timing ${timingSeconds.toFixed(2)}s vs audio ${audioSeconds.toFixed(2)}s (delta ${deltaSeconds >= 0 ? '+' : ''}${deltaSeconds.toFixed(2)}s, ${deltaPercent >= 0 ? '+' : ''}${deltaPercent.toFixed(1)}% > ±${toleranceSeconds.toFixed(1)}s)`
      : `duration mismatch: timing ${timingSeconds.toFixed(2)}s vs audio ${audioSeconds.toFixed(2)}s (delta ${deltaSeconds >= 0 ? '+' : ''}${deltaSeconds.toFixed(2)}s, trailing silence ${trailingSilenceSeconds.toFixed(2)}s, effective delta ${effectiveDelta >= 0 ? '+' : ''}${effectiveDelta.toFixed(2)}s > ±${toleranceSeconds.toFixed(1)}s)`;
  return {
    ok,
    timingSeconds,
    audioSeconds,
    deltaSeconds,
    deltaPercent,
    ...(trailingSilenceSeconds !== undefined
      ? { trailingSilenceSeconds, effectiveDeltaSeconds: effectiveDelta }
      : {}),
    reason,
  };
}

/**
 * Measure the silence between the last timed segment's end and the end of
 * the served MP3 by running ffprobe/ffmpeg silencedetect at -40 dB,
 * d=0.3 s (the same parameters as the manual MEASURED checks). Returns the
 * silence duration in seconds (0 when no terminal silence is detected),
 * or null when the audio cannot be decoded locally. The result is
 * therefore a MEASURED property of the file, never an assumption.
 */
export function probeTrailingSilenceSeconds(url: string): number | null {
  let stderr: string;
  try {
    const res = spawnSync(
      'ffmpeg',
      ['-hide_banner', '-i', url, '-af', 'silencedetect=noise=-40dB:d=0.3', '-f', 'null', '-'],
      { timeout: 30_000, encoding: 'utf8' },
    );
    if (res.error) return null; // ffmpeg/ffprobe unavailable or timed out
    if (res.status !== 0 && res.status !== null) return null; // undecodable input
    stderr = res.stderr ?? '';
  } catch {
    return null;
  }
  // The terminal silence is the one that runs to EOF: its silence_end is
  // reported as the file duration and its duration is the exact trailing
  // silence. Fall back to (duration - last silence_start) only if the
  // silence_end line was not emitted.
  const ends = [...stderr.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)];
  if (ends.length > 0) {
    return Math.max(0, Number(ends[ends.length - 1][2]));
  }
  const starts = [...stderr.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  if (starts.length === 0) return 0;
  try {
    return Math.max(0, probeAudioDurationSeconds(url) - starts[starts.length - 1]);
  } catch {
    return null;
  }
}

export function probeAudioDurationSeconds(url: string): number {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      url,
    ],
    { timeout: 25_000, encoding: 'utf8' },
  ).trim();
  const seconds = Number(out);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`ffprobe returned invalid duration for ${url}: ${out}`);
  }
  return seconds;
}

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
export function resolveMoshafServer(reciters: Mp3QuranReciter[], moshafId: number): ResolvedMoshaf {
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
  opts: {
    checkDuration?: boolean;
    probeDuration?: (url: string) => number;
    probeTrailingSilence?: (url: string) => number | null;
  } = {},
): Promise<{
  ok: boolean;
  results: {
    slug: string;
    moshafId: number | null;
    granularity: string;
    url: string;
    status: number;
    duration?: DurationMatchResult;
    /** Set when the reciter's timing is from a different recording. */
    durationExemption?: string;
    ok: boolean;
  }[];
}> {
  const index = JSON.parse(readFileSync(join(outRoot, 'index.json'), 'utf8')) as ReciterIndex;
  const pad = String(surah).padStart(3, '0');
  const probe = opts.probeDuration ?? probeAudioDurationSeconds;
  const results: {
    slug: string;
    moshafId: number | null;
    granularity: string;
    url: string;
    status: number;
    duration?: DurationMatchResult;
    ok: boolean;
  }[] = [];

  for (const entry of index.reciters) {
    const manifest = JSON.parse(
      readFileSync(join(outRoot, entry.manifest), 'utf8'),
    ) as ReciterManifest;
    const chapter = JSON.parse(
      readFileSync(join(outRoot, entry.slug, 'chapter', `${pad}.json`), 'utf8'),
    ) as CanonicalChapterFile;
    const url = chapter.audio_url;
    const granularity = chapter.granularity ?? manifest.granularity ?? 'word';
    // Whether this reciter's timing is aligned to the audio being served.
    // Granularity is the wrong key for that question: a reciter demoted to
    // ayah-level still serves its ayah windows, and drift there still breaks
    // caption sync. Only a reciter whose timing comes from a different
    // recording (abdul-basit-murattal) is exempt, and it says so explicitly.
    const alignedToServedAudio = manifest.timingAlignedToServedAudio !== false;
    const check = await verifyAudioUrl(url, fetchImpl);
    let duration: DurationMatchResult | undefined;
    let durationOk = true;
    if (opts.checkDuration && check.ok && chapter.timestamps.length > 0) {
      const timingSeconds = chapter.timestamps[chapter.timestamps.length - 1].timestamp_to / 1000;
      const audioSeconds = probe(url);
      // Word-timing reciters only: the served MP3 ends with a measured
      // pause after the last ayah. Measure that terminal silence and
      // exclude it; only the remaining mismatch is judged against ±1.0s.
      // If the probe fails, fall back to the raw comparison (never assume
      // silence that was not measured).
      let trailingSilenceSeconds: number | undefined;
      if (alignedToServedAudio) {
        const probeSilence = opts.probeTrailingSilence ?? probeTrailingSilenceSeconds;
        const measured = probeSilence(url);
        if (
          measured !== null &&
          Number.isFinite(measured) &&
          measured >= 0 &&
          measured <= TRAILING_SILENCE_LIMIT_SECONDS
        ) {
          trailingSilenceSeconds = measured;
        }
      }
      duration = checkDurationMatch(timingSeconds, audioSeconds, DURATION_TOLERANCE_SECONDS, {
        trailingSilenceSeconds,
      });
      // Any reciter whose timing is aligned to the served audio MUST pass
      // ±1.0s, whatever its granularity. A reciter whose timing comes from a
      // different recording is exempt by its own flag, not by its granularity.
      if (alignedToServedAudio && !duration.ok) {
        durationOk = false;
      }
    }
    results.push({
      slug: entry.slug,
      moshafId: manifest.mp3quranMoshafId ?? null,
      granularity,
      url,
      status: check.status,
      ...(duration ? { duration } : {}),
      ...(alignedToServedAudio
        ? {}
        : {
            durationExemption:
              'timing comes from a different recording than the audio served; there is nothing to compare it against, so the duration check does not apply',
          }),
      ok: check.ok && durationOk,
    });
  }

  return { ok: results.every((r) => r.ok), results };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.includes('--verify-bundled')) {
    console.error(
      'usage: resolve-audio.ts --verify-bundled [--out public/data/reciters] [--surah 1] [--check-duration]',
    );
    process.exit(1);
  }
  const outIdx = args.indexOf('--out');
  const outRoot = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : 'public/data/reciters';
  const surahIdx = args.indexOf('--surah');
  const surah = surahIdx >= 0 && args[surahIdx + 1] ? Number(args[surahIdx + 1]) : 1;
  const checkDuration = args.includes('--check-duration');

  const { ok, results } = await verifyBundledReciters(outRoot, surah, fetch, { checkDuration });
  for (const r of results) {
    const tag = r.ok ? 'OK' : 'FAIL';
    const durNote = r.duration
      ? ` | timing=${r.duration.timingSeconds.toFixed(2)}s audio=${r.duration.audioSeconds.toFixed(2)}s delta=${r.duration.deltaSeconds >= 0 ? '+' : ''}${r.duration.deltaSeconds.toFixed(2)}s${r.duration.trailingSilenceSeconds !== undefined ? ` trailingSilence=${r.duration.trailingSilenceSeconds.toFixed(2)}s effectiveDelta=${r.duration.effectiveDeltaSeconds !== undefined && r.duration.effectiveDeltaSeconds >= 0 ? '+' : ''}${r.duration.effectiveDeltaSeconds?.toFixed(2)}s` : ''} (${r.duration.ok ? 'MATCH' : 'MISMATCH'})`
      : '';
    const exemptNote = r.durationExemption ? ` | EXEMPT: ${r.durationExemption}` : '';
    console.log(
      `${tag} ${r.slug} [${r.granularity}] (moshaf=${r.moshafId ?? 'none'}) HTTP ${r.status}${durNote}${exemptNote} ${r.url}`,
    );
  }
  const passed = results.filter((r) => r.ok).length;
  const durMatched = results.filter((r) => r.duration?.ok).length;
  console.log(
    `verified ${passed}/${results.length} bundled reciters (surah ${surah})` +
      (checkDuration
        ? `, duration-match ±${DURATION_TOLERANCE_SECONDS.toFixed(1)}s: ${durMatched}/${results.length}`
        : ''),
  );
  if (!ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
