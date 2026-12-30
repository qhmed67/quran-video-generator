/**
 * The one source of truth for frame geometry (plan §A.2): frame sizes, the
 * platform safe area, and the content box everything must render inside.
 * Preview, export and tests all consume this instead of per-component
 * magic numbers.
 *
 * Safe-area insets are specified at the 1080-wide reference frame and scale
 * proportionally with width:
 *   top 220 (status bar + Reels chrome), bottom 420 (caption, action rail),
 *   sides 90.
 */

export type FrameFormat = '9:16' | '1:1' | '4:5';

export const FRAME_SIZES: Record<FrameFormat, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

const REFERENCE_WIDTH = 1080;
export const SAFE_TOP_PX = 220;
export const SAFE_BOTTOM_PX = 420;
export const SAFE_SIDE_PX = 90;

/** Minimum legible mushaf size on a 1080-wide frame (§A.3). */
export const MIN_FONT_PX_AT_1080 = 34;

export interface LayoutFrame {
  format: FrameFormat;
  width: number;
  height: number;
  safe: { top: number; bottom: number; left: number; right: number };
  content: { x: number; y: number; width: number; height: number };
}

/** Nearest supported format for an arbitrary frame size. */
export function frameFormatFor(width: number, height: number): FrameFormat {
  const ratio = height / Math.max(1, width);
  const candidates: [FrameFormat, number][] = [
    ['9:16', 16 / 9],
    ['1:1', 1],
    ['4:5', 5 / 4],
  ];
  let best: FrameFormat = '9:16';
  let bestDiff = Infinity;
  for (const [format, r] of candidates) {
    const diff = Math.abs(ratio - r);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = format;
    }
  }
  return best;
}

export function layoutFrame(
  width: number,
  height: number,
  format: FrameFormat = frameFormatFor(width, height),
): LayoutFrame {
  const scale = width / REFERENCE_WIDTH;
  const top = Math.round(SAFE_TOP_PX * scale);
  const bottom = Math.round(SAFE_BOTTOM_PX * scale);
  const side = Math.round(SAFE_SIDE_PX * scale);
  return {
    format,
    width,
    height,
    safe: { top, bottom, left: side, right: side },
    content: {
      x: side,
      y: top,
      width: Math.max(1, width - side * 2),
      height: Math.max(1, height - top - bottom),
    },
  };
}

export function layoutFrameForFormat(format: FrameFormat): LayoutFrame {
  const { width, height } = FRAME_SIZES[format];
  return layoutFrame(width, height, format);
}

/**
 * Minimum legible font size for a content box of the given width. The
 * content box of a 1080-wide frame is 900 px, so that is the reference:
 * a 900-wide box keeps the 34 px floor, narrower boxes scale down.
 */
export function minLegibleFontSize(contentWidth: number): number {
  const referenceContentWidth = REFERENCE_WIDTH - SAFE_SIDE_PX * 2;
  return Math.max(8, Math.round((MIN_FONT_PX_AT_1080 * contentWidth) / referenceContentWidth));
}
