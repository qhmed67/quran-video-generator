import type { Canvas2DContext } from '@qvg/core';

export interface WordDef {
  index: number;
  text: string;
}

export interface WordLayout {
  index: number;
  text: string;
  x: number;
  y: number;
  width: number;
  ayahSuffix?: string;
}

export interface RowLayout {
  words: WordLayout[];
  y: number;
  width: number;
}

/** Ink bounding box in layout coordinates (x from the box's left edge). */
export interface InkBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface RtlLayoutResult {
  rows: RowLayout[];
  overflow: boolean;
  neededRows: number;
  ink?: InkBox;
}

export type HorizontalAlign = 'center' | 'right' | 'left';

const WORD_GAP_RATIO = 0.55;
const GLYPH_MARGIN_RATIO = 0.06;
const MIN_WORD_GAP = 9;
const LINE_HEIGHT_RATIO = 2.0;
/** Extra clear space below the probe ink when deriving the line height. */
const LINE_HEIGHT_GAP_EM = 0.12;
/** Glyphs whose ink bounds the line box: tall/deep marks of the mushaf face. */
const LINE_HEIGHT_PROBES = ['أَ', 'يٰ', 'ۖ', '۝'];

/**
 * Explicit size ladder (§A.3): searched largest-first from the base size,
 * then continued in 0.86 steps down to the minimum legible size.
 */
export const SIZE_LADDER_FACTORS = [1.0, 0.86, 0.74, 0.64, 0.56] as const;

export function fontSizeLadder(baseSize: number, minFontSize: number): number[] {
  const sizes: number[] = [];
  const push = (s: number) => {
    const v = Math.max(minFontSize, Math.round(s));
    if (!sizes.includes(v)) sizes.push(v);
  };
  for (const f of SIZE_LADDER_FACTORS) push(baseSize * f);
  let next = sizes[sizes.length - 1];
  while (next > minFontSize) {
    next = Math.max(minFontSize, Math.round(next * 0.86));
    push(next);
  }
  return sizes.sort((a, b) => b - a);
}

function wordGapFor(fontSize: number): number {
  return Math.max(MIN_WORD_GAP, fontSize * WORD_GAP_RATIO);
}

/* Script-driven line height (§A.3): the mushaf face's own ink for the
 * tallest/deepest probe glyphs, plus a fixed gap — never a bare `1.2 × size`.
 * Cached per (family, size) once the real face is loaded; before that the
 * fallback ratio is used and nothing is cached (fallback metrics must never
 * poison the cache — see the font-ready assertion in the layout tests). */
const lineHeightCache = new Map<string, number>();

export function rowHeightFor(
  fontSize: number,
  opts?: { ctx?: Canvas2DContext; fontFamily?: string; fontReady?: boolean },
): number {
  const fallback = Math.round(fontSize * LINE_HEIGHT_RATIO);
  if (!opts?.ctx || !opts.fontReady || !opts.fontFamily) return fallback;

  const key = `${opts.fontFamily}@${fontSize}`;
  const cached = lineHeightCache.get(key);
  if (cached !== undefined) return cached;

  const { ctx } = opts;
  // Mock contexts in unit tests may not implement save/restore.
  const canSave = typeof ctx.save === 'function' && typeof ctx.restore === 'function';
  if (canSave) ctx.save();
  ctx.font = `400 ${fontSize}px ${opts.fontFamily}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'rtl';
  let inkHeight = 0;
  for (const probe of LINE_HEIGHT_PROBES) {
    const m = ctx.measureText(probe);
    const ascent = m.actualBoundingBoxAscent ?? m.fontBoundingBoxAscent ?? 0;
    const descent = m.actualBoundingBoxDescent ?? m.fontBoundingBoxDescent ?? 0;
    inkHeight = Math.max(inkHeight, ascent + descent);
  }
  if (canSave) ctx.restore();

  if (!(inkHeight > 0)) return fallback;
  const height = Math.max(
    Math.round(fontSize * 1.1),
    Math.round(inkHeight + fontSize * LINE_HEIGHT_GAP_EM),
  );
  if (lineHeightCache.size >= 64) {
    const oldest = lineHeightCache.keys().next();
    if (!oldest.done) lineHeightCache.delete(oldest.value);
  }
  lineHeightCache.set(key, height);
  return height;
}

function measureWordWidth(ctx: Canvas2DContext, text: string, fontSize: number): number {
  return ctx.measureText(text).width + fontSize * GLYPH_MARGIN_RATIO;
}

interface InkExtent {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Ink extent of one word painted at pen x (its right edge, `textAlign:
 * 'right'`). Uses `TextMetrics.actualBoundingBox*` — the font's own ink
 * bounds — when the canvas provides them, and falls back to the advance box
 * otherwise (mock canvases in unit tests).
 */
function inkExtentOf(
  ctx: Canvas2DContext,
  text: string,
  penX: number,
  baselineY: number,
  fontSize: number,
): InkExtent {
  const m = ctx.measureText(text);
  const abl = m.actualBoundingBoxLeft;
  const abr = m.actualBoundingBoxRight;
  const aba = m.actualBoundingBoxAscent;
  const abd = m.actualBoundingBoxDescent;
  if (
    typeof abl === 'number' &&
    typeof abr === 'number' &&
    typeof aba === 'number' &&
    typeof abd === 'number' &&
    (abl !== 0 || abr !== 0)
  ) {
    return {
      left: penX - abl,
      right: penX + abr,
      top: baselineY - aba,
      bottom: baselineY + abd,
    };
  }
  return {
    left: penX - m.width,
    right: penX,
    top: baselineY - fontSize * 0.85,
    bottom: baselineY + fontSize * 0.35,
  };
}

/** Ink of a laid-out word; the last word replicates the split ayah-number paint. */
function wordInk(
  ctx: Canvas2DContext,
  word: WordLayout,
  rowY: number,
  isLastWord: boolean,
  fontSize: number,
): InkExtent {
  if (isLastWord) {
    const spaceIdx = word.text.lastIndexOf(' ');
    if (spaceIdx > 0) {
      const wordPart = word.text.substring(0, spaceIdx);
      const numPart = word.text.substring(spaceIdx + 1);
      const wordWidth = ctx.measureText(wordPart).width;
      const spaceWidth = ctx.measureText(' ').width;
      const a = inkExtentOf(ctx, wordPart, word.x, rowY, fontSize);
      const b = inkExtentOf(ctx, numPart, word.x - wordWidth - spaceWidth, rowY, fontSize);
      return {
        left: Math.min(a.left, b.left),
        right: Math.max(a.right, b.right),
        top: Math.min(a.top, b.top),
        bottom: Math.max(a.bottom, b.bottom),
      };
    }
  }
  return inkExtentOf(ctx, word.text, word.x, rowY, fontSize);
}

function lineWidthOf(idxs: number[], widths: number[], gap: number): number {
  if (idxs.length === 0) return 0;
  return idxs.reduce((sum, i) => sum + widths[i], 0) + (idxs.length - 1) * gap;
}

/**
 * Balancing pass (§A.5): greedy wrapping leaves a two-word last line.
 * Repeatedly move the boundary word from the fuller of each adjacent pair
 * to the emptier while the pair's squared widths strictly decrease (so the
 * max width never grows past `avail` and the pass always terminates).
 */
function balanceBuckets(
  buckets: number[][],
  widths: number[],
  gap: number,
  avail: number,
): number[][] {
  const out = buckets.map((b) => [...b]);
  const maxPasses = widths.length * 2 + 4;
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;
    for (let i = 0; i + 1 < out.length; i++) {
      const a = out[i];
      const b = out[i + 1];
      if (a.length === 0 || b.length === 0) continue;
      const wa = lineWidthOf(a, widths, gap);
      const wb = lineWidthOf(b, widths, gap);
      const before = wa * wa + wb * wb;
      let na: number[] | null = null;
      let nb: number[] | null = null;
      if (wa > wb && a.length > 1) {
        na = a.slice(0, -1);
        nb = [a[a.length - 1], ...b];
      } else if (wb > wa && b.length > 1) {
        na = [...a, b[0]];
        nb = b.slice(1);
      } else {
        continue;
      }
      const nwa = lineWidthOf(na, widths, gap);
      const nwb = lineWidthOf(nb, widths, gap);
      if (nwa <= avail && nwb <= avail && nwa * nwa + nwb * nwb < before) {
        out[i] = na;
        out[i + 1] = nb;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return out.filter((b) => b.length > 0);
}

export function layoutRtlRows(opts: {
  ctx: Canvas2DContext;
  words: WordDef[];
  rowWidth: number;
  rowHeight: number;
  fontSize: number;
  maxRows: number;
  marginX: number;
  startY: number;
  rowGap: number;
  align: HorizontalAlign;
  fontFamily: string;
}): RtlLayoutResult {
  const {
    ctx,
    words,
    rowWidth,
    rowHeight,
    fontSize,
    maxRows,
    marginX,
    startY,
    rowGap,
    align,
    fontFamily,
  } = opts;
  ctx.font = `400 ${fontSize}px ${fontFamily}`;
  const gap = wordGapFor(fontSize);
  const safeLeft = marginX;
  const safeRight = rowWidth - marginX;
  const avail = safeRight - safeLeft;
  const widths = words.map((w) => measureWordWidth(ctx, w.text, fontSize));

  const buckets: number[][] = [];
  let acc = 0;
  let cur: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    const withGap = cur.length > 0 ? w + gap : w;
    if (cur.length > 0 && acc + withGap > avail) {
      buckets.push(cur);
      cur = [];
      acc = 0;
    }
    cur.push(i);
    acc += cur.length > 1 ? w + gap : w;
  }
  if (cur.length > 0) buckets.push(cur);

  const balanced = balanceBuckets(buckets, widths, gap, avail);
  const overflow = balanced.length > maxRows;
  const rowHeightTotal = rowHeight + rowGap;
  const rows: RowLayout[] = [];

  for (let r = 0; r < balanced.length; r++) {
    const idxs = balanced[r];
    const lineWidth = lineWidthOf(idxs, widths, gap);
    let right: number;
    if (align === 'left') {
      right = safeLeft + lineWidth;
    } else if (align === 'center') {
      right = (rowWidth + lineWidth) / 2;
    } else {
      right = safeRight;
    }
    if (right > safeRight) right = safeRight;
    const y = startY + r * rowHeightTotal + rowHeight * 0.58;
    const laid: WordLayout[] = idxs.map((i) => {
      right -= widths[i];
      if (right < safeLeft) right = safeLeft;
      const layout: WordLayout = {
        index: words[i].index,
        text: words[i].text,
        x: right + widths[i],
        y,
        width: widths[i],
      };
      right -= gap;
      return layout;
    });
    rows.push({ words: laid, y, width: lineWidth });
  }

  // Ink-box centring (§A.4): advance-width centring is what makes Arabic
  // look off to the right (side bearings + the asymmetric ayah ornament).
  // Shift the whole block so its *ink* centre lands on the target.
  let ink: InkBox | undefined;
  if (rows.length > 0 && words.length > 0) {
    const canSave = typeof ctx.save === 'function' && typeof ctx.restore === 'function';
    if (canSave) ctx.save();
    ctx.font = `400 ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.direction = 'rtl';
    const lastIndex = words[words.length - 1].index;
    let box: InkBox = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const row of rows) {
      for (const word of row.words) {
        const ext = wordInk(ctx, word, row.y, word.index === lastIndex, fontSize);
        box = {
          left: Math.min(box.left, ext.left),
          right: Math.max(box.right, ext.right),
          top: Math.min(box.top, ext.top),
          bottom: Math.max(box.bottom, ext.bottom),
        };
      }
    }
    if (canSave) ctx.restore();

    const inkWidth = box.right - box.left;
    let dx: number;
    if (align === 'left') dx = safeLeft - box.left;
    else if (align === 'right') dx = safeRight - box.right;
    else dx = rowWidth / 2 - (box.left + box.right) / 2;
    if (inkWidth <= rowWidth) {
      dx = Math.max(dx, -box.left);
      dx = Math.min(dx, rowWidth - box.right);
    }
    if (dx !== 0) {
      for (const row of rows) for (const word of row.words) word.x += dx;
      box = { ...box, left: box.left + dx, right: box.right + dx };
    }
    ink = box;
  }

  return { rows, overflow, neededRows: balanced.length, ink };
}

export interface TextBlockLayout {
  fontSize: number;
  rows: RowLayout[];
  blockWidth: number;
  blockHeight: number;
  fits: boolean;
  ink?: InkBox;
}

export function layoutTextBlock(opts: {
  ctx: Canvas2DContext;
  words: WordDef[];
  rowWidth: number;
  boxH: number;
  marginX: number;
  startY: number;
  rowGap: number;
  initialFontSize: number;
  minFontSize: number;
  align: HorizontalAlign;
  fontFamily: string;
  fixedFont?: boolean;
  /** Real face loaded: enables script-driven line height and ink metrics. */
  fontReady?: boolean;
}): TextBlockLayout {
  const safeLeft = opts.marginX;
  const safeRight = opts.rowWidth - opts.marginX;
  const avail = safeRight - safeLeft;

  const runAt = (fontSize: number): TextBlockLayout => {
    const rowHeight = rowHeightFor(fontSize, {
      ctx: opts.ctx,
      fontFamily: opts.fontFamily,
      fontReady: opts.fontReady,
    });
    const maxRows = Math.max(1, Math.floor((opts.boxH - opts.rowGap) / (rowHeight + opts.rowGap)));
    const layout = layoutRtlRows({ ...opts, fontSize, rowHeight, maxRows });
    let worstLineWidth = 0;
    let withinFrame = true;
    for (const row of layout.rows) {
      if (row.words.length === 0) continue;
      const firstWord = row.words[0];
      const lastWord = row.words[row.words.length - 1];
      const rowLeft = lastWord.x - lastWord.width;
      const rowRight = firstWord.x;
      if (rowLeft < 0 || rowRight > opts.rowWidth) withinFrame = false;
      const effectiveWidth = rowRight - rowLeft;
      if (effectiveWidth > worstLineWidth) worstLineWidth = effectiveWidth;
    }
    const ink = layout.ink;
    const inkFitsFrame = ink ? ink.left >= 0 && ink.right <= opts.rowWidth : withinFrame;
    const fits = !layout.overflow && inkFitsFrame && worstLineWidth <= opts.rowWidth;
    const rowCount = layout.rows.length;
    const blockHeight = rowCount * rowHeight + Math.max(0, rowCount - 1) * opts.rowGap;
    const blockWidth = Math.min(worstLineWidth, avail);
    return { fontSize, rows: layout.rows, blockWidth, blockHeight, fits, ink };
  };

  if (opts.fixedFont) return runAt(opts.initialFontSize);

  // Growth pass: a short verse must not be sized by the worst case. Grow in
  // 1.18 steps while the block still fits inside 85% of the content width
  // and 80% of the content height, so a single-word ayah fills the frame
  // instead of huddling in a corner of it.
  let grown: TextBlockLayout | null = null;
  let candidate = Math.round(opts.initialFontSize * 1.18);
  const growthCap = Math.round(opts.initialFontSize * 3.2);
  while (candidate <= growthCap && candidate > opts.initialFontSize) {
    const res = runAt(candidate);
    if (res.fits && res.blockWidth <= avail * 0.85 && res.blockHeight <= opts.boxH * 0.8) {
      grown = res;
      candidate = Math.round(candidate * 1.18);
    } else {
      break;
    }
  }
  if (grown) return grown;

  // Explicit ladder from the base size down to the minimum legible size.
  let smallest: TextBlockLayout | null = null;
  for (const fontSize of fontSizeLadder(opts.initialFontSize, opts.minFontSize)) {
    const res = runAt(fontSize);
    smallest = res;
    if (res.fits) return res;
  }
  // Nothing fits: render at the smallest size rather than the largest
  // (the previous emergent search returned the biggest tried size here).
  return smallest ?? runAt(opts.minFontSize);
}
