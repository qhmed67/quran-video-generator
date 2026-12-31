import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  matchAyatToVerses,
  scaleAyahSegments,
  targetWindow,
  writeIndexUpdate,
} from './derive-ayat-timing.ts';
import type { WordTimingMeta } from './schema.ts';

describe('scaleAyahSegments (Part 2 Option B)', () => {
  it('places word spans inside the true ayah window and records scaleFactor', () => {
    const out = scaleAyahSegments(
      [
        [1, 0, 1000],
        [2, 1000, 2000],
      ],
      0,
      2000,
      6430,
      8630,
    );
    expect(out.scaleFactor).toBe(1.1);
    expect(out.segments).toEqual([
      [1, 6430, 7530],
      [2, 7530, 8630],
    ]);
  });

  it('throws on non-positive ayah window durations', () => {
    expect(() => scaleAyahSegments([[1, 0, 0]], 0, 0, 1000, 2000)).toThrow(/invalid ayah window/);
    expect(() => scaleAyahSegments([[1, 0, 1000]], 0, 1000, 2000, 2000)).toThrow(
      /invalid ayah window/,
    );
  });
});

describe('writeIndexUpdate on a scratch root', () => {
  const wordTiming: WordTimingMeta = {
    status: 'word',
    kind: 'derived',
    method: 'derived: test',
    reference: null,
    reason: null,
  };

  it('reports no-index instead of throwing when the root has no index.json', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    expect(() => writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).not.toThrow();
    expect(writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).toBe('no-index');
  });

  it('reports no-entry when the index exists but does not list the slug', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    writeFileSync(join(root, 'index.json'), JSON.stringify({ reciters: [] }));
    expect(writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).toBe('no-entry');
  });

  it('updates the entry when the index lists it', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    writeFileSync(
      join(root, 'index.json'),
      JSON.stringify({ reciters: [{ slug: 'alafasy', granularity: 'no-word-timing' }] }),
    );
    expect(writeIndexUpdate(root, 'alafasy', wordTiming)).toBe('updated');
    const written = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')) as {
      reciters: { slug: string; granularity: string; wordTiming: WordTimingMeta }[];
    };
    expect(written.reciters[0]?.granularity).toBe('word');
    expect(written.reciters[0]?.wordTiming.kind).toBe('derived');
  });
});

describe('source window mapping (surah 1 basmala bug)', () => {
  // The real numbers: mp3quran's ayah-1 window starts at 0 ms and covers the
  // basmala; the canonical 1:1 starts at 5400 ms.
  it('clamps a source window that starts before the canonical ayah (basmala)', () => {
    const win = targetWindow(5400, 9040, 0, 8930);
    expect(win.start).toBe(5400);
    expect(win.end).toBe(8930);
    expect(win.clampedLeadMs).toBe(5400);
  });

  it('leaves a normal ayah alone', () => {
    const win = targetWindow(9040, 13080, 8937, 12787);
    expect(win).toEqual({ start: 8937, end: 12787, clampedLeadMs: 0 });
  });

  it('leaves an ayah alone when the sources disagree about the ayah itself', () => {
    // Source starts early but covers less than half the canonical ayah.
    const win = targetWindow(10_000, 12_000, 9000, 10_400);
    expect(win.start).toBe(9000);
    expect(win.clampedLeadMs).toBe(0);
  });

  it('maps by ayah key and skips a basmala row the canonical text has no ayah for', () => {
    const verses = [{ verse_key: '1:1' }, { verse_key: '1:2' }];
    const entries = [
      { ayah: 0, start_time: 0, end_time: 5400 },
      { ayah: 1, start_time: 5400, end_time: 9040 },
      { ayah: 2, start_time: 9040, end_time: 13080 },
    ];
    const { byKey, skippedAyahs } = matchAyatToVerses(verses, entries);
    expect(skippedAyahs).toEqual([0]);
    expect(byKey.get('1')).toEqual({ ayah: 1, start_time: 5400, end_time: 9040 });
    expect(byKey.get('2')).toEqual({ ayah: 2, start_time: 9040, end_time: 13080 });
  });

  it('does not shift ayat when the source numbering matches (surah 9 has no basmala row)', () => {
    const verses = [{ verse_key: '9:1' }, { verse_key: '9:2' }];
    const entries = [
      { ayah: 1, start_time: 1000, end_time: 5000 },
      { ayah: 2, start_time: 5000, end_time: 9000 },
    ];
    const { byKey, skippedAyahs } = matchAyatToVerses(verses, entries);
    expect(skippedAyahs).toEqual([]);
    expect(byKey.get('1')?.start_time).toBe(1000);
    expect(byKey.get('2')?.start_time).toBe(5000);
  });
});
