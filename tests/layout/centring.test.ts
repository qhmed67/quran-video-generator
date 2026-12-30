import { describe, expect, it } from 'vitest';
import type { VerseTimelineEntry } from '@qvg/core';
import { layoutRtlRows } from '../../src/render/layout';
import { computeUthmaniLayout } from '../../src/render/renderCaches';
import { createMockContext } from './mockCanvas';

const FONTS = { uthmani: 'Mock Uthmani', translation: 'sans', uthmaniLoaded: true };

const WORDS = ['بسم', 'الله', 'الرحمن', 'الرحيم', 'مالك', 'يوم', 'الدين', 'إياك'];

function verseWith(wordCount: number, ayahNumber = 1): VerseTimelineEntry {
  const words = Array.from({ length: wordCount }, (_, i) => ({
    index: i,
    text: WORDS[i % WORDS.length],
    startSeconds: i * 0.5,
    endSeconds: i * 0.5 + 0.4,
  }));
  return {
    verseKey: `1:${ayahNumber}`,
    ayahNumber,
    uthmani: words.map((w) => w.text).join(' '),
    translation: '',
    startSeconds: 0,
    endSeconds: wordCount * 0.5,
    words,
  };
}

describe('ink-box centring (§A.4)', () => {
  it('centres the ink box horizontally within 2px over 20 verses', () => {
    const ctx = createMockContext();
    for (let n = 1; n <= 20; n += 1) {
      const boxW = 900;
      const boxH = 1280;
      const layout = computeUthmaniLayout(ctx, verseWith(n), {
        fonts: FONTS,
        boxW,
        boxH,
        align: 'center',
      });
      expect(layout.ink, `verse ${n}`).toBeDefined();
      const centreX = (layout.ink!.left + layout.ink!.right) / 2;
      expect(Math.abs(centreX - boxW / 2), `verse ${n} centreX`).toBeLessThanOrEqual(2);
    }
  });

  it('centres ink vertically at the 4%-biased centre', () => {
    const ctx = createMockContext();
    const boxH = 1280;
    const layout = computeUthmaniLayout(ctx, verseWith(6), {
      fonts: FONTS,
      boxW: 900,
      boxH,
      align: 'center',
    });
    const inkCentreY = layout.blockTopRel + (layout.ink!.top + layout.ink!.bottom) / 2;
    expect(Math.abs(inkCentreY - boxH * 0.46)).toBeLessThanOrEqual(2);
  });

  it('never recomputes geometry for the playhead (highlight stability, §A.6)', () => {
    const ctx = createMockContext();
    const verse = verseWith(8);
    const atStart = computeUthmaniLayout(ctx, verse, {
      fonts: FONTS,
      boxW: 900,
      boxH: 1280,
      align: 'center',
    });
    // Same words, different timings = a different highlight moment.
    const midWord: VerseTimelineEntry = {
      ...verse,
      words: verse.words!.map((w) => ({ ...w, startSeconds: w.startSeconds + 100 })),
    };
    const mid = computeUthmaniLayout(ctx, midWord, {
      fonts: FONTS,
      boxW: 900,
      boxH: 1280,
      align: 'center',
    });
    const xs = (l: typeof atStart) => l.rows.flatMap((r) => r.words.map((w) => [w.index, w.x]));
    expect(xs(mid)).toEqual(xs(atStart));
  });

  it('grows a single-word verse instead of sizing it by the worst case', () => {
    const ctx = createMockContext();
    const layout = computeUthmaniLayout(ctx, verseWith(1), {
      fonts: FONTS,
      boxW: 900,
      boxH: 1280,
      align: 'center',
    });
    // Base size is contentWidth/8 ≈ 108; a lone word must end up larger.
    expect(layout.fontSize).toBeGreaterThan(108);
    expect(layout.fits).toBe(true);
  });

  it('fits the longest-verse stress case at a legible size', () => {
    const ctx = createMockContext();
    const layout = computeUthmaniLayout(ctx, verseWith(128), {
      fonts: FONTS,
      boxW: 900,
      boxH: 1280,
      align: 'center',
    });
    expect(layout.fits).toBe(true);
    expect(layout.fontSize).toBeGreaterThanOrEqual(28);
    expect(layout.ink!.left).toBeGreaterThanOrEqual(0);
    expect(layout.ink!.right).toBeLessThanOrEqual(900);
  });
});

describe('balanced line breaking (§A.5)', () => {
  it('balances a long verse to widest/narrowest < 1.35', () => {
    const ctx = createMockContext();
    const words = Array.from({ length: 60 }, (_, i) => ({
      index: i,
      text: WORDS[i % WORDS.length],
    }));
    const result = layoutRtlRows({
      ctx,
      words,
      rowWidth: 900,
      rowHeight: 200,
      fontSize: 100,
      maxRows: 20,
      marginX: 10,
      startY: 0,
      rowGap: 0,
      align: 'center',
      fontFamily: 'Mock Uthmani',
    });
    const widths = result.rows.map((r) => r.width).filter((w) => w > 0);
    const ratio = Math.max(...widths) / Math.min(...widths);
    expect(ratio).toBeLessThan(1.35);
  });

  it('keeps word order across balanced rows', () => {
    const ctx = createMockContext();
    const words = Array.from({ length: 25 }, (_, i) => ({
      index: i,
      text: WORDS[i % WORDS.length],
    }));
    const result = layoutRtlRows({
      ctx,
      words,
      rowWidth: 600,
      rowHeight: 200,
      fontSize: 100,
      maxRows: 20,
      marginX: 10,
      startY: 0,
      rowGap: 0,
      align: 'center',
      fontFamily: 'Mock Uthmani',
    });
    expect(result.rows.flatMap((r) => r.words.map((w) => w.index))).toEqual(
      words.map((w) => w.index),
    );
  });
});
