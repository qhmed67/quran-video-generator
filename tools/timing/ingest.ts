/**
 * Phase 2 ingest: downloads a third-party CC0 word-timing dataset, runs it
 * through the §C.2 normaliser and the §D scorer, and writes canonical
 * `qvg.timing.v1` chapter files + manifest + index + REPORT.md.
 *
 * Audio is never bundled (plan §B.2): files carry the provider URL and the
 * SHA-256 recorded by the source dataset so a consumer can verify it is
 * timing the same file. `--verify-audio-sample` optionally recomputes the
 * hash of a few surah MP3s and refuses to ship on mismatch.
 *
 * Usage:
 *   node --experimental-strip-types tools/timing/ingest.ts \
 *     [--slug muhammad-al-luhaidan] [--out public/data/reciters] \
 *     [--source-base https://raw.githubusercontent.com/its3li/quran-word-timings/main] \
 *     [--surahs 1,36,112] [--verify-audio-sample N]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyGuard } from './guard.ts';
import { normalizeChapter } from './normalize.ts';
import { scoreChapter } from './score.ts';
import { formatReport } from './report.ts';
import { appWordCount } from './schema.ts';
import type {
  CanonicalChapterFile,
  ExternalChapterFile,
  ReciterIndex,
  ReciterManifest,
} from './schema.ts';

interface SourceIndex {
  license: string;
  generated: string;
  reciters: {
    folder: string;
    name: string;
    nameArabic: string;
    source: string;
    sourceId: string;
    surahs: number;
    words: number;
    hours: number;
    flagged: number;
    files: { surah: number; audio: string; sha256: string; duration: number; words: number }[];
  }[];
}

interface SourceDetailFile {
  words: {
    ayah: string;
    repeat?: boolean;
    flags?: string[];
  }[];
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json() as Promise<T>;
}

async function fetchUthmaniCounts(surah: number): Promise<Map<string, number>> {
  const url = `https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${surah}&per_page=300`;
  const data = await fetchJson<{ verses: { verse_key: string; text_uthmani: string }[] }>(url);
  return new Map(data.verses.map((v) => [v.verse_key, appWordCount(v.text_uthmani)]));
}

async function headBytes(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    const len = res.headers.get('content-length');
    return len ? Number(len) : null;
  } catch {
    return null;
  }
}

async function sha256OfUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return createHash('sha256').update(buf).digest('hex');
}

function argValue(args: string[], name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const slug = argValue(args, '--slug', 'muhammad-al-luhaidan');
  const outRoot = argValue(args, '--out', 'public/data/reciters');
  const sourceBase = argValue(
    args,
    '--source-base',
    'https://raw.githubusercontent.com/its3li/quran-word-timings/main',
  );
  const onlySurahs = argValue(args, '--surahs', '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const verifySample = Number(argValue(args, '--verify-audio-sample', '0')) || 0;

  const index = await fetchJson<SourceIndex>(`${sourceBase}/index.json`);
  const reciterSrc = index.reciters.find((r) => r.folder === slug);
  if (!reciterSrc) throw new Error(`reciter ${slug} not in source index`);

  const mp3quranId = Number(reciterSrc.sourceId.split(':')[1] ?? NaN) || null;
  const retrievedAt = new Date().toISOString().slice(0, 10);
  const slugDir = join(outRoot, slug);
  const chapterDir = join(slugDir, 'chapter');
  mkdirSync(chapterDir, { recursive: true });

  const wanted = reciterSrc.files.filter(
    (f) => onlySurahs.length === 0 || onlySurahs.includes(f.surah),
  );
  const files: CanonicalChapterFile[] = [];
  let totalWords = 0;
  let totalFlagged = 0;

  for (const meta of wanted) {
    const pad = String(meta.surah).padStart(3, '0');
    const [external, detail, expected, bytes] = await Promise.all([
      fetchJson<ExternalChapterFile>(`${sourceBase}/data/${slug}/quran-com/${pad}.json`),
      fetchJson<SourceDetailFile>(`${sourceBase}/data/${slug}/timings/${pad}.json`).catch(
        () => ({ words: [] }) as SourceDetailFile,
      ),
      fetchUthmaniCounts(meta.surah),
      headBytes(meta.audio),
    ]);

    if (verifySample > 0 && meta.surah <= verifySample) {
      const actual = await sha256OfUrl(meta.audio);
      if (actual !== meta.sha256) {
        throw new Error(
          `audio hash mismatch for surah ${meta.surah}: source ${meta.sha256}, actual ${actual} — provider changed the file; aborting`,
        );
      }
    }

    const flagsByVerse = new Map<string, string[]>();
    const upstreamFlagsByVerse = new Map<string, string[]>();
    for (const w of detail.words) {
      const add = (flag: string) => {
        const list = flagsByVerse.get(w.ayah) ?? [];
        if (!list.includes(flag)) list.push(flag);
        flagsByVerse.set(w.ayah, list);
      };
      if (w.flags && w.flags.length > 0) {
        // The flag is the upstream dataset's, not ours: name it for its
        // source and keep the verbatim strings in upstreamFlags.
        add('upstream_flag');
        const list = upstreamFlagsByVerse.get(w.ayah) ?? [];
        for (const f of w.flags) if (!list.includes(f)) list.push(f);
        upstreamFlagsByVerse.set(w.ayah, list);
      }
      if (w.repeat) add('repeated');
    }

    const canonical = normalizeChapter(external, {
      reciter: {
        slug,
        name: reciterSrc.name,
        nameArabic: reciterSrc.nameArabic,
        mp3quranId,
        style: 'murattal',
        qiraa: 'hafs',
      },
      license: {
        id: index.license,
        attribution: null,
        source: `its3li/quran-word-timings`,
        retrievedAt,
      },
      provenance: {
        method: 'external',
        tool: null,
        version: null,
        generatedAt: index.generated,
        alignerConfidence: null,
      },
      audio: {
        url: meta.audio,
        sha256: meta.sha256,
        durationMs: Math.round(meta.duration * 1000),
        bytes,
      },
      flagsByVerse,
      upstreamFlagsByVerse,
    });

    // Ship guard on the normalised chapter: an ayah whose deduped
    // segment count differs from the canonical Uthmani token count, or
    // that fails the structural gates, degrades to ayah-level timing
    // (flagged, named in rejectedAyahs) rather than shipping wrong text.
    // The text is never edited to make the count fit.
    const { chapter: guardedChapter, rejected } = applyGuard(canonical, expected);
    Object.assign(canonical, guardedChapter);
    canonical.rejectedAyahs = rejected;
    const score = scoreChapter(canonical, { expectedWordCounts: expected });
    canonical.qc = {
      score: score.sts,
      provisional: score.provisional,
      coverage: score.m1,
      meanBoundaryErrorMs: score.m3MeanMs,
      p95BoundaryErrorMs: score.m3P95Ms,
      structuralViolations: canonical.qc.structuralViolations + score.structuralViolations,
      flaggedAyahs: score.flaggedAyahs,
    };
    // Ayahs the structural gates fail must not be trusted word-by-word by
    // the client: degrade just that ayah (plan §B.5 repair-ladder contract).
    for (const ayah of score.perAyah) {
      if (!ayah.structuralOk) {
        const t = canonical.timestamps.find((x) => x.verse_key === ayah.verseKey);
        if (t && !(t.flags ?? []).includes('needs_review')) {
          t.flags = [...(t.flags ?? []), 'needs_review'].sort();
        }
      }
    }

    const fileName = `${pad}.json`;
    writeFileSync(join(chapterDir, fileName), JSON.stringify(canonical));
    files.push(canonical);
    const words = canonical.timestamps.reduce((n, t) => n + (t.segments?.length ?? 0), 0);
    totalWords += words;
    totalFlagged += canonical.qc.flaggedAyahs;
    console.log(
      `surah ${pad}: ayahs=${score.ayahCount} M1=${score.m1?.toFixed(3) ?? 'n/a'} ` +
        `(${score.m1Matched}/${score.m1Total}) M2=${score.m2.toFixed(3)} M4=${score.m4.toFixed(3)} ` +
        `STS=${score.sts?.toFixed(3) ?? 'n/a'}${score.provisional ? '*' : ''}`,
    );
  }

  const minScore = files.reduce<number | null>(
    (min, f) => (f.qc.score === null ? min : min === null ? f.qc.score : Math.min(min, f.qc.score)),
    null,
  );
  const manifest: ReciterManifest = {
    schema: 'qvg.timing.v1',
    slug,
    name: reciterSrc.name,
    nameArabic: reciterSrc.nameArabic,
    mp3quranId,
    surahCount: files.length,
    wordCount: totalWords,
    hours: reciterSrc.hours,
    license: {
      id: index.license,
      attribution: null,
      source: 'its3li/quran-word-timings',
      retrievedAt,
    },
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

  // Preserve reciters ingested by other tools (e.g. quran-align) so
  // running this ingest does not erase them from the index.
  const preserved: ReciterIndex['reciters'] = [];
  if (existsSync(join(outRoot, 'index.json'))) {
    try {
      const existing = JSON.parse(
        readFileSync(join(outRoot, 'index.json'), 'utf8'),
      ) as ReciterIndex;
      if (Array.isArray(existing.reciters)) {
        for (const r of existing.reciters) if (r.slug !== slug) preserved.push(r);
      }
    } catch {
      // corrupt index: start fresh
    }
  }
  const reciterIndex: ReciterIndex = {
    reciters: [
      ...preserved,
      {
        slug,
        name: reciterSrc.name,
        nameArabic: reciterSrc.nameArabic,
        mp3quranId,
        license: manifest.license,
        manifest: `${slug}/manifest.json`,
      },
    ],
  };
  writeFileSync(join(outRoot, 'index.json'), JSON.stringify(reciterIndex, null, 2) + '\n');
  writeFileSync(join(slugDir, 'REPORT.md'), formatReport(manifest, files));
  console.log(`ingested ${files.length} surahs -> ${slugDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
