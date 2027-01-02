import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  audioUrlForSurah,
  checkDurationMatch,
  DURATION_TOLERANCE_SECONDS,
  MOSHAF_ID_BY_SLUG,
  resolveMoshafServer,
  verifyAudioUrl,
  verifyBundledReciters,
} from './resolve-audio.ts';
import type { Mp3QuranReciter } from './resolve-audio.ts';
import type { CanonicalChapterFile, ReciterIndex, ReciterManifest } from './schema.ts';

const FIXTURE = JSON.parse(
  readFileSync('tests/fixtures/mp3quran/reciters-moshafs.json', 'utf8'),
) as { reciters: Mp3QuranReciter[] };

describe('resolveMoshafServer (by moshaf_id, never by name)', () => {
  it('resolves all 12 bundled reciters to distinct moshaf IDs and distinct servers', () => {
    const index = JSON.parse(
      readFileSync('public/data/reciters/index.json', 'utf8'),
    ) as ReciterIndex;
    expect(index.reciters).toHaveLength(12);

    const servers = new Set<string>();
    const moshafIds = new Set<number>();
    for (const r of index.reciters) {
      const moshafId = MOSHAF_ID_BY_SLUG[r.slug];
      expect(moshafId, `${r.slug} must have an explicit moshaf_id`).toBeTypeOf('number');
      const resolved = resolveMoshafServer(FIXTURE.reciters, moshafId);
      expect(resolved.server).toMatch(/^https:\/\/cdn\.mp3quran\.net\/audio\/.+\/$/);
      expect(moshafIds.has(resolved.moshafId), `duplicate moshaf_id ${resolved.moshafId}`).toBe(
        false,
      );
      expect(servers.has(resolved.server), `duplicate server ${resolved.server}`).toBe(false);
      moshafIds.add(resolved.moshafId);
      servers.add(resolved.server);
    }
  });

  it('keeps shared-reciter-id pairs distinct (Husary 118 vs 332, Minshawy 112 vs 113, Abdul Basit 51 vs 53)', () => {
    const husary = resolveMoshafServer(FIXTURE.reciters, MOSHAF_ID_BY_SLUG.husary);
    const husaryMuallim = resolveMoshafServer(
      FIXTURE.reciters,
      MOSHAF_ID_BY_SLUG['husary-muallim'],
    );
    expect(husary.reciterId).toBe(118);
    expect(husaryMuallim.reciterId).toBe(118);
    expect(husary.server).not.toBe(husaryMuallim.server);

    const minshawiMurattal = resolveMoshafServer(
      FIXTURE.reciters,
      MOSHAF_ID_BY_SLUG['minshawy-murattal'],
    );
    const minshawiMujawwad = resolveMoshafServer(
      FIXTURE.reciters,
      MOSHAF_ID_BY_SLUG['minshawy-mujawwad'],
    );
    expect(minshawiMurattal.reciterId).toBe(112);
    expect(minshawiMujawwad.reciterId).toBe(112);
    expect(minshawiMurattal.server).not.toBe(minshawiMujawwad.server);

    const basitMujawwad = resolveMoshafServer(
      FIXTURE.reciters,
      MOSHAF_ID_BY_SLUG['abdul-basit-mujawwad'],
    );
    const basitMurattal = resolveMoshafServer(
      FIXTURE.reciters,
      MOSHAF_ID_BY_SLUG['abdul-basit-murattal'],
    );
    expect(basitMujawwad.reciterId).toBe(51);
    expect(basitMurattal.reciterId).toBe(51);
    expect(basitMujawwad.server).not.toBe(basitMurattal.server);
  });

  it('ignores display names completely when resolving by moshaf_id', () => {
    const renamed = FIXTURE.reciters.map((r) => ({ ...r, name: 'Completely Different Name' }));
    const res = resolveMoshafServer(renamed, 332);
    expect(res.reciterId).toBe(118);
    expect(res.server).toBe('https://cdn.mp3quran.net/audio/mahmoud-husary/r6/');
  });

  it('throws when moshaf_id is missing from the catalog', () => {
    expect(() => resolveMoshafServer(FIXTURE.reciters, 999999)).toThrow(/not found/);
  });

  it('matches every shipped manifest and chapter audio_url to its resolved moshaf server', () => {
    const outRoot = 'public/data/reciters';
    const index = JSON.parse(readFileSync(join(outRoot, 'index.json'), 'utf8')) as ReciterIndex;
    for (const r of index.reciters) {
      const moshafId = MOSHAF_ID_BY_SLUG[r.slug];
      const expected = resolveMoshafServer(FIXTURE.reciters, moshafId);
      const manifest = JSON.parse(
        readFileSync(join(outRoot, r.manifest), 'utf8'),
      ) as ReciterManifest;
      expect(manifest.mp3quranMoshafId, r.slug).toBe(moshafId);
      expect(manifest.mp3quranId, r.slug).toBe(expected.reciterId);
      expect(manifest.audio?.verifiedStatus, r.slug).toBe(200);
      expect(manifest.audio?.server, r.slug).toBe(expected.server);
      for (const surah of [1, 36]) {
        const pad = String(surah).padStart(3, '0');
        const ch = JSON.parse(
          readFileSync(join(outRoot, r.slug, 'chapter', `${pad}.json`), 'utf8'),
        ) as CanonicalChapterFile;
        expect(ch.audio_url, `${r.slug} ${pad}`).toBe(audioUrlForSurah(expected.server, surah));
        expect(ch.audio_url, `${r.slug} ${pad}`).not.toContain('download.quranicaudio.com');
      }
    }
  });
});

describe('verifyAudioUrl / verifyBundledReciters', () => {
  it('fails on non-200 responses and passes on 200', async () => {
    const okFetch = (async () => new Response(null, { status: 200 })) as typeof fetch;
    expect(await verifyAudioUrl('https://example.test/001.mp3', okFetch)).toEqual({
      ok: true,
      status: 200,
    });
    const missFetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
    expect(await verifyAudioUrl('https://example.test/001.mp3', missFetch)).toEqual({
      ok: false,
      status: 404,
    });
  });

  it('reports failure when any bundled reciter returns non-200', async () => {
    const stubFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      return new Response(null, { status: url.includes('alafasy') ? 404 : 200 });
    }) as typeof fetch;
    const report = await verifyBundledReciters('public/data/reciters', 1, stubFetch);
    expect(report.ok).toBe(false);
    expect(report.results.find((r) => r.slug === 'alafasy')?.status).toBe(404);
  });

  it('rejects a timing/audio duration mismatch of 9 s (tolerance 1.0 s, red-first)', () => {
    expect(DURATION_TOLERANCE_SECONDS).toBe(1.0);
    const bad = checkDurationMatch(1000.0, 1009.0);
    expect(bad.ok).toBe(false);
    expect(bad.deltaSeconds).toBeCloseTo(9.0, 3);
    expect(bad.reason).toContain('9.00');
    const good = checkDurationMatch(1000.0, 1000.8);
    expect(good.ok).toBe(true);
    expect(good.reason).toBeNull();
  });

  it('subtracts measured trailing silence before judging the ±1.0 s gate', () => {
    // Luhaidan surah 36 (MEASURED): timing 857.74s, audio 861.60s,
    // terminal silence 2.91499s -> effective delta +0.94s -> within 1.0s.
    const luhaidan = checkDurationMatch(857.74, 861.6, 1.0, { trailingSilenceSeconds: 2.91499 });
    expect(luhaidan.ok).toBe(true);
    expect(luhaidan.deltaSeconds).toBeCloseTo(3.86, 2);
    expect(luhaidan.effectiveDeltaSeconds).toBeCloseTo(0.945, 3);
    expect(luhaidan.trailingSilenceSeconds).toBeCloseTo(2.91499, 4);
    // Alafasy surah 36 (MEASURED): timing 1058.262s, audio 1059.813878s,
    // terminal silence 0.89966s -> effective delta +0.65s -> within 1.0s.
    const alafasy = checkDurationMatch(1058.262, 1059.813878, 1.0, {
      trailingSilenceSeconds: 0.89966,
    });
    expect(alafasy.ok).toBe(true);
    expect(alafasy.effectiveDeltaSeconds).toBeCloseTo(0.65, 2);
  });

  it('still rejects a real mismatch even after subtracting terminal silence', () => {
    // 9 s gap with only 0.9 s of measured terminal silence leaves 8.1 s
    // of misalignment: the gate must still fail, and say so.
    const bad = checkDurationMatch(1000.0, 1009.0, 1.0, { trailingSilenceSeconds: 0.9 });
    expect(bad.ok).toBe(false);
    expect(bad.effectiveDeltaSeconds).toBeCloseTo(8.1, 3);
    expect(bad.reason).toContain('trailing silence 0.90s');
    expect(bad.reason).toContain('effective delta +8.10s');
  });

  it('fails the bundled-reciter job on a 9 s mismatch even when HTTP is 200', async () => {
    // Red-first fixture: one word-timing reciter whose chapter ends at
    // 1000.0 s while the served file probes at 1009.0 s. HTTP 200 alone
    // passes; with --check-duration the job must fail on that reciter.
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const root = mkdtempSync(join(tmpdir(), 'qvg-audio-'));
    const chapterDir = join(root, 'fixture-reciter', 'chapter');
    mkdirSync(chapterDir, { recursive: true });
    writeFileSync(
      join(root, 'index.json'),
      JSON.stringify({
        reciters: [
          {
            slug: 'fixture-reciter',
            name: 'Fixture Reciter',
            manifest: 'fixture-reciter/manifest.json',
            granularity: 'word',
          },
        ],
      }),
    );
    writeFileSync(
      join(root, 'fixture-reciter', 'manifest.json'),
      JSON.stringify({
        slug: 'fixture-reciter',
        mp3quranMoshafId: 999,
        granularity: 'word',
        wordTiming: {
          status: 'word',
          kind: 'measured',
          method: 'fixture',
          reference: null,
          reason: null,
        },
      }),
    );
    const chapter = {
      schema: 'qvg.timing.v1',
      surah: 1,
      audio_url: 'https://example.test/fixture-reciter/001.mp3',
      granularity: 'word',
      timestamps: [
        { verse_key: '1:1', timestamp_from: 0, timestamp_to: 1000000, segments: [[1, 0, 1000000]] },
      ],
    };
    writeFileSync(join(chapterDir, '001.json'), JSON.stringify(chapter));
    const stubFetch = (async () => new Response(null, { status: 200 })) as typeof fetch;

    const httpOnly = await verifyBundledReciters(root, 1, stubFetch);
    expect(httpOnly.ok).toBe(true);

    const withDuration = await verifyBundledReciters(root, 1, stubFetch, {
      checkDuration: true,
      probeDuration: () => 1009.0,
      probeTrailingSilence: () => 0.9,
    });
    expect(withDuration.ok).toBe(false);
    const result = withDuration.results.find((r) => r.slug === 'fixture-reciter');
    expect(result?.ok).toBe(false);
    expect(result?.status).toBe(200);
    expect(result?.duration?.ok).toBe(false);
    expect(result?.duration?.effectiveDeltaSeconds).toBeCloseTo(8.1, 3);
  });

  it('passes a word-timing reciter whose only excess is measured terminal silence', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const root = mkdtempSync(join(tmpdir(), 'qvg-audio-'));
    const chapterDir = join(root, 'fixture-reciter', 'chapter');
    mkdirSync(chapterDir, { recursive: true });
    writeFileSync(
      join(root, 'index.json'),
      JSON.stringify({
        reciters: [
          {
            slug: 'fixture-reciter',
            name: 'Fixture Reciter',
            manifest: 'fixture-reciter/manifest.json',
            granularity: 'word',
          },
        ],
      }),
    );
    writeFileSync(
      join(root, 'fixture-reciter', 'manifest.json'),
      JSON.stringify({
        slug: 'fixture-reciter',
        mp3quranMoshafId: 999,
        granularity: 'word',
        wordTiming: {
          status: 'word',
          kind: 'derived',
          method: 'fixture',
          reference: null,
          reason: null,
        },
      }),
    );
    writeFileSync(
      join(chapterDir, '001.json'),
      JSON.stringify({
        schema: 'qvg.timing.v1',
        surah: 1,
        audio_url: 'https://example.test/fixture-reciter/001.mp3',
        granularity: 'word',
        timestamps: [
          { verse_key: '1:1', timestamp_from: 0, timestamp_to: 857740, segments: [[1, 0, 857740]] },
        ],
      }),
    );
    const stubFetch = (async () => new Response(null, { status: 200 })) as typeof fetch;
    const report = await verifyBundledReciters(root, 1, stubFetch, {
      checkDuration: true,
      probeDuration: () => 861.6,
      probeTrailingSilence: () => 2.91499,
    });
    expect(report.ok).toBe(true);
    expect(report.results[0].duration?.ok).toBe(true);
  });

  it('excuses long measured terminal silence (hani-ar-rifai 7.23 s) but not silence over the cap', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const root = mkdtempSync(join(tmpdir(), 'qvg-audio-'));
    const chapterDir = join(root, 'fixture-reciter', 'chapter');
    mkdirSync(chapterDir, { recursive: true });
    writeFileSync(
      join(root, 'index.json'),
      JSON.stringify({
        reciters: [
          {
            slug: 'fixture-reciter',
            name: 'Fixture Reciter',
            manifest: 'fixture-reciter/manifest.json',
            granularity: 'word',
          },
        ],
      }),
    );
    writeFileSync(
      join(root, 'fixture-reciter', 'manifest.json'),
      JSON.stringify({
        slug: 'fixture-reciter',
        mp3quranMoshafId: 999,
        granularity: 'word',
        wordTiming: {
          status: 'word',
          kind: 'derived',
          method: 'fixture',
          reference: null,
          reason: null,
        },
      }),
    );
    writeFileSync(
      join(chapterDir, '001.json'),
      JSON.stringify({
        schema: 'qvg.timing.v1',
        surah: 1,
        audio_url: 'https://example.test/fixture-reciter/001.mp3',
        granularity: 'word',
        timestamps: [
          { verse_key: '1:1', timestamp_from: 0, timestamp_to: 856950, segments: [[1, 0, 856950]] },
        ],
      }),
    );
    const stubFetch = (async () => new Response(null, { status: 200 })) as typeof fetch;
    // hani-ar-rifai surah 36 MEASURED: timing 856.95 s, audio 864.08 s,
    // terminal silence 7.22599 s -> effective -0.10 s, inside ±1.0 s.
    const longSilence = await verifyBundledReciters(root, 1, stubFetch, {
      checkDuration: true,
      probeDuration: () => 864.08,
      probeTrailingSilence: () => 7.22599,
    });
    expect(longSilence.ok).toBe(true);
    expect(longSilence.results[0].duration?.effectiveDeltaSeconds).toBeCloseTo(-0.096, 3);
    // A probe reporting silence beyond the 10 s cap is not trusted: the
    // raw comparison stands and the 9 s gap fails.
    const overCap = await verifyBundledReciters(root, 1, stubFetch, {
      checkDuration: true,
      probeDuration: () => 865.95,
      probeTrailingSilence: () => 12.0,
    });
    expect(overCap.ok).toBe(false);
    expect(overCap.results[0].duration?.effectiveDeltaSeconds).toBeUndefined();
  });
});
