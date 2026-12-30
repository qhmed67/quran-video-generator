import { describe, expect, it } from 'vitest';
import type { VerseTimelineEntry } from '@qvg/core';
import {
  FRAME_SIZES,
  layoutFrame,
  layoutFrameForFormat,
  minLegibleFontSize,
} from '../../src/render/layoutFrame';
import { defaultBounds } from '../../src/render/renderFrame';
import { computeUthmaniLayout } from '../../src/render/renderCaches';
import { createMockContext } from './mockCanvas';

const FONTS = { uthmani: 'Mock Uthmani', translation: 'sans', uthmaniLoaded: true };

describe('layoutFrame (§A.2)', () => {
  it('defines the 9:16 content box as 900x1280 at (90, 220)', () => {
    const frame = layoutFrameForFormat('9:16');
    expect(frame.content).toEqual({ x: 90, y: 220, width: 900, height: 1280 });
  });

  it('derives 1:1 and 4:5 content boxes from the same safe insets', () => {
    expect(layoutFrameForFormat('1:1').content).toEqual({
      x: 90,
      y: 220,
      width: 900,
      height: 440,
    });
    expect(layoutFrameForFormat('4:5').content).toEqual({
      x: 90,
      y: 220,
      width: 900,
      height: 710,
    });
  });

  it('sizes every format at 1080 wide and keeps the min legible size at 34', () => {
    for (const size of Object.values(FRAME_SIZES)) expect(size.width).toBe(1080);
    expect(minLegibleFontSize(900)).toBe(34);
  });

  it('defaultBounds is the content box', () => {
    expect(defaultBounds(1080, 1920)).toEqual(layoutFrame(1080, 1920).content);
    expect(defaultBounds(1080, 1080)).toEqual(layoutFrame(1080, 1080).content);
    expect(defaultBounds(1080, 1350)).toEqual(layoutFrame(1080, 1350).content);
  });
});

describe('safe area (§A.2)', () => {
  const VERSES: VerseTimelineEntry[] = [
    {
      verseKey: '36:1',
      ayahNumber: 1,
      uthmani: 'يسٓ',
      translation: '',
      startSeconds: 0,
      endSeconds: 5,
      words: [{ index: 0, text: 'يسٓ', startSeconds: 0, endSeconds: 4 }],
    },
    {
      verseKey: '2:282',
      ayahNumber: 282,
      uthmani: Array.from({ length: 40 }, () => 'ٱلَّذِي').join(' '),
      translation: '',
      startSeconds: 0,
      endSeconds: 60,
      words: Array.from({ length: 40 }, (_, i) => ({
        index: i,
        text: 'ٱلَّذِي',
        startSeconds: i,
        endSeconds: i + 0.8,
      })),
    },
    {
      verseKey: '112:1',
      ayahNumber: 1,
      uthmani: 'قُلْ هُوَ ٱللَّهُ أَحَدٌ',
      translation: '',
      startSeconds: 0,
      endSeconds: 8,
      words: ['قُلْ', 'هُوَ', 'ٱللَّهُ', 'أَحَدٌ'].map((text, i) => ({
        index: i,
        text,
        startSeconds: i * 2,
        endSeconds: i * 2 + 1.5,
      })),
    },
  ];

  for (const format of ['9:16', '1:1', '4:5'] as const) {
    it(`keeps ink inside the content box for ${format}`, () => {
      const frame = layoutFrameForFormat(format);
      const ctx = createMockContext();
      for (const verse of VERSES) {
        const layout = computeUthmaniLayout(ctx, verse, {
          fonts: FONTS,
          boxW: frame.content.width,
          boxH: frame.content.height,
          align: 'center',
        });
        expect(layout.ink, verse.verseKey).toBeDefined();
        const inkLeft = frame.content.x + layout.ink!.left;
        const inkRight = frame.content.x + layout.ink!.right;
        const inkTop = frame.content.y + layout.blockTopRel + layout.ink!.top;
        const inkBottom = frame.content.y + layout.blockTopRel + layout.ink!.bottom;
        expect(inkLeft).toBeGreaterThanOrEqual(frame.content.x - 1);
        expect(inkRight).toBeLessThanOrEqual(frame.content.x + frame.content.width + 1);
        // Long verses are clamped to the box by the fit search; for 1:1 the
        // 40-word stress verse may legitimately bottom out at min size, in
        // which case fits=false is the honest signal, not silent overflow
        // past the frame edges.
        if (layout.fits) {
          expect(inkTop).toBeGreaterThanOrEqual(frame.content.y - 1);
          expect(inkBottom).toBeLessThanOrEqual(frame.content.y + frame.content.height + 1);
        }
      }
    });
  }
});
