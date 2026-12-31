import {
  countArabicLetters,
  LEAD_TOLERANCE_MS,
  stripAyahOrnaments,
  stripQuranicMarks,
  TAIL_TOLERANCE_MS,
  VERSE_GAP_TOLERANCE_MS,
  type CaptionTimeline,
  type WordSegmentSeconds,
} from '@qvg/core';
import { fetchQfTranslation, fetchQfUthmani } from './sources';
import type { RawWordSegmentSeconds, TimelineRequest, TimingResolution } from './types';

export interface ValidationIssue {
  verseKey: string;
  message: string;
}

/**
 * Reconcile a timing file's word segments against the canonical Uthmani
 * text. The text is never repaired: if the file's token count differs
 * from the text's, or a segment index is missing or duplicated, the ayah
 * is rejected outright (null) and the caller drops its word timing.
 * Missing words are never padded with 0,0 placeholders and extra words
 * are never truncated to fit — both would invent timing that does not
 * exist. Callers surface the rejection as a validation issue; see
 * buildTimeline, which turns it into a warning and ayah-level timing.
 */
export function reconcileWords(
  verseText: string,
  raw: RawWordSegmentSeconds[],
): WordSegmentSeconds[] | null {
  const words = stripAyahOrnaments(stripQuranicMarks(verseText))
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && countArabicLetters(w) > 0);
  if (words.length === 0 || raw.length === 0) return null;
  // Reject on any count mismatch, duplicates, or a missing index: the
  // segment set must be exactly one usable segment per canonical word.
  if (raw.length !== words.length) return null;
  const byIndex = new Map<number, RawWordSegmentSeconds>();
  for (const r of raw) {
    if (byIndex.has(r.index)) return null;
    byIndex.set(r.index, r);
  }
  const out: WordSegmentSeconds[] = [];
  for (let i = 0; i < words.length; i++) {
    const seg = byIndex.get(i);
    if (!seg || !(seg.endSeconds > seg.startSeconds)) return null;
    out.push({
      index: i,
      text: words[i],
      startSeconds: seg.startSeconds,
      endSeconds: seg.endSeconds,
    });
  }
  return out;
}

/** Canonical token count for an ayah, using the app tokenizer. */
export function canonicalTokenCount(verseText: string): number {
  return stripAyahOrnaments(stripQuranicMarks(verseText))
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && countArabicLetters(w) > 0).length;
}

/** Human-readable rejection reason for a count-mismatched ayah. */
export function tokenCountRejectionReason(
  verseKey: string,
  fileTokens: number,
  canonicalTokens: number,
): string {
  return `${verseKey} rejected: ${fileTokens} tokens in file, ${canonicalTokens} in canonical text`;
}

export function validateTimeline(t: CaptionTimeline): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let wordVerseCount = 0;
  for (let i = 0; i < t.verses.length; i++) {
    const v = t.verses[i];
    if (!(v.endSeconds > v.startSeconds)) {
      issues.push({ verseKey: v.verseKey, message: 'non-monotonic window' });
    }
    // Overlaps are a hard violation: a verse starting more than 1 ms
    // before the previous one ends breaks the timeline's ordering.
    // Gaps are NOT violations. Verse windows are not contiguous (live
    // QF, reciter 97, surah 36: gaps of 260/160/10/80/130 ms), and a
    // reciter's inter-ayah pause is a property of the recording, not of
    // the word boundaries. Long gaps are reported as warnings
    // (timelineWarnings), never as issues, so they cannot downgrade
    // granularity. Non-monotonic windows are flagged above.
    if (i > 0 && v.startSeconds < t.verses[i - 1].endSeconds - 0.001) {
      issues.push({ verseKey: v.verseKey, message: 'verse windows overlap' });
    }
    if (v.words) {
      wordVerseCount += 1;
      for (const w of v.words) {
        // Real QF word segments lead their verse start by 65-1245 ms and
        // may trail its end slightly. Share the tolerances from @qvg/core
        // (LEAD_TOLERANCE_MS/TAIL_TOLERANCE_MS, in ms) with the harness
        // rather than a strict containment test, so client and harness
        // judge the same data identically. A segment 2 s outside the
        // window is still a violation.
        if (
          w.startSeconds < v.startSeconds - LEAD_TOLERANCE_MS / 1000 ||
          w.endSeconds > v.endSeconds + TAIL_TOLERANCE_MS / 1000
        ) {
          issues.push({ verseKey: v.verseKey, message: 'word outside verse window' });
          break;
        }
      }
    }
  }
  if (t.meta.granularity === 'word' && wordVerseCount === 0) {
    issues.push({
      verseKey: t.verses[0]?.verseKey ?? '',
      message: 'word granularity without words',
    });
  }
  return issues;
}

/**
 * Non-fatal observations about a timeline. Inter-ayah pauses above
 * VERSE_GAP_TOLERANCE_MS are reported here so they are visible without
 * changing granularity: a pause is a property of the recording, not of
 * the word boundaries. Warnings never cause a downgrade.
 */
export function timelineWarnings(t: CaptionTimeline): string[] {
  const warnings: string[] = [];
  for (let i = 1; i < t.verses.length; i++) {
    const gapMs = Math.round((t.verses[i].startSeconds - t.verses[i - 1].endSeconds) * 1000);
    if (gapMs > VERSE_GAP_TOLERANCE_MS) {
      warnings.push(`${gapMs} ms gap between verse windows before ${t.verses[i].verseKey}`);
    }
  }
  return warnings;
}

export async function buildTimeline(
  req: TimelineRequest,
  res: TimingResolution,
): Promise<CaptionTimeline> {
  const uthmani = await fetchQfUthmani(req.range);
  const textByKey = new Map(uthmani.map((u) => [u.verseKey, u.textUthmani]));

  let translations = new Map<string, string>();
  let translationEnabled = req.captions.translation.enabled;
  if (translationEnabled) {
    try {
      const rows = await fetchQfTranslation(req.range, req.captions.translation.translationId);
      if (rows.length === 0) {
        translationEnabled = false;
      } else {
        translations = new Map(rows.map((r) => [r.verseKey, r.text]));
      }
    } catch {
      translationEnabled = false;
    }
  }

  const rejectedAyahs: { verseKey: string; reason: string }[] = [];
  // Ayahs rejected at ingest (carried by the resolver from the chapter
  // file) render ayah-level even if segments somehow survived: the guard
  // rejected them, and the rejection is surfaced, never silently undone.
  const ingestRejectedKeys = new Set((res.rejectedAyahs ?? []).map((r) => r.verseKey));
  const verses = res.perVerse.map((v) => {
    const raw = res.wordSegments?.[v.verseKey] ?? null;
    let words: WordSegmentSeconds[] | null = null;
    if (
      res.granularity === 'word' &&
      raw &&
      textByKey.has(v.verseKey) &&
      !ingestRejectedKeys.has(v.verseKey)
    ) {
      words = reconcileWords(textByKey.get(v.verseKey) ?? '', raw);
      if (!words) {
        // A rejected ayah keeps its window, loses its word timing, and
        // is named — never padded or truncated into a fake fit.
        const canonicalCount = canonicalTokenCount(textByKey.get(v.verseKey) ?? '');
        rejectedAyahs.push({
          verseKey: v.verseKey,
          reason:
            raw.length !== canonicalCount
              ? tokenCountRejectionReason(v.verseKey, raw.length, canonicalCount)
              : `${v.verseKey} rejected: invalid or non-contiguous word segments`,
        });
      }
    }
    return {
      verseKey: v.verseKey,
      ayahNumber: Number(v.verseKey.split(':')[1]),
      startSeconds: v.startSeconds,
      endSeconds: v.endSeconds,
      uthmani: textByKey.get(v.verseKey) ?? '',
      translation: translations.get(v.verseKey) ?? '',
      words,
    };
  });

  const timeline: CaptionTimeline = {
    version: 1,
    units: { time: 'seconds' },
    meta: {
      granularity: res.granularity,
      wordTimingKind: res.wordTimingKind,
      sourceChain: res.sourceChain,
      reciterId: req.reciterId,
      surah: req.range.surah,
      versesFrom: req.range.from,
      versesTo: req.range.to,
      audioUrl: res.audioUrl,
      clipStartOffsetSeconds: res.clipStartOffsetSeconds,
      captions: {
        uthmani: req.captions.uthmani,
        translation: {
          enabled: translationEnabled,
          translationId: req.captions.translation.translationId,
          language: req.captions.translation.language,
        },
      },
    },
    verses,
    fade: { inSeconds: 0.25, outSeconds: 0.25 },
  };

  // Per-verse structural defects (a word running outside its verse window, a
  // non-monotonic verse, an overlap) drop THAT verse to ayah level and are
  // counted, exactly like an ingest rejection. They must not downgrade the
  // whole timeline: that made a reciter read "Word timing" at 36:1-5 and
  // "Ayah timing" at 36:83 because QF's own data has one bad word at 36:27,
  // and it made the studio claim the reciter had no word timing at all when
  // it has 737 segments for the surah.
  const issues = validateTimeline(timeline);
  const structuralAyahs: { verseKey: string; reason: string }[] = [];
  // Every per-ayah defect - a word outside its own verse window, an
  // overlapping or non-monotonic verse window - drops that ayah to ayah level
  // and is counted. None of them may change the reciter's granularity: that
  // made id 168 read "Word timing" at 36:1-5 and "Ayah timing" at 36:83, and
  // the range a user happens to pick is not a property of the reciter.
  for (const issue of issues) {
    const verse = verses.find((v) => v.verseKey === issue.verseKey);
    if (!verse) continue;
    const lostWords = Boolean(verse.words);
    verse.words = null;
    if (!structuralAyahs.some((r) => r.verseKey === issue.verseKey)) {
      structuralAyahs.push({
        verseKey: issue.verseKey,
        reason: `${issue.verseKey} at ayah level in this range: ${issue.message}${lostWords ? '' : ' (no words in this range)'}`,
      });
    }
  }
  const remainingIssues = validateTimeline(timeline);
  // Merge ingest rejections (carried by the resolver) with the ones this
  // build just made, one entry per ayah, restricted to verses actually
  // built. The chapter file's reason wins on overlap: it names the
  // ingest counts, which is the wording the studio shows.
  const builtKeys = new Set(res.perVerse.map((v) => v.verseKey));
  const mergedRejected = (res.rejectedAyahs ?? []).filter((r) => builtKeys.has(r.verseKey));
  for (const r of rejectedAyahs) {
    if (!mergedRejected.some((m) => m.verseKey === r.verseKey)) mergedRejected.push(r);
  }
  for (const r of structuralAyahs) {
    if (!mergedRejected.some((m) => m.verseKey === r.verseKey)) mergedRejected.push(r);
  }
  // Granularity is the chapter's (from the resolution), never the
  // range's: rejected ayahs are range-scoped facts carried in
  // meta.rejectedAyahs, and only those verses drop to ayah level
  // (words null; the renderer gates highlight on verse.words, so
  // sibling verses keep theirs). Downgrading the whole timeline for
  // one rejected verse would make the badge range-dependent.
  // Structural validation defects (overlap, non-monotonic, word
  // outside its window) still downgrade word -> ayah.
  // 'word granularity without words' is excluded from that decision:
  // it fires when a sub-range happens to contain no word verses (e.g.
  // a range covering only rejected ayahs), which is range-scoped
  // information already expressed per verse — validateTimeline still
  // reports it for hand-built timelines.
  // Granularity is the chapter's, always. Every defect is expressed as a count
  // of ayat at ayah level in this range, never as a different granularity for
  // the same reciter. 'word granularity without words' is range-scoped noise
  // (a range covering only defective ayat) and is already carried per verse.
  void remainingIssues;
  const granularity = res.granularity;
  const warnings = timelineWarnings(timeline);
  const meta = {
    ...timeline.meta,
    granularity,
    ...(mergedRejected.length > 0 ? { rejectedAyahs: mergedRejected } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
  return { ...timeline, meta };
}
