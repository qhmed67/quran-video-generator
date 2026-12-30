/**
 * Render caches (plan phase 4 performance work).
 *
 * Per-verse rusted layout caches, scratch canvases reused across frames, and
 * the word-hl tier rasters, all cleared together by `clearRenderCaches` when
 * fonts or content change. Extracted from renderFrame to keep files small.
 */

import type { Canvas2DContext, VerseTimelineEntry } from '@qvg/core';
import {
  countArabicLetters,
  displayWordText,
  stripAyahOrnaments,
  stripQuranicMarks,
  toArabicIndicDigits,
} from '@qvg/core';
import type { FontSet } from './fonts';
import type { HorizontalAlign, RowLayout, WordDef } from './layout';
import { layoutTextBlock, rowHeightFor } from './layout';
import { minLegibleFontSize } from './layoutFrame';
import type { TextBounds } from './renderFrame';

const VERTICAL_SAFETY_PAD = 12;

export interface UthmaniTextMeasure {
  width: number;
  height: number;
  fits: boolean;
  fontSize: number;
}

export interface UthmaniLayout extends UthmaniTextMeasure {
  rows: RowLayout[];
  blockTopRel: number;
  /** Ink box relative to the caption box (before `blockTopRel` is applied to y). */
  ink?: import('./layout').InkBox;
}

export interface ScratchCanvas {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: Canvas2DContext;
}

export interface VerseCache {
  /** Stable id, so raster cache keys stay unique across timelines. */
  id: number;
  layouts: Map<string, UthmaniLayout>;
}

let nextVerseCacheId = 1;
const verseCaches = new WeakMap<VerseTimelineEntry, VerseCache>();

export function verseCacheOf(verse: VerseTimelineEntry): VerseCache {
  let cache = verseCaches.get(verse);
  if (!cache) {
    cache = { id: nextVerseCacheId++, layouts: new Map() };
    verseCaches.set(verse, cache);
  }
  return cache;
}

export const MAX_LAYOUTS_PER_VERSE = 12;

export function layoutCacheKey(
  opts: {
    boxW: number;
    boxH: number;
    align: HorizontalAlign;
    atMinFont?: boolean;
    showAyahNumber?: boolean;
  },
  fonts: FontSet,
): string {
  return [
    fonts.uthmani,
    fonts.uthmaniLoaded ? 'loaded' : 'fallback',
    opts.boxW,
    opts.boxH,
    opts.align,
    opts.atMinFont ? 'min' : 'fit',
    opts.showAyahNumber === false ? 'no-number' : 'number',
  ].join('|');
}

export function buildUthmaniLayout(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: {
    fonts: FontSet;
    boxW: number;
    boxH: number;
    align: HorizontalAlign;
    atMinFont?: boolean;
    showAyahNumber?: boolean;
  },
): UthmaniLayout {
  const cache = verseCacheOf(verse);
  const key = layoutCacheKey(opts, opts.fonts);
  const cached = cache.layouts.get(key);
  if (cached) return cached;

  const layout = computeUthmaniLayout(ctx, verse, opts);
  if (cache.layouts.size >= MAX_LAYOUTS_PER_VERSE) {
    const oldest = cache.layouts.keys().next();
    if (!oldest.done) cache.layouts.delete(oldest.value);
  }
  cache.layouts.set(key, layout);
  return layout;
}

export function computeUthmaniLayout(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: {
    fonts: FontSet;
    boxW: number;
    boxH: number;
    align: HorizontalAlign;
    atMinFont?: boolean;
    showAyahNumber?: boolean;
  },
): UthmaniLayout {
  const { fonts, boxW, boxH, align, atMinFont, showAyahNumber } = opts;
  const displayWords: WordDef[] = verse.words
    ? verse.words
        .map((w) => ({ index: w.index, text: displayWordText(w.text).trim() }))
        .filter((w) => w.text.length > 0 && countArabicLetters(w.text) > 0)
    : (() => {
        const raw = stripAyahOrnaments(stripQuranicMarks(verse.uthmani)).trim();
        const parts = raw.length ? raw.split(/\s+/) : [];
        const kept: WordDef[] = [];
        for (const part of parts) {
          const text = displayWordText(part).trim();
          if (text.length > 0 && countArabicLetters(text) > 0) {
            kept.push({ index: kept.length, text });
          }
        }
        return kept;
      })();

  if (displayWords.length > 0 && showAyahNumber !== false) {
    const last = displayWords[displayWords.length - 1];
    last.text = last.text + ' ' + toArabicIndicDigits(verse.ayahNumber);
  }

  const rowGap = Math.round(boxH * 0.02);
  const marginX = Math.round(boxW * 0.02);
  // Base size derives from the content width (§A.3); the layout ladder then
  // grows short verses and steps long ones down to the legible floor.
  const contentWidth = Math.max(1, boxW - marginX * 2);
  const initialFont = Math.max(8, Math.round(contentWidth / 8));
  const minFont = minLegibleFontSize(contentWidth);

  const fitted = layoutTextBlock({
    ctx,
    words: displayWords,
    rowWidth: boxW,
    boxH,
    marginX,
    startY: 0,
    rowGap,
    initialFontSize: atMinFont ? minFont : initialFont,
    minFontSize: minFont,
    fixedFont: atMinFont ? true : undefined,
    align,
    fontFamily: fonts.uthmani,
    fontReady: fonts.uthmaniLoaded,
  });

  const rowCount = fitted.rows.length;
  const fittedRowHeight = rowHeightFor(fitted.fontSize, {
    ctx,
    fontFamily: fonts.uthmani,
    fontReady: fonts.uthmaniLoaded,
  });
  const blockHeight = rowCount * fittedRowHeight + Math.max(0, rowCount - 1) * rowGap;
  const availableHeight = boxH - 2 * VERTICAL_SAFETY_PAD;
  let blockTopRel = VERTICAL_SAFETY_PAD + (availableHeight - blockHeight) / 2;

  // Centre the *ink* (§A.4), biased 4% of the box height above centre so a
  // long verse never crowds the caption zone at the bottom of the screen.
  const ink = fitted.ink;
  if (ink && Number.isFinite(ink.top) && Number.isFinite(ink.bottom)) {
    const inkCentre = (ink.top + ink.bottom) / 2;
    const targetCentre = boxH * 0.46;
    blockTopRel += targetCentre - (blockTopRel + inkCentre);
    const inkHeight = ink.bottom - ink.top;
    if (inkHeight <= boxH) {
      blockTopRel = Math.min(Math.max(blockTopRel, -ink.top), boxH - ink.bottom);
    }
  }

  return {
    rows: fitted.rows,
    fontSize: fitted.fontSize,
    fits: fitted.fits,
    width: fitted.blockWidth,
    height: blockHeight,
    blockTopRel,
    ink: fitted.ink,
  };
}

export function layoutUthmaniText(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: { fonts: FontSet; boxW: number; boxH: number; align: HorizontalAlign; atMinFont?: boolean },
): UthmaniTextMeasure {
  const layout = buildUthmaniLayout(ctx, verse, opts);
  return {
    width: layout.width,
    height: layout.height,
    fits: layout.fits,
    fontSize: layout.fontSize,
  };
}

/**
 * Word boxes in the same coordinates the renderer paints with.
 *
 * The hit-test index must agree with the frame pixel for pixel, so it reuses
 * this layout instead of re-deriving fonts, gaps and vertical centring. The
 * returned coordinates are relative to the frame (not to the text box): the
 * caller only adds nothing, because the renderer translates by the same
 * `bounds` origin before painting.
 */
export function layoutVerseWordBoxes(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: { fonts: FontSet; bounds: TextBounds; align: HorizontalAlign; showAyahNumber?: boolean },
): {
  height: number;
  boxes: { index: number; text: string; x: number; y: number; width: number; height: number }[];
} {
  const { fonts, bounds, align, showAyahNumber } = opts;
  const layout = buildUthmaniLayout(ctx, verse, {
    fonts,
    boxW: bounds.width,
    boxH: bounds.height,
    align,
    showAyahNumber,
  });
  const boxes = layout.rows.flatMap((row) =>
    row.words.map((word) => ({
      index: word.index,
      text: word.text,
      // `word.x` is the pen position, which for RTL is the word's RIGHT edge:
      // Arabic glyphs extend leftward from it. The box therefore starts one
      // width earlier.
      x: bounds.x + word.x - word.width,
      // `row.y` is the baseline inside the block, `blockTopRel` centres the
      // block in the box, and `bounds.y` is the box origin in the frame.
      y: bounds.y + layout.blockTopRel + row.y,
      width: word.width,
      // Glyph height, not the row pitch: the row includes the line gap, which
      // would make a hit area taller than the words a reader can see.
      height: layout.fontSize,
    })),
  );
  return { height: layout.height, boxes };
}

/**
 * Creates a scratch canvas we can render fully-opaque glyphs onto before
 * compositing the flattened result with the fade opacity. Works both on the
 * main thread (HTMLCanvasElement) and on an OffscreenCanvas in a worker.
 */
export function createBufferCanvas(width: number, height: number): ScratchCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d') as unknown as Canvas2DContext;
    return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d') as Canvas2DContext;
  return { canvas, ctx };
}

/* Scratch buffers, reused between frames and between verses. A 1080-wide
 * buffer is several megabytes, so allocating one per frame (as the old code
 * did, once or twice per frame) meant the GC had to reclaim hundreds of
 * megabytes a second while playing — visible as stutter. */
const scratchBuffers = new Map<string, ScratchCanvas[]>();
const MAX_SCRATCH_SIZES = 3;

export function scratchBuffer(
  pixelWidth: number,
  pixelHeight: number,
  slot: number,
): ScratchCanvas {
  const key = `${pixelWidth}x${pixelHeight}`;
  let buffers = scratchBuffers.get(key);
  if (!buffers) {
    if (scratchBuffers.size >= MAX_SCRATCH_SIZES) {
      const oldest = scratchBuffers.keys().next();
      if (!oldest.done) scratchBuffers.delete(oldest.value);
    }
    buffers = [];
    scratchBuffers.set(key, buffers);
  }
  let buffer = buffers[slot];
  if (!buffer) {
    buffer = createBufferCanvas(pixelWidth, pixelHeight);
    buffers[slot] = buffer;
  }
  return buffer;
}

/** Resets a pooled buffer so it can be painted into from a clean slate, with
 *  logical coordinates (originX, originY) landing at the buffer's top-left. */
export function resetScratchAt(
  buffer: ScratchCanvas,
  deviceScale: number,
  originX: number,
  originY: number,
): Canvas2DContext {
  const { ctx } = buffer;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
  ctx.translate(-originX, -originY);
  return ctx;
}

/* Rasterised glyph tiers, keyed by verse + layout + styling. Only a handful can
 * be live at once (one tier per verse is usually enough), so the cache is a
 * small LRU. */
export interface TierCacheEntry {
  buffer: ScratchCanvas;
  /** False until the raster has been painted; empty tiers are not composited. */
  painted: boolean;
}

const tierRasters = new Map<string, TierCacheEntry>();
const MAX_TIER_RASTERS = 4;

export function tierRaster(key: string, pixelWidth: number, pixelHeight: number): TierCacheEntry {
  const existing = tierRasters.get(key);
  if (
    existing &&
    existing.buffer.canvas.width === pixelWidth &&
    existing.buffer.canvas.height === pixelHeight
  ) {
    // Refresh recency: Map keeps insertion order.
    tierRasters.delete(key);
    tierRasters.set(key, existing);
    return existing;
  }
  const created: TierCacheEntry = {
    buffer: createBufferCanvas(pixelWidth, pixelHeight),
    painted: false,
  };
  tierRasters.delete(key);
  tierRasters.set(key, created);
  while (tierRasters.size > MAX_TIER_RASTERS) {
    const oldest = tierRasters.keys().next();
    if (oldest.done || oldest.value === key) break;
    tierRasters.delete(oldest.value);
  }
  return created;
}

/** Drops cached glyph rasters; used when a font finishes loading and the old
 * rasterised glyph outlines are no longer what the frame should show. */
export function clearRenderCaches(): void {
  tierRasters.clear();
  scratchBuffers.clear();
}
