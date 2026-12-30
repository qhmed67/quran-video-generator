import { describe, expect, it } from 'vitest';
import { entriesToChapter, quranAlignAudioUrl } from './ingest-quran-align.ts';
import type { QuranAlignEntry } from './ingest-quran-align.ts';

const spec = {
  file: 'Alafasy_128kbps.json',
  slug: 'alafasy',
  name: 'Mishari Rashid al-`Afasy',
  nameArabic: null,
  audioSlug: 'qdc/mishari_al_afasy/murattal',
  style: 'murattal',
};

describe('entriesToChapter: ayah-relative spans become absolute', () => {
  it('tiles ayahs contiguously and shifts segments by the same delta', () => {
    const entries: QuranAlignEntry[] = [
      { surah: 36, ayah: 1, segments: [[0, 1, 120, 4598]] },
      {
        surah: 36,
        ayah: 2,
        segments: [
          [0, 1, 150, 400],
          [1, 2, 420, 900],
        ],
      },
    ];
    const ch = entriesToChapter(entries, 36, spec);
    expect(ch.verse_timings[0]).toEqual({
      verse_key: '36:1',
      timestamp_from: 120,
      timestamp_to: 4598,
      segments: [[1, 120, 4598]],
    });
    // Ayah 2 starts at ayah 1's end; its first segment keeps its 30 ms offset.
    expect(ch.verse_timings[1]).toEqual({
      verse_key: '36:2',
      timestamp_from: 4598,
      timestamp_to: 5348,
      segments: [
        [1, 4598, 4848],
        [2, 4868, 5348],
      ],
    });
  });

  it('keeps one triple per span, so a multi-word span undercounts and the guard rejects it', () => {
    const ch = entriesToChapter(
      [{ surah: 36, ayah: 1, segments: [[0, 2, 120, 4598]] }],
      36,
      spec,
    );
    expect(ch.verse_timings[0].segments).toEqual([[1, 120, 4598]]);
  });

  it('maps an empty entry to a null-segment timestamp', () => {
    const ch = entriesToChapter([{ surah: 36, ayah: 1, segments: [] }], 36, spec);
    expect(ch.verse_timings[0]).toEqual({
      verse_key: '36:1',
      timestamp_from: 0,
      timestamp_to: 0,
      segments: null,
    });
  });

  it('builds zero-padded audio URLs', () => {
    expect(quranAlignAudioUrl(spec, 1)).toBe(
      'https://download.quranicaudio.com/quran/qdc/mishari_al_afasy/murattal/001.mp3',
    );
    expect(quranAlignAudioUrl(spec, 36)).toContain('/036.mp3');
    expect(quranAlignAudioUrl(spec, 114)).toContain('/114.mp3');
  });
});
