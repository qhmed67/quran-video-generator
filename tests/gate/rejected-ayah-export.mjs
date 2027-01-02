/**
 * Gate: a rejected ayah renders ayah-level in the export path.
 *
 * Ingest rejects a verse whose segment count does not match its word count
 * (1,687 of 74,832 bundled verses, 2.3%). Those verses are not silent: the
 * resolver carries the rejection, the builder gives them `words: null`, and
 * the renderer must then paint them as plain ayah text — no per-word
 * highlight — while their siblings keep highlighting. `renderFrame` is the
 * function the exporter drives frame by frame, so this is the export path.
 *
 * The chapters are served as fixtures shaped exactly like the shipped ones
 * (see public/data/reciters/*\/chapter/036.json), because no bundled reciter
 * with word timing also has a rejected ayah in surah 36 since the derived
 * timing was withdrawn on 2026-12-31. Both fixtures are invented payloads;
 * their shape is what is real.
 *
 * Two rejection paths are covered, because they are different code:
 *   1. `gate-fixture`: the chapter file declares the rejection (rejectedAyahs),
 *      and its segments happen to fit. This pins that a declared rejection
 *      wins over segments that look fine — the `ingestRejectedKeys` guard in
 *      timelineBuilder.
 *   2. `gate-mismatch`: the chapter declares nothing, and 36:2 carries six
 *      segments for a two-word verse. This pins the reconciliation guard
 *      (`reconcileWords`) that rejects on a token-count mismatch.
 * What is NOT covered here: the ingest tool itself (tools/timing), which is
 * where the 1,687 rejected verses are produced.
 *
 *   npm run test:gate:rejected-ayah
 */
import { withGate, PROBE_FRAME } from './lib/harness.mjs';

const CHAPTER = {
  schema: 'qvg.timing.v1',
  reciter: 'gate-fixture',
  surah: 36,
  audio: { url: 'https://example.invalid/036.mp3' },
  license: { id: 'CC0-1.0', attribution: null },
  provenance: 'gate fixture: two clean ayahs around one rejected ayah',
  audio_url: 'https://example.invalid/036.mp3',
  granularity: 'word',
  wordTiming: {
    status: 'word',
    kind: 'measured',
    method: 'gate fixture',
    reference: null,
    reason: null,
  },
  // 36:2 carries six segments for a two-word verse: the ingest token-count
  // guard rejects it, which is the shape this gate exists to pin.
  rejectedAyahs: [{ verseKey: '36:2', kind: 'token-count', segmentCount: 6, expectedCount: 2 }],
  timestamps: [
    {
      verse_key: '36:1',
      timestamp_from: 1000,
      timestamp_to: 3000,
      segments: [
        [1, 1000, 2000],
        [2, 2000, 3000],
      ],
    },
    {
      verse_key: '36:2',
      timestamp_from: 3000,
      timestamp_to: 5000,
      // The segments here happen to fit the verse, but ingest rejected the
      // ayah (its own source counted 6 segments for 2 words). The rejection
      // must win: the verse renders ayah-level, never a "close enough" fit.
      segments: [
        [1, 3000, 4000],
        [2, 4000, 5000],
      ],
    },
    {
      verse_key: '36:3',
      timestamp_from: 5000,
      timestamp_to: 7000,
      segments: [
        [1, 5000, 6000],
        [2, 6000, 7000],
      ],
    },
  ],
};

const MISMATCH_CHAPTER = {
  ...CHAPTER,
  reciter: 'gate-mismatch',
  provenance: 'gate fixture: 36:2 has six segments for a two-word verse, undeclared',
  rejectedAyahs: [],
  timestamps: CHAPTER.timestamps.map((t) =>
    t.verse_key === '36:2'
      ? {
          ...t,
          segments: [
            [1, 3000, 3300],
            [2, 3300, 3600],
            [3, 3600, 3900],
            [4, 3900, 4200],
            [5, 4200, 4600],
            [6, 4600, 5000],
          ],
        }
      : t,
  ),
};

const UTHMANI = {
  verses: [
    { verse_key: '36:1', text_uthmani: 'يسٓ وَٱلْقُرْءَانِ' },
    { verse_key: '36:2', text_uthmani: 'إِنَّكَ لَمِنَ' },
    { verse_key: '36:3', text_uthmani: 'ٱلْمُرْسَلِينَ عَلَىٰ' },
  ],
};

await withGate(
  {
    port: 5282,
    name: 'rejected-ayah export gate',
    routes: async (page) => {
      await page.route('**/api/proxy**', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        if (target.includes('chapter_reciters')) return route.fulfill({ json: { reciters: [] } });
        if (target.includes('verses/uthmani')) return route.fulfill({ json: UTHMANI });
        return route.fulfill({ json: {} });
      });
      await page.route('**/data/reciters/index.json', (route) =>
        route.fulfill({
          json: {
            reciters: [
              {
                slug: 'gate-fixture',
                name: 'Gate Fixture',
                license: { id: 'CC0-1.0', attribution: null },
                granularity: 'word',
              },
              {
                slug: 'gate-mismatch',
                name: 'Gate Mismatch',
                license: { id: 'CC0-1.0', attribution: null },
                granularity: 'word',
              },
            ],
          },
        }),
      );
      await page.route('**/data/reciters/gate-fixture/chapter/036.json', (route) =>
        route.fulfill({ json: CHAPTER }),
      );
      await page.route('**/data/reciters/gate-mismatch/chapter/036.json', (route) =>
        route.fulfill({ json: MISMATCH_CHAPTER }),
      );
    },
  },
  async ({ page, check }) => {
    const built = await page.evaluate(async () => {
      const { resolver, builder, controls } = globalThis.__gate;
      resolver.clearReciterCatalogCache();
      const timing = await resolver.resolveTiming({
        reciterId: 'gate-fixture',
        surah: 36,
        verses: [1, 3],
      });
      const timeline = await builder.buildTimeline(
        {
          range: { surah: 36, from: 1, to: 3 },
          reciterId: 'gate-fixture',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      return {
        timeline,
        badge: controls.timingBadgeLabel(
          timeline.meta.granularity,
          timeline.meta.wordTimingKind,
          timeline.meta.rejectedAyahs,
        ),
        rejected: (timeline.meta.rejectedAyahs ?? []).map((r) => r.verseKey),
        verses: timeline.verses.map((v) => ({
          key: v.verseKey,
          hasWords: Array.isArray(v.words),
          words: Array.isArray(v.words) ? v.words.length : 0,
          start: v.startSeconds,
          end: v.endSeconds,
        })),
      };
    });

    const [v1, v2, v3] = built.verses;
    check(
      'the rejection is carried into the built timeline',
      built.rejected.includes('36:2'),
      JSON.stringify(built.rejected),
    );
    check('the rejected verse has no words', v2 && v2.hasWords === false, JSON.stringify(v2));
    check(
      'its sibling verses keep their words',
      v1?.words === 2 && v3?.words === 2,
      JSON.stringify(built.verses),
    );
    check(
      'the badge names the count instead of claiming the reciter has no word timing',
      /1 ayah at ayah level in this range/.test(built.badge) &&
        !/no word timing/i.test(built.badge),
      built.badge,
    );

    // Probe times come from the built timeline: the builder rebases every
    // window onto the clip, so the chapter file's absolute milliseconds are
    // not the timeline's seconds.
    const words = built.timeline.verses.map((v) => v.words ?? []);
    const mid = (w) => w.startSeconds + (w.endSeconds - w.startSeconds) / 2;
    const rejectedMid = built.verses[1].start + (built.verses[1].end - built.verses[1].start) / 2;

    const inRejected = await page.evaluate(PROBE_FRAME, {
      timeline: built.timeline,
      tSeconds: rejectedMid,
    });
    check(
      'a frame inside the rejected verse highlights nothing at all',
      inRejected.totalChanged === 0 && inRejected.dominant === -1,
      JSON.stringify({ changed: inRejected.totalChanged, dominant: inRejected.dominant }),
    );

    const inSibling = await page.evaluate(PROBE_FRAME, {
      timeline: built.timeline,
      tSeconds: mid(words[0][0]),
    });
    check(
      'a frame inside the sibling verse highlights its first word',
      inSibling.hasWords && inSibling.dominant === 0 && inSibling.totalChanged > 0,
      JSON.stringify({ dominant: inSibling.dominant, changed: inSibling.totalChanged }),
    );

    // Second path: the chapter declares nothing, and 36:2 carries six
    // segments for a two-word verse. The builder's own reconciliation guard
    // has to reject it at runtime, or a fake fit reaches the renderer.
    const mismatch = await page.evaluate(async () => {
      const { resolver, builder, controls } = globalThis.__gate;
      resolver.clearReciterCatalogCache();
      const timing = await resolver.resolveTiming({
        reciterId: 'gate-mismatch',
        surah: 36,
        verses: [1, 3],
      });
      const timeline = await builder.buildTimeline(
        {
          range: { surah: 36, from: 1, to: 3 },
          reciterId: 'gate-mismatch',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      return {
        timeline,
        badge: controls.timingBadgeLabel(
          timeline.meta.granularity,
          timeline.meta.wordTimingKind,
          timeline.meta.rejectedAyahs,
        ),
        rejected: (timeline.meta.rejectedAyahs ?? []).map((r) => r.verseKey),
        verses: timeline.verses.map((v) => ({
          key: v.verseKey,
          hasWords: Array.isArray(v.words),
          start: v.startSeconds,
          end: v.endSeconds,
        })),
      };
    });

    check(
      'an undeclared segment/word mismatch is rejected at build time',
      mismatch.verses[1]?.hasWords === false && mismatch.rejected.includes('36:2'),
      JSON.stringify({ verses: mismatch.verses, rejected: mismatch.rejected }),
    );
    check(
      'the runtime rejection is counted in the badge',
      /1 ayah at ayah level in this range/.test(mismatch.badge),
      mismatch.badge,
    );
    const mismatchMid =
      mismatch.verses[1].start + (mismatch.verses[1].end - mismatch.verses[1].start) / 2;
    const mismatchFrame = await page.evaluate(PROBE_FRAME, {
      timeline: mismatch.timeline,
      tSeconds: mismatchMid,
    });
    check(
      'a frame inside the runtime-rejected verse highlights nothing',
      mismatchFrame.totalChanged === 0 && mismatchFrame.dominant === -1,
      JSON.stringify({ changed: mismatchFrame.totalChanged, dominant: mismatchFrame.dominant }),
    );

    const lastSibling = await page.evaluate(PROBE_FRAME, {
      timeline: built.timeline,
      tSeconds: mid(words[2][1]),
    });
    check(
      'the verse after the rejected one highlights from its own words',
      lastSibling.hasWords && lastSibling.dominant === 1,
      // Ratios and boxes are here so a failure names its cause instead of only
      // saying "dominant -1".
      JSON.stringify({
        dominant: lastSibling.dominant,
        changed: lastSibling.totalChanged,
        verseKey: lastSibling.verseKey,
        words: lastSibling.words.map((w) => ({
          i: w.index,
          ratio: Number(w.ratio.toFixed(3)),
          ink: w.lumPlain,
          box: [w.x, w.y, w.width, w.height],
          boxPx: w.boxPx,
        })),
      }),
    );
  },
);
