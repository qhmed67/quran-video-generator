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
      const manifest = JSON.parse(readFileSync(join(outRoot, r.manifest), 'utf8')) as ReciterManifest;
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
});
