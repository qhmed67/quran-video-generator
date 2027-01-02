/**
 * Part 2 Option B — derive absolute word positions inside the served
 * mp3quran surah MP3 using `mp3quran.net/api/v3/ayat_timing`.
 *
 * Places each ayah's quran-align word spans inside that ayah's real
 * `[start_time, end_time]` window in the served MP3, scaling
 * proportionally (`scaleFactor = trueDur / oldDur`).
 *
 * HONESTY: This is CHOSEN / derived, NEVER presented as measured.
 * Every derived ayah carries its `scaleFactor`, and every derived
 * chapter/manifest carries `wordTiming.kind = 'derived'` and
 * `provenance.method = 'derived'`.
 *
 * Usage:
 *   node --experimental-strip-types tools/timing/derive-ayat-timing.ts --slug alafasy --read 123
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  CanonicalChapterFile,
  ReciterIndex,
  ReciterManifest,
  WordSegmentMs,
  WordTimingMeta,
} from './schema.ts';

export interface AyatTimingEntry {
  ayah: number;
  start_time: number;
  end_time: number;
}

/** Pure derivation of one ayah's segments into its true `[trueStart, trueEnd]` window. */
export function scaleAyahSegments(
  segments: WordSegmentMs[],
  oldStart: number,
  oldEnd: number,
  trueStart: number,
  trueEnd: number,
): { segments: WordSegmentMs[]; scaleFactor: number } {
  const oldDur = oldEnd - oldStart;
  const trueDur = trueEnd - trueStart;
  if (!(oldDur > 0) || !(trueDur > 0)) {
    throw new Error(`invalid ayah window durations: old=${oldDur}ms true=${trueDur}ms`);
  }
  const scaleFactor = trueDur / oldDur;
  const scaled: WordSegmentMs[] = segments.map(([wi, s, e]) => [
    wi,
    Math.round(trueStart + (s - oldStart) * scaleFactor),
    Math.round(trueStart + (e - oldStart) * scaleFactor),
  ]);
  return { segments: scaled, scaleFactor: Number(scaleFactor.toFixed(4)) };
}

async function fetchAyatTiming(readId: number, surah: number): Promise<AyatTimingEntry[]> {
  const url = `https://www.mp3quran.net/api/v3/ayat_timing?surah=${surah}&read=${readId}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) throw new Error(`${url}: expected array`);
  return (data as AyatTimingEntry[]).filter((a) => typeof a.ayah === 'number' && a.ayah >= 1);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/**
 * Writes the derived provenance back into the reciter index, when the out
 * root has one. A scratch root (one reciter's chapter files copied out to be
 * scored against a reference) has no index, and that is a normal run: the
 * chapter files and the manifest are the output. Returns what happened so the
 * caller can say it plainly instead of throwing ENOENT.
 */
export function writeIndexUpdate(
  outRoot: string,
  slug: string,
  wordTiming: WordTimingMeta,
): 'updated' | 'no-index' | 'no-entry' {
  const indexPath = join(outRoot, 'index.json');
  if (!existsSync(indexPath)) return 'no-index';
  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as ReciterIndex;
  const entry = index.reciters.find((r) => r.slug === slug);
  if (!entry) return 'no-entry';
  entry.granularity = 'word';
  entry.wordTiming = wordTiming;
  writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
  return 'updated';
}

/**
 * The window a canonical ayah's words are scaled into.
 *
 * mp3quran's `ayat_timing` does not always start an ayah where the canonical
 * text does. Surah 1 is the clear case: its entry for ayah 1 runs from 0 ms,
 * covering the basmala, while the canonical 1:1 starts after it (5400 ms in
 * the CC0 alignment). Scaling the canonical words into 0-8930 ms moved 1:1's
 * first word to 0 ms and stretched the ayah by 2.45x.
 *
 * When a source window starts before the canonical one, the leading audio is
 * not this ayah's, so the target starts at the canonical start. The clamp is
 * reported, never silent. A source window that starts later, or that does not
 * cover at least half the canonical ayah, is left alone: there the sources
 * disagree about the ayah itself, and pretending otherwise would invent
 * timing.
 */
/** A lead shorter than this is an inter-ayah gap, not leading material. */
const LEAD_CLAMP_MIN_MS = 1000;

export function targetWindow(
  canonStart: number,
  canonEnd: number,
  srcStart: number,
  srcEnd: number,
): { start: number; end: number; clampedLeadMs: number } {
  const lead = canonStart - srcStart;
  if (lead < LEAD_CLAMP_MIN_MS) return { start: srcStart, end: srcEnd, clampedLeadMs: 0 };
  const canonDur = canonEnd - canonStart;
  const covered = srcEnd - canonStart;
  if (canonDur > 0 && covered >= canonDur * 0.5) {
    return { start: canonStart, end: srcEnd, clampedLeadMs: lead };
  }
  return { start: srcStart, end: srcEnd, clampedLeadMs: 0 };
}

/**
 * Maps canonical ayat to `ayat_timing` entries by ayah key, never by position.
 * Entries the canonical chapter has no ayah for (a basmala row numbered 0, or
 * a numbering that runs past the chapter) are skipped and returned, so the
 * caller can record that they were dropped instead of silently shifting every
 * later ayah by one.
 */
export function matchAyatToVerses<T extends { verse_key: string }>(
  verses: readonly T[],
  entries: readonly AyatTimingEntry[],
): { byKey: Map<string, AyatTimingEntry>; skippedAyahs: number[] } {
  const wanted = new Set(verses.map((v) => Number(v.verse_key.split(':')[1])));
  const byKey = new Map<string, AyatTimingEntry>();
  const skippedAyahs: number[] = [];
  for (const e of entries) {
    if (!wanted.has(e.ayah)) {
      skippedAyahs.push(e.ayah);
      continue;
    }
    byKey.set(String(e.ayah), e);
  }
  return { byKey, skippedAyahs };
}

async function main(): Promise<void> {
  const slug = arg('slug');
  const readId = Number(arg('read'));
  const outRoot = arg('out') ?? 'public/data/reciters';
  if (!slug || !Number.isInteger(readId) || readId <= 0) {
    console.error('usage: derive-ayat-timing.ts --slug <slug> --read <mp3quranReadId>');
    process.exit(1);
  }

  const today = new Date().toISOString().slice(0, 10);
  const manifestPath = join(outRoot, slug, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ReciterManifest;
  const allScales: number[] = [];
  let derivedSurahs = 0;

  for (const s of manifest.surahs) {
    const chPath = join(outRoot, slug, s.file);
    const ch = JSON.parse(readFileSync(chPath, 'utf8')) as CanonicalChapterFile;
    const ayat = await fetchAyatTiming(readId, s.surah);
    const { byKey, skippedAyahs } = matchAyatToVerses(ch.timestamps, ayat);
    if (skippedAyahs.length > 0) {
      console.log(
        `${slug} surah ${s.surah}: skipped ${skippedAyahs.length} ayat_timing row(s) the canonical chapter has no ayah for: ${skippedAyahs.join(', ')}`,
      );
    }
    let clamped = 0;

    for (const t of ch.timestamps) {
      const ayahNum = Number(t.verse_key.split(':')[1]);
      const a = byKey.get(String(ayahNum));
      if (!a || !(a.end_time > a.start_time)) {
        t.segments = null;
        t.flags = [...new Set([...(t.flags ?? []), 'needs_review', 'missing-ayat-timing'])].sort();
        continue;
      }
      const oldStart = t.timestamp_from;
      const oldEnd = t.timestamp_to;
      const win = targetWindow(oldStart, oldEnd, a.start_time, a.end_time);
      if (win.clampedLeadMs > 0) {
        clamped += 1;
        t.flags = [...new Set([...(t.flags ?? []), 'source-window-clamped'])].sort();
        console.log(
          `${slug} surah ${s.surah} ${t.verse_key}: source window starts ${win.clampedLeadMs} ms before the canonical ayah; clamped`,
        );
      }
      t.timestamp_from = win.start;
      t.timestamp_to = win.end;
      if (t.segments && t.segments.length > 0 && oldEnd > oldStart) {
        const { segments, scaleFactor } = scaleAyahSegments(
          t.segments,
          oldStart,
          oldEnd,
          win.start,
          win.end,
        );
        t.segments = segments;
        t.scaleFactor = scaleFactor;
        allScales.push(scaleFactor);
      }
    }

    ch.granularity = 'word';
    delete ch.wordTimingReason;
    ch.provenance = {
      ...ch.provenance,
      method: 'derived',
      tool: 'quran-align + mp3quran ayat_timing',
      generatedAt: today,
      alignerConfidence: null,
    };
    writeFileSync(chPath, JSON.stringify(ch));
    derivedSurahs += 1;
    if (s.surah % 20 === 0 || s.surah === 1 || s.surah === 36 || s.surah === 114) {
      console.log(
        `derived ${slug} surah ${String(s.surah).padStart(3, '0')} (${ayat.length} ayat_timing rows)`,
      );
    }
  }

  allScales.sort((a, b) => a - b);
  const med = allScales[Math.floor(allScales.length / 2)] ?? 1;
  const wordTiming: WordTimingMeta = {
    status: 'word',
    kind: 'derived',
    method: `derived: quran-align word spans scaled into mp3quran ayat_timing (read=${readId}) windows; scale min=${allScales[0]} median=${med} max=${allScales[allScales.length - 1]}`,
    // No cross-check is recorded here: the waveform boundary offsets for
    // this reciter are measured separately (tools/timing/check-boundary.py
    // against the served surah-36 MP3) and written into the manifest and
    // docs/timing.md by the operator. Until then this stays null, never
    // a borrowed number from another reciter.
    reference: null,
    reason: null,
  };
  manifest.granularity = 'word';
  manifest.wordTiming = wordTiming;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  // Stamp provenance on every chapter file so the app reads `kind` from
  // the file it actually fetches, not just from the manifest.
  for (const s of manifest.surahs) {
    const chPath = join(outRoot, slug, s.file);
    const ch = JSON.parse(readFileSync(chPath, 'utf8')) as CanonicalChapterFile;
    ch.wordTiming = wordTiming;
    delete ch.wordTimingReason;
    writeFileSync(chPath, JSON.stringify(ch));
  }

  // A scratch root (a copy of one reciter's chapter files, used to measure the
  // derivation against a reference) has no index.json. That is a valid run,
  // not a failure: the chapter files and the manifest are the output, and the
  // index is only updated when one is actually there. Exiting non-zero here
  // used to make a correct scratch derivation look broken.
  const indexResult = writeIndexUpdate(outRoot, slug, wordTiming);
  if (indexResult === 'no-index') {
    console.log(`no index.json under ${outRoot}; skipped index update (scratch root)`);
  } else if (indexResult === 'no-entry') {
    console.log(`no index entry for ${slug}; skipped index update`);
  }
  console.log(
    `DONE: derived ${derivedSurahs} surahs for ${slug} (read=${readId}); scale min=${allScales[0]} median=${med} max=${allScales[allScales.length - 1]}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
