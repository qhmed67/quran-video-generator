/**
 * Gate: exported frames follow the timeline at every word boundary.
 *
 * The exporter renders frame i at t = i / fps through `renderFrame` and hands
 * the frames to the encoder. If the highlight drifts from the timeline — a
 * word painted early, late, or the wrong one — the video is wrong even though
 * the timeline is right. This gate renders the real frames and asks, for each
 * word, which word the renderer actually highlighted.
 *
 * Method: render the same instant twice (word highlight off, then on) and
 * count changed pixels inside each word's box from the renderer's own
 * `createLayoutIndex`. The word with the most changed pixels is the word the
 * renderer lit. Steady-zone samples (the middle of a word) must light exactly
 * that word; samples 150 ms either side of a boundary may light the expected
 * word or nothing, never a different one.
 *
 * Real data: the shipped Luhaidan chapter 112 (the one measured reciter) and
 * the recorded Uthmani fixture, through the real resolver and builder.
 *
 *   npm run test:gate:render-boundary
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { withGate, root, PROBE_FRAME } from './lib/harness.mjs';

const uthmani112 = JSON.parse(
  readFileSync(path.join(root, 'tests/fixtures/qf/uthmani-112.json'), 'utf8'),
);

await withGate(
  {
    port: 5283,
    name: 'render boundary gate',
    routes: async (page) => {
      await page.route('**/api/proxy**', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        if (target.includes('chapter_reciters')) return route.fulfill({ json: { reciters: [] } });
        if (target.includes('verses/uthmani')) return route.fulfill({ json: uthmani112 });
        return route.fulfill({ json: {} });
      });
    },
  },
  async ({ page, check }) => {
    const built = await page.evaluate(async () => {
      const { resolver, builder } = globalThis.__gate;
      resolver.clearReciterCatalogCache();
      const timing = await resolver.resolveTiming({
        reciterId: 'muhammad-al-luhaidan',
        surah: 112,
        verses: [1, 2],
      });
      const timeline = await builder.buildTimeline(
        {
          range: { surah: 112, from: 1, to: 2 },
          reciterId: 'muhammad-al-luhaidan',
          captions: {
            uthmani: true,
            translation: { enabled: false, translationId: 85, language: 'en' },
          },
        },
        timing,
      );
      return { timeline, granularity: timeline.meta.granularity };
    });

    check(
      'the shipped chapter resolves to word timing',
      built.granularity === 'word',
      built.granularity,
    );
    const verses = built.timeline.verses;
    check(
      'both verses carry words',
      verses.length === 2 && verses.every((v) => Array.isArray(v.words) && v.words.length > 0),
      verses.map((v) => `${v.verseKey}:${v.words?.length ?? 0}`).join(' '),
    );

    // Durations: the clip is the verses back to back, and every word sits
    // inside its verse window.
    const total = verses.at(-1).endSeconds - verses[0].startSeconds;
    const summed = verses.reduce((acc, v) => acc + (v.endSeconds - v.startSeconds), 0);
    check(
      'the clip duration is the sum of its verse windows',
      Math.abs(total - summed) < 0.001,
      `total=${total} summed=${summed}`,
    );
    const outside = verses.flatMap((v) =>
      (v.words ?? []).filter(
        (w) => w.startSeconds < v.startSeconds - 0.001 || w.endSeconds > v.endSeconds + 0.001,
      ),
    );
    check(
      'no word sits outside its verse window',
      outside.length === 0,
      `${outside.length} word(s)`,
    );

    // Which word the timeline says is playing at t (its own ground truth).
    const wordAt = (t) => {
      for (const verse of verses) {
        for (const word of verse.words ?? []) {
          if (t >= word.startSeconds && t < word.endSeconds) return { verse, word };
        }
      }
      return null;
    };

    // Steady zone: the middle of every word must light exactly that word.
    const steady = [];
    for (const verse of verses) {
      for (const word of verse.words ?? []) {
        const t = word.startSeconds + (word.endSeconds - word.startSeconds) / 2;
        const probe = await page.evaluate(PROBE_FRAME, { timeline: built.timeline, tSeconds: t });
        steady.push({ expected: word.index, t, dominant: probe.dominant });
      }
    }
    const wrongSteady = steady.filter((s) => s.dominant !== s.expected);
    check(
      `every word's steady zone highlights that word (${steady.length} samples)`,
      wrongSteady.length === 0,
      wrongSteady
        .map((w) => `expected ${w.expected}@${w.t.toFixed(3)}s lit ${w.dominant}`)
        .join('; '),
    );

    // Boundaries: 150 ms either side of every word start. The renderer may
    // highlight the word whose window contains the sample or nothing at all
    // (the ramp in and out), never a word whose window does not contain it.
    const boundary = [];
    for (const verse of verses) {
      for (const word of verse.words ?? []) {
        for (const offset of [-0.15, 0.15]) {
          const t = word.startSeconds + offset;
          if (t < verse.startSeconds || t >= verse.endSeconds) continue;
          const probe = await page.evaluate(PROBE_FRAME, { timeline: built.timeline, tSeconds: t });
          const playing = wordAt(t);
          boundary.push({
            t,
            expected: playing ? playing.word.index : -1,
            dominant: probe.dominant,
          });
        }
      }
    }
    const wrongBoundary = boundary.filter((b) => b.dominant !== b.expected && b.dominant !== -1);
    check(
      `no boundary sample lights a word the timeline does not have playing (${boundary.length} samples)`,
      wrongBoundary.length === 0,
      wrongBoundary
        .map((b) => `@${b.t.toFixed(3)}s expected ${b.expected} lit ${b.dominant}`)
        .join('; '),
    );

    // The clip ends at the last verse's audio window (the recitation can run
    // past the last timed word), and nothing is highlighted past it.
    const lastVerse = verses.at(-1);
    const afterEnd = await page.evaluate(PROBE_FRAME, {
      timeline: built.timeline,
      tSeconds: lastVerse.endSeconds + 0.001,
    });
    check(
      'a frame past the clip end highlights nothing',
      afterEnd.dominant === -1 && afterEnd.totalChanged === 0,
      JSON.stringify({ dominant: afterEnd.dominant, changed: afterEnd.totalChanged }),
    );
  },
);
