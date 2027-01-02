import { describe, expect, it } from 'vitest';
import { JUZ_RANGES, SURAH_META, juzOf, surahMeta, surahTitle } from './surahs';

describe('surah metadata', () => {
  it('carries all 114 surahs in order', () => {
    expect(SURAH_META).toHaveLength(114);
    expect(SURAH_META.map((s) => s.surah)).toEqual(Array.from({ length: 114 }, (_, i) => i + 1));
  });

  it('matches the recorded names, places and counts', () => {
    expect(surahMeta(1)).toEqual({ surah: 1, arabic: 'الفاتحة', place: 'makkah', verses: 7 });
    expect(surahMeta(36)).toEqual({ surah: 36, arabic: 'يس', place: 'makkah', verses: 83 });
    expect(surahMeta(2)).toMatchObject({ place: 'madinah', verses: 286 });
    expect(surahMeta(9)).toMatchObject({ place: 'madinah', verses: 129 });
    expect(surahMeta(112)).toMatchObject({ arabic: 'الإخلاص', place: 'makkah', verses: 4 });
    expect(surahMeta(115)).toBeNull();
  });

  it('titles a surah the way the page header reads it', () => {
    expect(surahTitle(surahMeta(36)!)).toBe('سُورَةُ يس');
  });

  it('covers the mushaf with 30 juz in order', () => {
    expect(JUZ_RANGES).toHaveLength(30);
    expect(JUZ_RANGES[0]).toEqual({ juz: 1, fromSurah: 1, fromAyah: 1, toSurah: 2, toAyah: 141 });
    expect(JUZ_RANGES[29]).toMatchObject({ juz: 30, toSurah: 114, toAyah: 6 });
  });

  it('answers which juz an ayah is in', () => {
    expect(juzOf(1, 1)).toBe(1);
    expect(juzOf(2, 255)).toBe(3);
    expect(juzOf(18, 1)).toBe(15);
    // Ya-Sin opens in juz 22 and crosses into 23 at 36:28.
    expect(juzOf(36, 1)).toBe(22);
    expect(juzOf(36, 5)).toBe(22);
    expect(juzOf(36, 27)).toBe(22);
    expect(juzOf(36, 28)).toBe(23);
    expect(juzOf(112, 1)).toBe(30);
    expect(juzOf(114, 6)).toBe(30);
    expect(juzOf(115, 1)).toBeNull();
  });
});
