/**
 * Surah and juz metadata for the Mushaf page header.
 *
 * Recorded, not remembered: the 114 names, their revelation place and their
 * ayah counts come from api.quran.com v4 `/chapters?language=ar`, and the 30
 * juz boundaries from `/juzs`, both fetched 2027-01-02. A surah can span two
 * juz, so the header asks which juz a given ayah is in rather than labelling
 * the whole surah.
 *
 * No request at runtime: this is a few kilobytes of static data.
 */

export type RevelationPlace = 'makkah' | 'madinah';

export interface SurahMeta {
  surah: number;
  /** The surah's name as the API records it, without the "سورة" prefix. */
  arabic: string;
  place: RevelationPlace;
  verses: number;
}

export interface JuzRange {
  juz: number;
  fromSurah: number;
  fromAyah: number;
  toSurah: number;
  toAyah: number;
}

export const SURAH_META: SurahMeta[] = [
  { surah: 1, arabic: 'الفاتحة', place: 'makkah', verses: 7 },
  { surah: 2, arabic: 'البقرة', place: 'madinah', verses: 286 },
  { surah: 3, arabic: 'آل عمران', place: 'madinah', verses: 200 },
  { surah: 4, arabic: 'النساء', place: 'madinah', verses: 176 },
  { surah: 5, arabic: 'المائدة', place: 'madinah', verses: 120 },
  { surah: 6, arabic: 'الأنعام', place: 'makkah', verses: 165 },
  { surah: 7, arabic: 'الأعراف', place: 'makkah', verses: 206 },
  { surah: 8, arabic: 'الأنفال', place: 'madinah', verses: 75 },
  { surah: 9, arabic: 'التوبة', place: 'madinah', verses: 129 },
  { surah: 10, arabic: 'يونس', place: 'makkah', verses: 109 },
  { surah: 11, arabic: 'هود', place: 'makkah', verses: 123 },
  { surah: 12, arabic: 'يوسف', place: 'makkah', verses: 111 },
  { surah: 13, arabic: 'الرعد', place: 'madinah', verses: 43 },
  { surah: 14, arabic: 'ابراهيم', place: 'makkah', verses: 52 },
  { surah: 15, arabic: 'الحجر', place: 'makkah', verses: 99 },
  { surah: 16, arabic: 'النحل', place: 'makkah', verses: 128 },
  { surah: 17, arabic: 'الإسراء', place: 'makkah', verses: 111 },
  { surah: 18, arabic: 'الكهف', place: 'makkah', verses: 110 },
  { surah: 19, arabic: 'مريم', place: 'makkah', verses: 98 },
  { surah: 20, arabic: 'طه', place: 'makkah', verses: 135 },
  { surah: 21, arabic: 'الأنبياء', place: 'makkah', verses: 112 },
  { surah: 22, arabic: 'الحج', place: 'madinah', verses: 78 },
  { surah: 23, arabic: 'المؤمنون', place: 'makkah', verses: 118 },
  { surah: 24, arabic: 'النور', place: 'madinah', verses: 64 },
  { surah: 25, arabic: 'الفرقان', place: 'makkah', verses: 77 },
  { surah: 26, arabic: 'الشعراء', place: 'makkah', verses: 227 },
  { surah: 27, arabic: 'النمل', place: 'makkah', verses: 93 },
  { surah: 28, arabic: 'القصص', place: 'makkah', verses: 88 },
  { surah: 29, arabic: 'العنكبوت', place: 'makkah', verses: 69 },
  { surah: 30, arabic: 'الروم', place: 'makkah', verses: 60 },
  { surah: 31, arabic: 'لقمان', place: 'makkah', verses: 34 },
  { surah: 32, arabic: 'السجدة', place: 'makkah', verses: 30 },
  { surah: 33, arabic: 'الأحزاب', place: 'madinah', verses: 73 },
  { surah: 34, arabic: 'سبإ', place: 'makkah', verses: 54 },
  { surah: 35, arabic: 'فاطر', place: 'makkah', verses: 45 },
  { surah: 36, arabic: 'يس', place: 'makkah', verses: 83 },
  { surah: 37, arabic: 'الصافات', place: 'makkah', verses: 182 },
  { surah: 38, arabic: 'ص', place: 'makkah', verses: 88 },
  { surah: 39, arabic: 'الزمر', place: 'makkah', verses: 75 },
  { surah: 40, arabic: 'غافر', place: 'makkah', verses: 85 },
  { surah: 41, arabic: 'فصلت', place: 'makkah', verses: 54 },
  { surah: 42, arabic: 'الشورى', place: 'makkah', verses: 53 },
  { surah: 43, arabic: 'الزخرف', place: 'makkah', verses: 89 },
  { surah: 44, arabic: 'الدخان', place: 'makkah', verses: 59 },
  { surah: 45, arabic: 'الجاثية', place: 'makkah', verses: 37 },
  { surah: 46, arabic: 'الأحقاف', place: 'makkah', verses: 35 },
  { surah: 47, arabic: 'محمد', place: 'madinah', verses: 38 },
  { surah: 48, arabic: 'الفتح', place: 'madinah', verses: 29 },
  { surah: 49, arabic: 'الحجرات', place: 'madinah', verses: 18 },
  { surah: 50, arabic: 'ق', place: 'makkah', verses: 45 },
  { surah: 51, arabic: 'الذاريات', place: 'makkah', verses: 60 },
  { surah: 52, arabic: 'الطور', place: 'makkah', verses: 49 },
  { surah: 53, arabic: 'النجم', place: 'makkah', verses: 62 },
  { surah: 54, arabic: 'القمر', place: 'makkah', verses: 55 },
  { surah: 55, arabic: 'الرحمن', place: 'madinah', verses: 78 },
  { surah: 56, arabic: 'الواقعة', place: 'makkah', verses: 96 },
  { surah: 57, arabic: 'الحديد', place: 'madinah', verses: 29 },
  { surah: 58, arabic: 'المجادلة', place: 'madinah', verses: 22 },
  { surah: 59, arabic: 'الحشر', place: 'madinah', verses: 24 },
  { surah: 60, arabic: 'الممتحنة', place: 'madinah', verses: 13 },
  { surah: 61, arabic: 'الصف', place: 'madinah', verses: 14 },
  { surah: 62, arabic: 'الجمعة', place: 'madinah', verses: 11 },
  { surah: 63, arabic: 'المنافقون', place: 'madinah', verses: 11 },
  { surah: 64, arabic: 'التغابن', place: 'madinah', verses: 18 },
  { surah: 65, arabic: 'الطلاق', place: 'madinah', verses: 12 },
  { surah: 66, arabic: 'التحريم', place: 'madinah', verses: 12 },
  { surah: 67, arabic: 'الملك', place: 'makkah', verses: 30 },
  { surah: 68, arabic: 'القلم', place: 'makkah', verses: 52 },
  { surah: 69, arabic: 'الحاقة', place: 'makkah', verses: 52 },
  { surah: 70, arabic: 'المعارج', place: 'makkah', verses: 44 },
  { surah: 71, arabic: 'نوح', place: 'makkah', verses: 28 },
  { surah: 72, arabic: 'الجن', place: 'makkah', verses: 28 },
  { surah: 73, arabic: 'المزمل', place: 'makkah', verses: 20 },
  { surah: 74, arabic: 'المدثر', place: 'makkah', verses: 56 },
  { surah: 75, arabic: 'القيامة', place: 'makkah', verses: 40 },
  { surah: 76, arabic: 'الانسان', place: 'madinah', verses: 31 },
  { surah: 77, arabic: 'المرسلات', place: 'makkah', verses: 50 },
  { surah: 78, arabic: 'النبإ', place: 'makkah', verses: 40 },
  { surah: 79, arabic: 'النازعات', place: 'makkah', verses: 46 },
  { surah: 80, arabic: 'عبس', place: 'makkah', verses: 42 },
  { surah: 81, arabic: 'التكوير', place: 'makkah', verses: 29 },
  { surah: 82, arabic: 'الإنفطار', place: 'makkah', verses: 19 },
  { surah: 83, arabic: 'المطففين', place: 'makkah', verses: 36 },
  { surah: 84, arabic: 'الإنشقاق', place: 'makkah', verses: 25 },
  { surah: 85, arabic: 'البروج', place: 'makkah', verses: 22 },
  { surah: 86, arabic: 'الطارق', place: 'makkah', verses: 17 },
  { surah: 87, arabic: 'الأعلى', place: 'makkah', verses: 19 },
  { surah: 88, arabic: 'الغاشية', place: 'makkah', verses: 26 },
  { surah: 89, arabic: 'الفجر', place: 'makkah', verses: 30 },
  { surah: 90, arabic: 'البلد', place: 'makkah', verses: 20 },
  { surah: 91, arabic: 'الشمس', place: 'makkah', verses: 15 },
  { surah: 92, arabic: 'الليل', place: 'makkah', verses: 21 },
  { surah: 93, arabic: 'الضحى', place: 'makkah', verses: 11 },
  { surah: 94, arabic: 'الشرح', place: 'makkah', verses: 8 },
  { surah: 95, arabic: 'التين', place: 'makkah', verses: 8 },
  { surah: 96, arabic: 'العلق', place: 'makkah', verses: 19 },
  { surah: 97, arabic: 'القدر', place: 'makkah', verses: 5 },
  { surah: 98, arabic: 'البينة', place: 'madinah', verses: 8 },
  { surah: 99, arabic: 'الزلزلة', place: 'madinah', verses: 8 },
  { surah: 100, arabic: 'العاديات', place: 'makkah', verses: 11 },
  { surah: 101, arabic: 'القارعة', place: 'makkah', verses: 11 },
  { surah: 102, arabic: 'التكاثر', place: 'makkah', verses: 8 },
  { surah: 103, arabic: 'العصر', place: 'makkah', verses: 3 },
  { surah: 104, arabic: 'الهمزة', place: 'makkah', verses: 9 },
  { surah: 105, arabic: 'الفيل', place: 'makkah', verses: 5 },
  { surah: 106, arabic: 'قريش', place: 'makkah', verses: 4 },
  { surah: 107, arabic: 'الماعون', place: 'makkah', verses: 7 },
  { surah: 108, arabic: 'الكوثر', place: 'makkah', verses: 3 },
  { surah: 109, arabic: 'الكافرون', place: 'makkah', verses: 6 },
  { surah: 110, arabic: 'النصر', place: 'madinah', verses: 3 },
  { surah: 111, arabic: 'المسد', place: 'makkah', verses: 5 },
  { surah: 112, arabic: 'الإخلاص', place: 'makkah', verses: 4 },
  { surah: 113, arabic: 'الفلق', place: 'makkah', verses: 5 },
  { surah: 114, arabic: 'الناس', place: 'makkah', verses: 6 },
];

export const JUZ_RANGES: JuzRange[] = [
  { juz: 1, fromSurah: 1, fromAyah: 1, toSurah: 2, toAyah: 141 },
  { juz: 2, fromSurah: 2, fromAyah: 142, toSurah: 2, toAyah: 252 },
  { juz: 3, fromSurah: 2, fromAyah: 253, toSurah: 3, toAyah: 92 },
  { juz: 4, fromSurah: 3, fromAyah: 93, toSurah: 4, toAyah: 23 },
  { juz: 5, fromSurah: 4, fromAyah: 24, toSurah: 4, toAyah: 147 },
  { juz: 6, fromSurah: 4, fromAyah: 148, toSurah: 5, toAyah: 81 },
  { juz: 7, fromSurah: 5, fromAyah: 82, toSurah: 6, toAyah: 110 },
  { juz: 8, fromSurah: 6, fromAyah: 111, toSurah: 7, toAyah: 87 },
  { juz: 9, fromSurah: 7, fromAyah: 88, toSurah: 8, toAyah: 40 },
  { juz: 10, fromSurah: 8, fromAyah: 41, toSurah: 9, toAyah: 92 },
  { juz: 11, fromSurah: 9, fromAyah: 93, toSurah: 11, toAyah: 5 },
  { juz: 12, fromSurah: 11, fromAyah: 6, toSurah: 12, toAyah: 52 },
  { juz: 13, fromSurah: 12, fromAyah: 53, toSurah: 14, toAyah: 52 },
  { juz: 14, fromSurah: 15, fromAyah: 1, toSurah: 16, toAyah: 128 },
  { juz: 15, fromSurah: 17, fromAyah: 1, toSurah: 18, toAyah: 74 },
  { juz: 16, fromSurah: 18, fromAyah: 75, toSurah: 20, toAyah: 135 },
  { juz: 17, fromSurah: 21, fromAyah: 1, toSurah: 22, toAyah: 78 },
  { juz: 18, fromSurah: 23, fromAyah: 1, toSurah: 25, toAyah: 20 },
  { juz: 19, fromSurah: 25, fromAyah: 21, toSurah: 27, toAyah: 55 },
  { juz: 20, fromSurah: 27, fromAyah: 56, toSurah: 29, toAyah: 45 },
  { juz: 21, fromSurah: 29, fromAyah: 46, toSurah: 33, toAyah: 30 },
  { juz: 22, fromSurah: 33, fromAyah: 31, toSurah: 36, toAyah: 27 },
  { juz: 23, fromSurah: 36, fromAyah: 28, toSurah: 39, toAyah: 31 },
  { juz: 24, fromSurah: 39, fromAyah: 32, toSurah: 41, toAyah: 46 },
  { juz: 25, fromSurah: 41, fromAyah: 47, toSurah: 45, toAyah: 37 },
  { juz: 26, fromSurah: 46, fromAyah: 1, toSurah: 51, toAyah: 30 },
  { juz: 27, fromSurah: 51, fromAyah: 31, toSurah: 57, toAyah: 29 },
  { juz: 28, fromSurah: 58, fromAyah: 1, toSurah: 66, toAyah: 12 },
  { juz: 29, fromSurah: 67, fromAyah: 1, toSurah: 77, toAyah: 50 },
  { juz: 30, fromSurah: 78, fromAyah: 1, toSurah: 114, toAyah: 6 },
];

export function surahMeta(surah: number): SurahMeta | null {
  return SURAH_META.find((s) => s.surah === surah) ?? null;
}

/** The juz an ayah falls in, or null for an ayah outside the mushaf. */
export function juzOf(surah: number, ayah: number): number | null {
  const key = surah * 1000 + ayah;
  for (const range of JUZ_RANGES) {
    const start = range.fromSurah * 1000 + range.fromAyah;
    const end = range.toSurah * 1000 + range.toAyah;
    if (key >= start && key <= end) return range.juz;
  }
  return null;
}

/** "سُورَةُ يس" - the label the mockup's header carries. */
export function surahTitle(meta: SurahMeta): string {
  return `سُورَةُ ${meta.arabic}`;
}
