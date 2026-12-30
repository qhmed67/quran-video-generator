import type { Canvas2DContext } from '@qvg/core';

/**
 * Mock 2D context whose `measureText` reports asymmetric ink metrics
 * (actualBoundingBox*), so ink-box centring has something real to correct:
 * ink occupies 80% of the advance to the left of the pen and 10% to the
 * right, i.e. the ink centre sits well left of the advance centre.
 */
export function createMockContext(): Canvas2DContext {
  const ctx = {
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'ltr',
    fillStyle: '',
    measureText(text: string) {
      const match = /(\d+)px/.exec(ctx.font);
      const fontSize = match ? Number(match[1]) : 16;
      const width = [...text].length * fontSize * 0.12;
      return {
        width,
        actualBoundingBoxLeft: width * 0.8,
        actualBoundingBoxRight: width * 0.1,
        actualBoundingBoxAscent: fontSize * 0.72,
        actualBoundingBoxDescent: fontSize * 0.24,
        fontBoundingBoxAscent: fontSize * 0.9,
        fontBoundingBoxDescent: fontSize * 0.3,
      };
    },
    save() {},
    restore() {},
  };
  return ctx as unknown as Canvas2DContext;
}

export function mockFontSizeOf(ctx: Canvas2DContext): number {
  const match = /(\d+)px/.exec((ctx as { font: string }).font);
  return match ? Number(match[1]) : 16;
}
