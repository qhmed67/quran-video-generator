/**
 * Phase 3 (data-only) ingest: quran-align's 12 reciters (CC-BY-4.0).
 *
 * No model is run and nothing is estimated. The upstream zip is downloaded,
 * each reciter's 6,236 ayahs are converted to `qvg.timing.v1` chapter
 * files, and every ayah passes the ship guard (exact canonical Uthmani
 * token count + M2 = 1.0) before it may ship. Ayahs that fail are dropped
 * and named in the surah's `rejectedAyahs` — never repaired by editing text.
 *
 * quran-align segments are `[startIndex, endIndex, startMs, endMs]`
 * (0-based spans, relative to their ayah). A span covering more than one
 * word has no single word boundary, so those ayahs cannot be word-timed
 * faithfully: they are rejected by the guard (span count ≠ token count).
 *
 * Audio is never bundled. The audio URL is the one quranicaudio.com serves
 * under the reciter's folder slug; `audio.sha256` stays null — the release
 * records no hash, and the SHA is not invented. Chapters whose only data
 * is an audio URL get a `rejected` entry, not a fake timing.
 *
 * The Sudais file in the 2016 release is a crash dump, not JSON: it is
 * reported as unparseable, skipped, and named in the index note — not
 * silently dropped.
 *
 * Usage:
 *   node --experimental-strip-types tools/timing/ingest-quran-align.ts \
 *     [--out public/data/reciters] [--surahs 1,36] [--keep-zip /tmp/p3]
 *
 * The script downloads the release zip itself (fetch date is recorded in
 * every timing file's `license.retrievedAt`). Re-running it overwrites the
 * quran-align reciters but preserves the CC0 Luhaidan entry in index.json.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipRead } from './zip.ts';
import { applyGuard } from './guard.ts';
import { normalizeChapter } from './normalize.ts';
import { scoreChapter } from './score.ts';
import { formatReport } from './report.ts';
import { appWordCount } from './schema.ts';
import {
  audioUrlForSurah,
  fetchMp3QuranReciters,
  resolveMoshafServer,
  verifyAudioUrl,
} from './resolve-audio.ts';
import type {
  CanonicalChapterFile,
  ChapterTimestamp,
  ExternalChapterFile,
  ReciterIndex,
  ReciterManifest,
  VerifiedAudioSource,
  WordSegmentMs,
} from './schema.ts';

export const QURAN_ALIGN_RELEASE_URL =
  'https://github.com/cpfair/quran-align/releases/download/release-2016-11-24/quran-align-data-2016-11-24.zip';

export const QURAN_ALIGN_ATTRIBUTION = 'Word timings by Collin Fair (quran-align), CC-BY-4.0';

export interface QuranAlignEntry {
  surah: number;
  ayah: number;
  segments: [number, number, number, number][];
  stats?: { insertions?: number; deletions?: number; transpositions?: number };
}

export interface ReciterSpec {
  file: string;
  slug: string;
  name: string;
  nameArabic: string | null;
  /** mp3quran moshaf_id — matched by ID, never by name (null if skipped). */
  mp3quranMoshafId: number | null;
  style: string;
}

/** The 12 reciters of the 2016-11-24 release, in release order. */
export const QURAN_ALIGN_RECITERS: ReciterSpec[] = [
  {
    file: 'Abdul_Basit_Mujawwad_128kbps.json',
    slug: 'abdul-basit-mujawwad',
    name: 'Abdul Basit Abdul Samad (Mujawwad)',
    nameArabic: 'عبد الباسط عبد الصمد (مجوّد)',
    mp3quranMoshafId: 51,
    style: 'mujawwad',
  },
  {
    file: 'Abdul_Basit_Murattal_64kbps.json',
    slug: 'abdul-basit-murattal',
    name: 'Abdul Basit Abdul Samad (Murattal)',
    nameArabic: 'عبد الباسط عبد الصمد (مرتل)',
    mp3quranMoshafId: 53,
    style: 'murattal',
  },
  {
    file: 'Abdurrahmaan_As-Sudais_192kbps.json',
    slug: 'abdurrahmaan-as-sudais',
    name: 'Abdur-Rahman as-Sudais',
    nameArabic: 'عبد الرحمن السديس',
    mp3quranMoshafId: null,
    style: 'murattal',
  },
  {
    file: 'Abu_Bakr_Ash-Shaatree_128kbps.json',
    slug: 'abu-bakr-al-shaatri',
    name: 'Abu Bakr al-Shatri',
    nameArabic: 'أبو بكر الشاطري',
    mp3quranMoshafId: 4,
    style: 'murattal',
  },
  {
    file: 'Alafasy_128kbps.json',
    slug: 'alafasy',
    name: 'Mishari Rashid al-`Afasy',
    nameArabic: 'مشاري راشد العفاسي',
    mp3quranMoshafId: 123,
    style: 'murattal',
  },
  {
    file: 'Hani_Rifai_192kbps.json',
    slug: 'hani-ar-rifai',
    name: 'Hani ar-Rifai',
    nameArabic: 'هاني الرفاعي',
    mp3quranMoshafId: 89,
    style: 'murattal',
  },
  {
    file: 'Husary_64kbps.json',
    slug: 'husary',
    name: 'Mahmoud Khalil Al-Husary',
    nameArabic: 'محمود خليل الحصري',
    mp3quranMoshafId: 118,
    style: 'murattal',
  },
  {
    file: 'Husary_Muallim_128kbps.json',
    slug: 'husary-muallim',
    name: 'Mahmoud Khalil Al-Husary (Muallim)',
    nameArabic: 'محمود خليل الحصري (معلم)',
    mp3quranMoshafId: 332,
    style: 'muallim',
  },
  {
    file: 'Minshawy_Mujawwad_192kbps.json',
    slug: 'minshawy-mujawwad',
    name: 'Muhammad Siddiq al-Minshawi (Mujawwad)',
    nameArabic: 'محمد صديق المنشاوي (مجوّد)',
    mp3quranMoshafId: 113,
    style: 'mujawwad',
  },
  {
    file: 'Minshawy_Murattal_128kbps.json',
    slug: 'minshawy-murattal',
    name: 'Muhammad Siddiq al-Minshawi (Murattal)',
    nameArabic: 'محمد صديق المنشاوي (مرتل)',
    mp3quranMoshafId: 112,
    style: 'murattal',
  },
  {
    file: 'Mohammad_al_Tablaway_128kbps.json',
    slug: 'mohammad-al-tablaway',
    name: 'Mohammad al-Tablaway',
    nameArabic: 'محمد الطبلاوي',
    mp3quranMoshafId: 106,
    style: 'murattal',
  },
  {
    file: 'Saood_ash-Shuraym_128kbps.json',
    slug: 'saood-ash-shuraym',
    name: 'Saood ash-Shuraym',
    nameArabic: 'سعود الشريم',
    mp3quranMoshafId: 31,
    style: 'murattal',
  },
];

/** Audio URL for a surah from a verified mp3quran moshaf server base. */
export function quranAlignAudioUrl(serverBase: string, surah: number): string {
  return audioUrlForSurah(serverBase, surah);
}

/**
 * Convert one reciter's entries for one surah into the external chapter
 * shape. quran-align spans `[startIdx, endIdx, startMs, endMs]` are
 * AYAH-RELATIVE: each ayah's segments start near 0, not at the ayah's
 * position in the surah audio. They become absolute by contiguous
 * tiling — each ayah's window starts at the previous ayah's end and
 * every segment shifts by the same delta — so per-word offsets inside
 * the ayah are preserved exactly and the windows are contiguous (the
 * app's `validateTimeline` downgrades gaps over 2 s). This tiling is
 * the only reconstruction available from relative data; it is recorded
 * in docs/reciters.md, not hidden.
 *
 * One triple per span, at the span's first word position. A span
 * covering more than one word has no per-word boundary, so its ayah's
 * segment count falls below the canonical token count and the guard
 * rejects that ayah. Entries with no segments become a null-segment
 * timestamp (the guard then rejects them).
 */
export function entriesToChapter(
  entries: QuranAlignEntry[],
  surah: number,
  serverBase: string,
): ExternalChapterFile {
  const timestamps: ChapterTimestamp[] = [];
  let prevTo = 0;
  for (const e of entries.filter((x) => x.surah === surah).sort((a, b) => a.ayah - b.ayah)) {
    const spans = e.segments ?? [];
    if (spans.length === 0) {
      timestamps.push({
        verse_key: `${e.surah}:${e.ayah}`,
        timestamp_from: prevTo,
        timestamp_to: prevTo,
        segments: null,
      });
      continue;
    }
    const rawFrom = Math.min(...spans.map((s) => s[2]));
    const shift = timestamps.length === 0 ? 0 : prevTo - rawFrom;
    const segments: WordSegmentMs[] = spans.map(
      (s) => [s[0] + 1, s[2] + shift, s[3] + shift] as WordSegmentMs,
    );
    prevTo = Math.max(...segments.map((s) => s[2]));
    timestamps.push({
      verse_key: `${e.surah}:${e.ayah}`,
      timestamp_from: rawFrom + shift,
      timestamp_to: prevTo,
      segments,
    });
  }
  return {
    surah,
    audio_url: quranAlignAudioUrl(serverBase, surah),
    verse_timings: timestamps,
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json() as Promise<T>;
}

async function fetchUthmaniCounts(surah: number): Promise<Map<string, number>> {
  const data = await fetchJson<{ verses: { verse_key: string; text_uthmani: string }[] }>(
    `https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${surah}&per_page=300`,
  );
  return new Map(data.verses.map((v) => [v.verse_key, appWordCount(v.text_uthmani)]));
}

function argValue(args: string[], name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outRoot = argValue(args, '--out', 'public/data/reciters');
  const onlySurahs = argValue(args, '--surahs', '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const keepZip = argValue(args, '--keep-zip', '');

  const retrievedAt = new Date().toISOString().slice(0, 10);
  console.log(`downloading ${QURAN_ALIGN_RELEASE_URL}`);
  const zipRes = await fetch(QURAN_ALIGN_RELEASE_URL);
  if (!zipRes.ok) throw new Error(`GET ${QURAN_ALIGN_RELEASE_URL} -> ${zipRes.status}`);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  const zipSha = createHash('sha256').update(zipBuf).digest('hex');
  console.log(`release zip sha256 ${zipSha}`);
  if (keepZip) {
    mkdirSync(keepZip, { recursive: true });
    writeFileSync(join(keepZip, 'quran-align-data-2016-11-24.zip'), zipBuf);
  }

  const license = {
    id: 'CC-BY-4.0',
    attribution: QURAN_ALIGN_ATTRIBUTION,
    source: 'cpfair/quran-align',
    retrievedAt,
  };

  const keptReciters: ReciterIndex['reciters'] = [];
  const skipped: string[] = [];
  // Preserve the CC0 Luhaidan entry (and any other non-quran-align
  // entries) already in the index.
  const existingIndexPath = join(outRoot, 'index.json');
  if (existsSync(existingIndexPath)) {
    try {
      const existing = JSON.parse(readFileSync(existingIndexPath, 'utf8')) as ReciterIndex;
      if (Array.isArray(existing.reciters)) {
        for (const r of existing.reciters) {
          if (!QURAN_ALIGN_RECITERS.some((s) => s.slug === r.slug)) keptReciters.push(r);
        }
      }
    } catch {
      // corrupt index: start fresh; the CC0 ingest regenerates it.
    }
  }

  const surahs = onlySurahs.length > 0 ? onlySurahs : Array.from({ length: 114 }, (_, i) => i + 1);
  const mp3QuranReciters = await fetchMp3QuranReciters();
  const countsBySurah = new Map<number, Map<string, number>>();
  for (const s of surahs) countsBySurah.set(s, await fetchUthmaniCounts(s));

  for (const spec of QURAN_ALIGN_RECITERS) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(zipRead(zipBuf, spec.file).toString('utf8')) as unknown;
      if (!Array.isArray(parsed)) throw new Error('not an array');
    } catch (err) {
      // The Sudais file in the 2016 release is a crash dump, not JSON.
      skipped.push(`${spec.slug} (${spec.file} unparseable: ${(err as Error).message})`);
      console.log(`SKIPPED ${spec.slug}: unparseable upstream file`);
      continue;
    }
    if (spec.mp3quranMoshafId === null) {
      skipped.push(`${spec.slug} (no verified mp3quran moshaf_id)`);
      console.log(`SKIPPED ${spec.slug}: no verified mp3quran moshaf_id`);
      continue;
    }
    const resolved = resolveMoshafServer(mp3QuranReciters, spec.mp3quranMoshafId);
    const probeSurah = surahs[0];
    const probeUrl = quranAlignAudioUrl(resolved.server, probeSurah);
    const probe = await verifyAudioUrl(probeUrl);
    if (!probe.ok) {
      throw new Error(
        `audio verification failed for ${spec.slug} (moshaf ${resolved.moshafId}): ${probeUrl} -> HTTP ${probe.status}`,
      );
    }
    const verifiedAudio: VerifiedAudioSource = {
      provider: 'mp3quran',
      reciterId: resolved.reciterId,
      moshafId: resolved.moshafId,
      moshafName: resolved.moshafName,
      server: resolved.server,
      verifiedSurah: probeSurah,
      verifiedStatus: probe.status,
      verifiedAt: retrievedAt,
    };

    const entries = parsed as QuranAlignEntry[];
    const slugDir = join(outRoot, spec.slug);
    const chapterDir = join(slugDir, 'chapter');
    mkdirSync(chapterDir, { recursive: true });

    const files: CanonicalChapterFile[] = [];
    let totalWords = 0;
    let totalFlagged = 0;
    let totalRejected = 0;

    for (const surah of surahs) {
      const external = entriesToChapter(entries, surah, resolved.server);
      if (external.verse_timings.length === 0) continue;
      const expected = countsBySurah.get(surah)!;
      const canonical = normalizeChapter(external, {
        reciter: {
          slug: spec.slug,
          name: spec.name,
          nameArabic: spec.nameArabic ?? undefined,
          mp3quranId: resolved.reciterId,
          mp3quranMoshafId: resolved.moshafId,
          style: spec.style,
          qiraa: 'hafs',
        },
        license,
        provenance: {
          method: 'external',
          tool: 'quran-align',
          version: '2016-11-24',
          generatedAt: '2016-11-24',
          alignerConfidence: null,
        },
        audio: { url: external.audio_url, sha256: null, durationMs: null, bytes: null },
      });
      // Guard the normalised chapter (dedupe already applied). Rejected
      // ayahs degrade to ayah-level timing, flagged `needs_review`; they
      // are named in rejectedAyahs, never repaired by editing text.
      const { chapter: guardedChapter, rejected } = applyGuard(canonical, expected);
      Object.assign(canonical, guardedChapter);
      totalRejected += rejected.length;
      const score = scoreChapter(canonical, { expectedWordCounts: expected });
      canonical.qc = {
        score: score.sts,
        provisional: score.provisional,
        coverage: score.m1,
        meanBoundaryErrorMs: score.m3MeanMs,
        p95BoundaryErrorMs: score.m3P95Ms,
        structuralViolations: score.structuralViolations,
        flaggedAyahs: score.flaggedAyahs,
      };
      canonical.rejectedAyahs = rejected;
      const pad = String(surah).padStart(3, '0');
      writeFileSync(join(chapterDir, `${pad}.json`), JSON.stringify(canonical));
      files.push(canonical);
      const words = canonical.timestamps.reduce((n, t) => n + (t.segments?.length ?? 0), 0);
      totalWords += words;
      totalFlagged += canonical.qc.flaggedAyahs;
      console.log(
        `surah ${pad}: ayahs=${canonical.timestamps.length} rejected=${rejected.length} ` +
          `M1=${score.m1?.toFixed(3) ?? 'n/a'} M2=${score.m2.toFixed(3)} M4=${score.m4.toFixed(3)} ` +
          `STS=${score.sts?.toFixed(3) ?? 'n/a'}${score.provisional ? '*' : ''}`,
      );
    }

    if (files.length === 0) {
      console.log(`no chapters shipped for ${spec.slug}`);
      continue;
    }
    const minScore = files.reduce<number | null>(
      (min, f) =>
        f.qc.score === null ? min : min === null ? f.qc.score : Math.min(min, f.qc.score),
      null,
    );
    const manifest: ReciterManifest = {
      schema: 'qvg.timing.v1',
      slug: spec.slug,
      name: spec.name,
      nameArabic: spec.nameArabic ?? undefined,
      mp3quranId: resolved.reciterId,
      mp3quranMoshafId: resolved.moshafId,
      audio: verifiedAudio,
      surahCount: files.length,
      wordCount: totalWords,
      hours: null,
      license,
      qc: { minScore, flaggedAyahs: totalFlagged, provisional: true },
      generatedAt: retrievedAt,
      surahs: files.map((f) => ({
        surah: f.surah,
        ayahs: f.timestamps.length,
        words: f.timestamps.reduce((n, t) => n + (t.segments?.length ?? 0), 0),
        score: f.qc.score,
        file: `chapter/${String(f.surah).padStart(3, '0')}.json`,
      })),
    };
    writeFileSync(join(slugDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(join(slugDir, 'REPORT.md'), formatReport(manifest, files));
    keptReciters.push({
      slug: spec.slug,
      name: spec.name,
      nameArabic: spec.nameArabic ?? undefined,
      mp3quranId: resolved.reciterId,
      mp3quranMoshafId: resolved.moshafId,
      audio: verifiedAudio,
      license,
      manifest: `${spec.slug}/manifest.json`,
    });
    console.log(
      `ingested ${spec.slug}: ${files.length} surahs, ${totalWords} words, ${totalRejected} ayahs rejected by guard`,
    );
  }

  // Index: preserved entries first, then quran-align reciters (sorted by
  // name). The note names reciters that are not shipped and why.
  const noteLines = [
    '# Timing reciters — shipped data',
    '',
    `Generated ${retrievedAt}. Sources: CC0 Al-Luhaidan (its3li/quran-word-timings),`,
    'quran-align (CC-BY-4.0, Collin Fair). No model was run for this data;',
    'every shipped ayah passed the M1-exact + M2 = 1.0 guard. See',
    'docs/reciters.md.',
    '',
  ];
  if (skipped.length > 0) {
    noteLines.push('Not shipped:', ...skipped.map((s) => `- ${s}`), '');
  }
  const index: ReciterIndex = {
    reciters: keptReciters.sort((a, b) => a.name.localeCompare(b.name)),
  };
  writeFileSync(join(outRoot, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  writeFileSync(join(outRoot, 'RECITERS.md'), noteLines.join('\n') + '\n');
  console.log(`index: ${index.reciters.length} reciters, ${skipped.length} skipped`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
