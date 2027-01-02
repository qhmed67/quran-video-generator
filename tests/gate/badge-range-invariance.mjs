/**
 * Gate: the header badge cannot be changed by the selected range.
 *
 * The badge is a readout of the built timeline (chapter granularity plus the
 * count of ayahs at ayah level in the selected range). It once flipped with
 * the range: a reciter with word timing read "Word timing" at 36:1-5 and
 * "Ayah timing" at 36:1-83, and a reciter whose data had one bad verse read
 * "No word timing" — a false claim about the whole reciter.
 *
 * Two parts, both through the real resolver and builder:
 *
 * 1. Every bundled reciter at 36:1-5, 36:1-10 and 36:1-83: the base label is
 *    identical across the three ranges, and the "N ayahs at ayah level in
 *    this range" suffix counts exactly the rejected ayahs inside the range.
 * 2. The two Quran Foundation shapes that motivated the gate (ids 5 and 168
 *    at surah 36, served as fixtures): a word running past its ayah window,
 *    and one-element segments. Neither may downgrade the reciter's
 *    granularity or produce a "no word timing" hint.
 *
 *   npm run test:gate:badge-range
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { withGate, root } from './lib/harness.mjs';

const index = JSON.parse(readFileSync(path.join(root, 'public/data/reciters/index.json'), 'utf8'));
const uthmani36 = JSON.parse(
  readFileSync(path.join(root, 'tests/fixtures/qf/uthmani-36.json'), 'utf8'),
);
const reciters = index.reciters.map((r) => r.slug);
const rejectedByReciter = new Map(
  reciters.map((slug) => {
    const chapter = JSON.parse(
      readFileSync(path.join(root, `public/data/reciters/${slug}/chapter/036.json`), 'utf8'),
    );
    const keys = (chapter.rejectedAyahs ?? []).map((r) => Number(String(r.verseKey).split(':')[1]));
    return [slug, keys];
  }),
);

/** The two QF shapes, served as chapter_recitations payloads. */
const QF_CASES = {
  // id 5 (Hani ar-Rifai): at 36:27 one word runs 1191 ms past its verse end.
  // The 1191 ms figure is the live api.quran.com chapter_recitations payload
  // for surah 36 (checked 2027-01-02); the payload below is INVENTED: three
  // verses with made-up windows (1000/3000, 4000/6000, 7000/9000) and the
  // overshoot built by hand (segment end 10191 against verse_to 9000). Only
  // the shape is real: a word whose end sits past its ayah's window.
  5: {
    verses: [
      {
        key: '36:1',
        from: 1000,
        to: 3000,
        segments: [
          [1, 1000, 2000],
          [2, 2000, 3000],
        ],
      },
      {
        key: '36:2',
        from: 4000,
        to: 6000,
        segments: [
          [1, 4000, 5000],
          [2, 5000, 6000],
        ],
      },
      {
        key: '36:3',
        from: 7000,
        to: 9000,
        segments: [
          [1, 7000, 8000],
          [2, 8000, 10191],
        ],
      },
    ],
    uthmani: [
      { verse_key: '36:1', text_uthmani: 'يسٓ وَٱلْقُرْءَانِ' },
      { verse_key: '36:2', text_uthmani: 'إِنَّكَ لَمِنَ' },
      { verse_key: '36:3', text_uthmani: 'ٱلْمُرْسَلِينَ عَلَىٰ' },
    ],
  },
  // id 168: one-element segments, which used to be read as "no word timing".
  // Faithful to the live payload (68 one-element segments at surah 36); the
  // three verses below are a trimmed copy of that shape.
  168: {
    verses: [
      { key: '36:1', from: 1000, to: 3000, segments: [[1, 1000, 3000]] },
      { key: '36:2', from: 4000, to: 6000, segments: [[1, 4000, 6000]] },
      { key: '36:3', from: 7000, to: 9000, segments: [[1, 7000, 9000]] },
    ],
    uthmani: [
      { verse_key: '36:1', text_uthmani: 'يسٓ' },
      { verse_key: '36:2', text_uthmani: 'إِنَّكَ' },
      { verse_key: '36:3', text_uthmani: 'ٱلْمُرْسَلِينَ' },
    ],
  },
};

const qfAudio = (id, shape) => ({
  audio_file: {
    id: 90000 + id,
    chapter_id: 36,
    audio_url: `https://example.invalid/${id}/036.mp3`,
    timestamps: shape.verses.map((v) => ({
      verse_key: v.key,
      timestamp_from: v.from,
      timestamp_to: v.to,
      segments: v.segments,
    })),
  },
});

const suffixCount = (label) => {
  const m = /·\s*(\d+)\s+ayah/.exec(label);
  return m ? Number(m[1]) : 0;
};
const baseLabel = (label) => label.split('·')[0].trim();

let qfCase = null;

await withGate(
  {
    port: 5284,
    name: 'badge range-invariance gate',
    routes: async (page) => {
      await page.route('**/api/proxy**', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        if (target.includes('chapter_reciters')) {
          return route.fulfill({
            json: {
              reciters: [
                { id: 5, name: 'Fixture Five' },
                { id: 168, name: 'Fixture 168' },
              ],
            },
          });
        }
        const chapter = /chapter_recitations\/(\d+)\/36/.exec(target);
        if (chapter && QF_CASES[Number(chapter[1])]) {
          return route.fulfill({ json: qfAudio(Number(chapter[1]), QF_CASES[Number(chapter[1])]) });
        }
        if (target.includes('verses/uthmani')) {
          const shape = qfCase ? QF_CASES[qfCase] : null;
          return route.fulfill({ json: { verses: shape ? shape.uthmani : uthmani36.verses } });
        }
        return route.fulfill({ json: {} });
      });
    },
  },
  async ({ page, check }) => {
    const badgeFor = async (reciterId, from, to) => {
      qfCase = QF_CASES[reciterId] ? Number(reciterId) : null;
      return page.evaluate(
        async ({ reciterId: id, from: f, to: t }) => {
          const { resolver, builder, controls } = globalThis.__gate;
          resolver.clearReciterCatalogCache();
          const timing = await resolver.resolveTiming({ reciterId: id, surah: 36, verses: [f, t] });
          const timeline = await builder.buildTimeline(
            {
              range: { surah: 36, from: f, to: t },
              reciterId: id,
              captions: {
                uthmani: true,
                translation: { enabled: false, translationId: 85, language: 'en' },
              },
            },
            timing,
          );
          return {
            label: controls.timingBadgeLabel(
              timeline.meta.granularity,
              timeline.meta.wordTimingKind,
              timeline.meta.rejectedAyahs,
            ),
            hint: controls.wordHighlightHint(
              timeline.meta.granularity === 'word',
              (timeline.meta.rejectedAyahs ?? []).length,
            ),
            granularity: timeline.meta.granularity,
            rejected: (timeline.meta.rejectedAyahs ?? []).map((r) => r.verseKey),
          };
        },
        { reciterId, from, to },
      );
    };

    const ranges = [
      [1, 5],
      [1, 10],
      [1, 83],
    ];
    for (const slug of reciters) {
      const built = [];
      for (const [from, to] of ranges)
        built.push({ from, to, ...(await badgeFor(slug, from, to)) });

      const bases = new Set(built.map((b) => baseLabel(b.label)));
      check(
        `${slug}: the badge base label is identical at 36:1-5, 1-10 and 1-83`,
        bases.size === 1,
        built.map((b) => `${b.from}-${b.to}: ${b.label}`).join(' | '),
      );

      const rejected = rejectedByReciter.get(slug) ?? [];
      for (const b of built) {
        const inRange = rejected.filter((ayah) => ayah >= b.from && ayah <= b.to).length;
        check(
          `${slug} ${b.from}-${b.to}: the suffix counts the rejected ayahs in this range (${inRange})`,
          suffixCount(b.label) === inRange,
          `${b.label} (rejected in chapter: ${rejected.join(',') || 'none'})`,
        );
      }
    }

    // The two QF shapes that motivated the gate.
    for (const id of Object.keys(QF_CASES).map(Number)) {
      const short = await badgeFor(id, 1, 2);
      const long = await badgeFor(id, 1, 3);
      check(
        `QF reciter ${id}: keeps word granularity at both ranges`,
        short.granularity === 'word' && long.granularity === 'word',
        `${short.granularity} / ${long.granularity}`,
      );
      check(
        `QF reciter ${id}: never reads "No word timing"`,
        !/no word timing/i.test(short.label) && !/no word timing/i.test(long.label),
        `${short.label} | ${long.label}`,
      );
      check(
        `QF reciter ${id}: the base label does not change with the range`,
        baseLabel(short.label) === baseLabel(long.label),
        `${short.label} | ${long.label}`,
      );
      check(
        `QF reciter ${id}: the hint does not claim the reciter lacks word timing`,
        !/no word timing/i.test(short.hint) && !/no word timing/i.test(long.hint),
        `${short.hint} | ${long.hint}`,
      );
    }

    // The bad ayah in id 5 is counted where it appears and nowhere else.
    const fiveShort = await badgeFor(5, 1, 2);
    const fiveLong = await badgeFor(5, 1, 3);
    check(
      'QF reciter 5: the out-of-window word is counted only in the range that contains it',
      suffixCount(fiveShort.label) === 0 && suffixCount(fiveLong.label) === 1,
      `${fiveShort.label} | ${fiveLong.label}`,
    );
  },
);
