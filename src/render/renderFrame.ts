import {
  type Canvas2DContext,
  type CanvasLike,
  type GlowSpec,
  type ShadowSpec,
  type StyleRule,
  type StyleState,
  type WordRef,
  type WordStyle,
  isStandaloneToken,
  resolveWordStyle,
  type CaptionTimeline,
  type VerseTimelineEntry,
  type WordSegmentSeconds,
  compareToWindow,
  type Annotation,
  resolveTextStyle,
} from '@qvg/core';
import type { FontSet } from './fonts';
import {
  buildUthmaniLayout,
  layoutCacheKey,
  scratchBuffer,
  tierRaster,
  verseCacheOf,
  resetScratchAt,
  type ScratchCanvas,
  type TierCacheEntry,
} from './renderCaches';
export {
  clearRenderCaches,
  layoutUthmaniText,
  layoutVerseWordBoxes,
  type TierCacheEntry,
  type UthmaniTextMeasure,
} from './renderCaches';

import type { HorizontalAlign, RowLayout, WordLayout } from './layout';
import { layoutFrame } from './layoutFrame';

export type HighlightMode = 'word' | 'verse';

export interface TextBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapState {
  x: boolean;
  y: boolean;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface FrameRenderOptions {
  tSeconds: number;
  timeline: CaptionTimeline;
  /**
   * Logical frame size, in the pixels the exported video is authored in. The
   * canvas backing store may be smaller (a preview is displayed at a fraction
   * of 1080x1920), in which case the frame is drawn through a scale transform
   * and every coordinate below stays in logical units. Omitted, the canvas
   * size is the logical size (the export path).
   */
  frameWidth?: number;
  frameHeight?: number;
  captionsOn: { uthmani: boolean; translation: boolean };
  fonts: FontSet;
  textAlignX?: HorizontalAlign;
  bounds?: TextBounds;
  /** Draw the platform safe-area guides (studio toggle, §A.2). */
  showSafeAreaGuides?: boolean;
  scrimEnabled?: boolean;
  wordHighlightEnabled?: boolean;
  maxWordsPerScreen?: number;
  textColor?: HslColor;
  glowColor?: HslColor;
  textOpacity?: number;
  drawBackground?: (ctx: Canvas2DContext, tSeconds: number) => void;
  /**
   * Style rules for per-word resolution (plan phase 3). When omitted, the
   * legacy flat style controls (textColor/glowColor/textOpacity/…) are used.
   */
  rules?: StyleRule[];
  /** User annotations anchored to this recitation (plan phase 3.3). */
  annotations?: Annotation[];
}

const DEFAULT_TEXT_COLOR: HslColor = { h: 0, s: 0, l: 100 };
const DEFAULT_GLOW_COLOR: HslColor = { h: 38, s: 100, l: 70 };
const DEFAULT_TEXT_OPACITY = 1;
const AYAH_NUM_COLOR = 'rgba(255, 215, 100, 1)';
const IDLE_OPACITY = 0.35;
const GLOW_BLUR_RATIO = 0.012;
const VERTICAL_SAFETY_PAD = 12;

function hslToCSS(c: HslColor, alpha?: number): string {
  if (alpha !== undefined) return `hsla(${c.h}, ${c.s}%, ${c.l}%, ${alpha})`;
  return `hsl(${c.h}, ${c.s}%, ${c.l}%)`;
}

/**
 * Default caption bounds = the safe-area content box (§A.2). One source of
 * truth (`layoutFrame`) for preview, export and tests alike.
 */
export function defaultBounds(width: number, height: number): TextBounds {
  return layoutFrame(width, height).content;
}

/** Dashed safe-area/content guides, drawn only behind the studio toggle. */
export function drawSafeAreaGuides(ctx: Canvas2DContext, width: number, height: number): void {
  const frame = layoutFrame(width, height);
  const { content } = frame;
  ctx.save();
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.9)';
  ctx.lineWidth = Math.max(1, Math.round(width * 0.002));
  ctx.setLineDash([18, 12]);
  ctx.strokeRect(content.x, content.y, content.width, content.height);
  ctx.strokeStyle = 'rgba(45, 212, 191, 0.4)';
  ctx.beginPath();
  ctx.moveTo(0, content.y);
  ctx.lineTo(width, content.y);
  ctx.moveTo(0, content.y + content.height);
  ctx.lineTo(width, content.y + content.height);
  ctx.stroke();
  ctx.restore();
}

export function defaultBackground(
  ctx: Canvas2DContext,
  _tSeconds: number,
  width = ctx.canvas.width,
  height = ctx.canvas.height,
): void {
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, '#0b2e26');
  grad.addColorStop(0.55, '#14532d');
  grad.addColorStop(1, '#0a0f1e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

function verseOpacity(
  verse: VerseTimelineEntry,
  t: number,
  fadeIn: number,
  fadeOut: number,
): number {
  if (t < verse.startSeconds || t > verse.endSeconds) return 0;
  const inEnd = verse.startSeconds + fadeIn;
  const outStart = verse.endSeconds - fadeOut;
  if (t < inEnd) return Math.max(0, (t - verse.startSeconds) / fadeIn);
  if (t > outStart) return Math.max(0, (verse.endSeconds - t) / fadeOut);
  return 1;
}

interface ActiveWordGlow {
  word: WordSegmentSeconds;
  intensity: number;
  textOpacity: number;
}

function easeInOut(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function activeWordGlow(verse: VerseTimelineEntry, t: number): ActiveWordGlow | null {
  if (!verse.words) return null;
  const ws = verse.words;
  let active = -1;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (w.endSeconds > w.startSeconds && t >= w.startSeconds && t < w.endSeconds) {
      active = i;
      break;
    }
  }
  if (active === -1) return null;
  const mergedStart = ws[active].startSeconds;
  let target = active;
  while (target < ws.length - 1 && isStandaloneToken(ws[target].text)) target += 1;
  const tw = ws[target];
  if (isStandaloneToken(tw.text)) return null;
  if (!(tw.endSeconds > tw.startSeconds)) return null;
  const windowStart = Math.min(mergedStart, tw.startSeconds);
  const windowEnd = tw.endSeconds;
  if (t < windowStart || t >= windowEnd) return null;
  const dur = windowEnd - windowStart;
  if (dur <= 0) return null;

  const progress = (t - windowStart) / dur;
  let intensity: number;
  let textOpacity: number;

  if (progress < 0.2) {
    const p = easeInOut(progress / 0.2);
    intensity = p;
    textOpacity = IDLE_OPACITY + (1 - IDLE_OPACITY) * p;
  } else if (progress < 0.9) {
    intensity = 1;
    textOpacity = 1;
  } else {
    const p = easeInOut((1 - progress) / 0.1);
    intensity = p;
    textOpacity = IDLE_OPACITY + (1 - IDLE_OPACITY) * p;
  }

  if (intensity <= 0) return null;
  return { word: tw, intensity, textOpacity };
}

interface UthmaniBlock {
  top: number;
  bottom: number;
}

function drawScrim(ctx: Canvas2DContext, block: UthmaniBlock, boxW: number, boxH: number): void {
  const pad = Math.round(boxH * 0.012);
  const x = Math.round(boxW * 0.02) - pad;
  const y = block.top - pad;
  const w = boxW - 2 * Math.round(boxW * 0.02) + 2 * pad;
  const h = block.bottom - block.top + 2 * pad;
  const r = Math.round(boxH * 0.012);
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

/* ── Render caches ──
 *
 * The preview renders the same verse over and over: 60 times a second while the
 * recitation plays, and again on every repaint when idle. Both the text layout
 * (a font-size search that measures every word at every candidate size) and the
 * rasterised glyph tiers (expensive: large glyphs drawn with a shadow blur) are
 * pure functions of the verse, the caption box and the styling. Cache them so a
 * frame costs a background fill plus two `drawImage` calls instead of a full
 * text layout and glyph rasterisation.
 *
 * Everything is keyed by identity — the verse object for the verse, a string
 * for the styling — so a rebuilt timeline or an edited caption can never draw a
 * stale frame.
 */

interface WordPaintStyle {
  fontSize: number;
  fontFamily: string;
  textColor: HslColor;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  baseShadowBlur: number;
  lastWordIdx: number;
}

/**
 * Paints one word, including the gold ayah number the last word carries.
 * `bctx` is already positioned so that `x, y` are the word's own coordinates.
 */
function paintWord(
  bctx: Canvas2DContext,
  word: { index: number; text: string; x: number; y: number },
  style: WordPaintStyle,
): void {
  if (word.index !== style.lastWordIdx) {
    bctx.fillText(word.text, word.x, word.y);
    return;
  }
  const spaceIdx = word.text.lastIndexOf(' ');
  if (spaceIdx === -1) {
    bctx.fillText(word.text, word.x, word.y);
    return;
  }
  const wordPart = word.text.substring(0, spaceIdx);
  const numPart = word.text.substring(spaceIdx + 1);
  bctx.fillText(wordPart, word.x, word.y);
  const wordWidth = bctx.measureText(wordPart).width;
  const spaceWidth = bctx.measureText(' ').width;
  const prevFill = bctx.fillStyle;
  const prevShadow = bctx.shadowColor;
  const prevBlur = bctx.shadowBlur;
  bctx.fillStyle = AYAH_NUM_COLOR;
  bctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
  bctx.shadowBlur = style.baseShadowBlur;
  bctx.fillText(numPart, word.x - wordWidth - spaceWidth, word.y);
  bctx.fillStyle = prevFill;
  bctx.shadowColor = prevShadow;
  bctx.shadowBlur = prevBlur;
}

function findWordLayout(rows: RowLayout[], index: number): WordLayout | null {
  for (const row of rows) {
    for (const word of row.words) {
      if (word.index === index) return word;
    }
  }
  return null;
}

/** Paints the words a tier wants: all of them, or only / except one index. */
function paintTier(
  bctx: Canvas2DContext,
  rows: RowLayout[],
  blockTopRel: number,
  style: WordPaintStyle,
  filter: { only?: number; skip?: number },
): boolean {
  bctx.font = `400 ${style.fontSize}px ${style.fontFamily}`;
  bctx.textAlign = 'right';
  bctx.textBaseline = 'alphabetic';
  bctx.direction = 'rtl';
  bctx.fillStyle = hslToCSS(style.textColor);
  bctx.shadowColor = style.shadowColor;
  bctx.shadowBlur = style.shadowBlur;
  bctx.shadowOffsetY = style.shadowOffsetY;
  let painted = false;
  for (const row of rows) {
    for (const word of row.words) {
      if (filter.only !== undefined && word.index !== filter.only) continue;
      if (word.index === filter.skip) continue;
      painted = true;
      paintWord(
        bctx,
        { index: word.index, text: word.text, x: word.x, y: blockTopRel + row.y },
        style,
      );
    }
  }
  return painted;
}

interface ResolvedWordPaint {
  fontSize: number;
  fontFamily: string;
  color: string;
  opacity: number;
  glow: GlowSpec | null;
  shadow: ShadowSpec | null;
}

/**
 * Paints one verse's words straight onto the (already translated + clipped)
 * context, resolving a style per word through the pure core resolver. Used when
 * `renderFrame` was given style `rules`; without rules the cached-tier raster
 * path below owns the painting instead.
 */
function paintResolvedVerse(params: {
  ctx: Canvas2DContext;
  rows: RowLayout[];
  blockTopRel: number;
  fontSize: number;
  fonts: FontSet;
  height: number;
  deviceScale: number;
  textOpacity: number;
  opacity: number;
  rules: StyleRule[];
  surah: number;
  ayahNumber: number;
  ghosting: boolean;
  highlight: ActiveWordGlow | null;
  glowColor: HslColor;
}): void {
  const {
    ctx,
    rows,
    blockTopRel,
    fontSize,
    fonts,
    height,
    deviceScale,
    textOpacity,
    opacity,
    rules,
    surah,
    ayahNumber,
    ghosting,
    highlight,
    glowColor,
  } = params;
  const baseShadowBlur = Math.round(height * 0.008);
  const maxGlowBlur = Math.round(height * GLOW_BLUR_RATIO);
  const fallbackGlow =
    ghosting && highlight
      ? {
          color: hslToCSS(glowColor, 0.95),
          radius: baseShadowBlur + (maxGlowBlur - baseShadowBlur) * highlight.intensity,
        }
      : null;

  let lastWordIdx = -1;
  for (const row of rows) {
    const last = row.words[row.words.length - 1];
    if (last) lastWordIdx = last.index;
  }

  // Layout x coordinates are pen positions for `textAlign: 'right'` (the
  // tier path sets this on its scratch contexts). Without it the resolved
  // path painted rightward from the pen and shifted every word right.
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'rtl';

  for (const row of rows) {
    for (const word of row.words) {
      const isActive = highlight !== null && word.index === highlight.word.index;
      const state: StyleState = isActive ? 'active' : 'upcoming';
      const style = resolveWordStyleFor(
        rules,
        { surah, ayah: ayahNumber, word: word.index },
        state,
      );
      const alpha = !ghosting
        ? textOpacity * opacity
        : isActive
          ? (highlight?.textOpacity ?? IDLE_OPACITY) * textOpacity * opacity
          : IDLE_OPACITY * textOpacity * opacity;
      const wordAlpha = alpha * style.opacity;
      if (wordAlpha <= 0) continue;
      ctx.globalAlpha = wordAlpha;

      const isLast = word.index === lastWordIdx;
      const glow = isActive ? (style.glow ?? fallbackGlow) : style.glow;
      const paint: ResolvedWordPaint = {
        fontSize: Math.max(1, Math.round(fontSize * style.fontScale)),
        fontFamily: fonts.uthmani,
        color: style.color,
        opacity: style.opacity,
        glow,
        shadow: style.shadow,
      };
      ctx.font = `400 ${paint.fontSize}px ${paint.fontFamily}`;
      ctx.fillStyle = paint.color;
      ctx.shadowColor = glow ? glow.color : (paint.shadow?.color ?? 'rgba(0, 0, 0, 0.75)');
      ctx.shadowBlur = (glow ? glow.radius : (paint.shadow?.blur ?? baseShadowBlur)) * deviceScale;
      ctx.shadowOffsetY = Math.round(height * 0.002) * deviceScale;
      const wordY = blockTopRel + row.y;
      if (isLast) {
        const spaceIdx = word.text.lastIndexOf(' ');
        if (spaceIdx === -1) {
          ctx.fillText(word.text, word.x, wordY);
          continue;
        }
        const wordPart = word.text.substring(0, spaceIdx);
        const numPart = word.text.substring(spaceIdx + 1);
        ctx.fillText(wordPart, word.x, wordY);
        const wordWidth = ctx.measureText(wordPart).width;
        const spaceWidth = ctx.measureText(' ').width;
        const prevFill = ctx.fillStyle;
        const prevShadow = ctx.shadowColor;
        const prevBlur = ctx.shadowBlur;
        ctx.fillStyle = AYAH_NUM_COLOR;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = baseShadowBlur * deviceScale;
        ctx.fillText(numPart, word.x - wordWidth - spaceWidth, wordY);
        ctx.fillStyle = prevFill;
        ctx.shadowColor = prevShadow;
        ctx.shadowBlur = prevBlur;
      } else {
        ctx.fillText(word.text, word.x, wordY);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function drawUthmaniVerse(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: {
    t: number;
    fonts: FontSet;
    height: number;
    bounds: TextBounds;
    opacity: number;
    align: HorizontalAlign;
    scrimEnabled: boolean;
    wordHighlightEnabled: boolean;
    textColor: HslColor;
    glowColor: HslColor;
    textOpacity: number;
    showAyahNumber?: boolean;
    /** Canvas backing pixels per logical frame pixel. */
    deviceScale: number;
    /**
     * Style rules (plan phase 3). When present the verse is painted through
     * per-word resolved styles (`resolveWordStyle`); the flat style fields
     * above only act as fallbacks for the resolver defaults. When absent the
     * legacy flat-style raster path is used.
     */
    rules?: StyleRule[];
    /** Surah of the recitating verse; words are addressed as {surah, ayah, word}. */
    surah: number;
  },
): UthmaniBlock {
  const {
    height,
    fonts,
    bounds,
    align,
    scrimEnabled,
    wordHighlightEnabled,
    textColor,
    glowColor,
    textOpacity,
    opacity,
    showAyahNumber,
    deviceScale,
    rules,
    surah,
  } = opts;
  const boxX = bounds.x;
  const boxY = bounds.y;
  const boxW = bounds.width;
  const boxH = bounds.height;
  const layout = buildUthmaniLayout(ctx, verse, { fonts, boxW, boxH, align, showAyahNumber });
  const { rows, fontSize, blockTopRel } = layout;
  const rowCount = rows.length;
  const blockHeight = layout.height;
  const highlight = wordHighlightEnabled ? activeWordGlow(verse, opts.t) : null;
  const baseShadowBlur = Math.round(height * 0.008);
  const maxGlowBlur = Math.round(height * GLOW_BLUR_RATIO);
  const shadowOffsetY = Math.round(height * 0.002);

  ctx.save();
  ctx.translate(boxX, boxY);
  ctx.beginPath();
  ctx.rect(0, -VERTICAL_SAFETY_PAD, boxW, boxH + 2 * VERTICAL_SAFETY_PAD);
  ctx.clip();
  if (scrimEnabled && rowCount > 0) {
    drawScrim(
      ctx,
      {
        top: blockTopRel - VERTICAL_SAFETY_PAD,
        bottom: blockTopRel + blockHeight + VERTICAL_SAFETY_PAD,
      },
      boxW,
      boxH,
    );
  }

  // --- Glyph pass -----------------------------------------------------
  // Words are drawn onto per-opacity-TIER offscreen buffers, always at
  // globalAlpha = 1. "Tier" = idle/ghost words, the single actively
  // highlighted word, or (when word-highlight is off) all words together.
  // Filling at alpha 1 means overlapping glyph contours, harakat marks and
  // ligature joins within the SAME word — and any incidental overlap
  // between words in the same tier — simply stay opaque instead of being
  // composited twice. This is what removes the artifacts on the faded
  // "ghost" words, not just during the verse-level fade.
  //
  // The tiers that only depend on the verse and the styling (all words, and
  // the idle words of a highlighted verse) are cached as rasters, so a frame
  // during playback is a couple of drawImage calls rather than a full glyph
  // rasterisation with shadow blur.
  const pad = Math.ceil(baseShadowBlur + maxGlowBlur) + 4;
  const bufW = Math.ceil(boxW + pad * 2);
  const bufH = Math.ceil(boxH + VERTICAL_SAFETY_PAD * 2 + pad * 2);
  const bufX = -pad;
  const bufY = -pad - VERTICAL_SAFETY_PAD;
  const pixW = Math.max(1, Math.ceil(bufW * deviceScale));
  const pixH = Math.max(1, Math.ceil(bufH * deviceScale));

  const lastWordIdx =
    rows.length > 0 && rows[rows.length - 1].words.length > 0
      ? rows[rows.length - 1].words[rows[rows.length - 1].words.length - 1].index
      : -1;

  if (rules) {
    paintResolvedVerse({
      ctx,
      rows,
      blockTopRel,
      fontSize,
      fonts,
      height,
      deviceScale,
      textOpacity,
      opacity,
      rules,
      surah,
      ayahNumber: verse.ayahNumber,
      ghosting: Boolean(verse.words) && wordHighlightEnabled,
      highlight,
      glowColor,
    });
    ctx.globalAlpha = 1;
    ctx.restore();
    return {
      top: boxY + blockTopRel,
      bottom: boxY + blockTopRel + blockHeight,
    };
  }

  // Shadows are not affected by the canvas transform, so blur radius and
  // offset are expressed in device pixels; that keeps the caption looking the
  // same whether the frame is rasterised at 1080 wide or at preview scale.
  const style: WordPaintStyle = {
    fontSize,
    fontFamily: fonts.uthmani,
    textColor,
    shadowColor: 'rgba(0, 0, 0, 0.75)',
    shadowBlur: baseShadowBlur * deviceScale,
    shadowOffsetY: shadowOffsetY * deviceScale,
    baseShadowBlur: baseShadowBlur * deviceScale,
    lastWordIdx,
  };

  const scaleKey = `${pixW}x${pixH}`;
  const layoutKey = layoutCacheKey({ boxW, boxH, align, showAyahNumber }, fonts);
  const colorKey = `${textColor.h},${textColor.s},${textColor.l}`;
  // The glyph shadow is sized from the frame height and expressed in device
  // pixels, so it belongs in the key alongside the raster's pixel size.
  const shadowKey = `${style.shadowBlur}x${style.shadowOffsetY}`;
  const cachePrefix = `${verseCacheOf(verse).id}|${layoutKey}|${colorKey}|${scaleKey}|${shadowKey}`;
  const useWordTiers = Boolean(verse.words && wordHighlightEnabled);

  let idleUsed = false;
  let plainUsed = false;

  // tierAlpha values: the idle tier fades in step with the text opacity.
  const idleAlpha = IDLE_OPACITY * textOpacity;

  let idleTier: TierCacheEntry | null = null;
  let plainTier: TierCacheEntry | null = null;

  if (useWordTiers) {
    const activeIndex = highlight ? highlight.word.index : -1;
    idleTier = tierRaster(`${cachePrefix}|idle|${activeIndex}`, pixW, pixH);
    if (!idleTier.painted) {
      const bctx = resetScratchAt(idleTier.buffer, deviceScale, bufX, bufY);
      idleTier.painted = paintTier(bctx, rows, blockTopRel, style, { skip: activeIndex });
    }
    idleUsed = idleTier.painted;
  } else {
    plainTier = tierRaster(`${cachePrefix}|plain`, pixW, pixH);
    if (!plainTier.painted) {
      const bctx = resetScratchAt(plainTier.buffer, deviceScale, bufX, bufY);
      plainTier.painted = paintTier(bctx, rows, blockTopRel, style, {});
    }
    plainUsed = plainTier.painted;
  }

  // --- Composite pass ---------------------------------------------------
  // Each tier buffer is now a single flattened raster (one alpha value per
  // pixel — no overlapping partial-alpha draws left inside it). Composite
  // each tier with exactly ONE globalAlpha on ONE drawImage call, folding
  // in the verse-level fade (opts.opacity) at the same time. There is
  // nothing left for either the fade or the highlight opacity to
  // double-blend against.
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  const drawTier = (buffer: ScratchCanvas | null, used: boolean, alpha: number) => {
    if (!buffer || !used) return;
    ctx.globalAlpha = alpha * opts.opacity;
    // Explicit logical size: the raster is stored at backing resolution, and
    // the main context is scaled from logical to backing pixels.
    ctx.drawImage(
      buffer.canvas as CanvasImageSource,
      0,
      0,
      buffer.canvas.width,
      buffer.canvas.height,
      bufX,
      bufY,
      bufW,
      bufH,
    );
  };
  drawTier(idleTier?.buffer ?? null, idleUsed, idleAlpha);

  // The highlighted word sits in its own tier, painted after the idle words so
  // its glow is never covered by a neighbour's shadow. It is the only tier that
  // changes frame to frame, so it is rasterised into a buffer just big enough
  // for that one word instead of the whole caption box.
  if (highlight) {
    const activeLayout = findWordLayout(rows, highlight.word.index);
    if (activeLayout) {
      // Marks can ink past the measured advance, so the word tier gets a little
      // extra horizontal room on top of the glow padding.
      const wordPad = pad + Math.round(fontSize * 0.3);
      const originX = activeLayout.x - activeLayout.width - wordPad;
      const originY = blockTopRel + activeLayout.y - fontSize * 2.2 - pad;
      const activeW = activeLayout.width + wordPad * 2;
      const activeH = fontSize * 3.2 + pad * 2;
      const activePixW = Math.max(1, Math.ceil(activeW * deviceScale));
      const activePixH = Math.max(1, Math.ceil(activeH * deviceScale));
      const buffer = scratchBuffer(activePixW, activePixH, 1);
      const bctx = resetScratchAt(buffer, deviceScale, originX, originY);
      const glowBlur = baseShadowBlur + (maxGlowBlur - baseShadowBlur) * highlight.intensity;
      const painted = paintTier(
        bctx,
        rows,
        blockTopRel,
        {
          ...style,
          shadowColor: hslToCSS(glowColor, 0.95),
          shadowBlur: glowBlur * deviceScale,
          baseShadowBlur: baseShadowBlur * deviceScale,
        },
        { only: highlight.word.index },
      );
      if (painted) {
        ctx.globalAlpha = highlight.textOpacity * textOpacity * opts.opacity;
        ctx.drawImage(
          buffer.canvas as CanvasImageSource,
          0,
          0,
          buffer.canvas.width,
          buffer.canvas.height,
          originX,
          originY,
          activeW,
          activeH,
        );
      }
    }
  }

  drawTier(plainTier?.buffer ?? null, plainUsed, textOpacity);
  ctx.globalAlpha = 1;

  ctx.restore();

  return {
    top: boxY + blockTopRel,
    bottom: boxY + blockTopRel + blockHeight,
  };
}

function drawTranslation(
  ctx: Canvas2DContext,
  verse: VerseTimelineEntry,
  opts: {
    fonts: FontSet;
    width: number;
    height: number;
    opacity: number;
    block: UthmaniBlock;
    /** Canvas backing pixels per logical frame pixel (shadows ignore transforms). */
    deviceScale: number;
  },
): void {
  const { width, height, fonts, block } = opts;
  if (!verse.translation) return;
  const fontSize = Math.round(height * 0.026);
  const gap = Math.round(height * 0.015);
  let y = block.bottom + gap + fontSize;
  if (y > height - Math.round(height * 0.04)) {
    y = block.top - gap;
  }
  ctx.save();
  ctx.globalAlpha = opts.opacity * 0.95;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
  ctx.shadowBlur = Math.round(height * 0.005) * opts.deviceScale;
  ctx.font = `400 ${fontSize}px ${fonts.translation}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'ltr';
  ctx.fillText(verse.translation, width / 2, Math.min(y, height - Math.round(height * 0.02)));
  ctx.restore();
}

/**
 * Draws user annotations anchored to the active ayah (plan phase 3.3).
 *
 * Annotations are separate text from the Qur'anic line — never the mushaf
 * face, never ornamented. `above` and `below` stack outside the caption
 * block; `inline-after` is not drawn here because inline flow would require
 * relaying out the mushaf line itself.
 */
function drawAnnotations(
  ctx: Canvas2DContext,
  opts: {
    annotations: Annotation[];
    verse: VerseTimelineEntry;
    surah: number;
    width: number;
    height: number;
    opacity: number;
    block: { top: number; bottom: number };
    deviceScale: number;
  },
): void {
  const { annotations, verse, surah, width, height, opacity, block, deviceScale } = opts;
  if (annotations.length === 0) return;

  // Word-anchored notes appear with the verse their word lives on: the
  // renderer draws per-ayah, so a word note rides on its verse.
  const matches = annotations.filter((a) => {
    if (a.anchor.kind === 'ayah') {
      return a.anchor.surah === surah && a.anchor.ayah === verse.ayahNumber;
    }
    return (
      a.anchor.kind === 'word' &&
      a.anchor.ref.surah === surah &&
      a.anchor.ref.ayah === verse.ayahNumber
    );
  });
  if (matches.length === 0) return;

  const margin = Math.round(height * 0.04);
  const gap = Math.round(height * 0.015);
  // Annotations never push into the letterbox edge: everything below starts
  // from the safe margin and, when crowded, shifts above the block instead.
  const bottomLimit = height - margin;

  let belowY = block.bottom + gap;
  let aboveY = block.top - gap;
  for (const annotation of matches) {
    const style = resolveTextStyle(annotation.style);
    // `style.fontSize` is specified against the 1080-wide reference frame;
    // scale it to the frame actually being rendered (1080x1920, 1080x1080, a
    // preview raster, or the 540px export test canvas).
    const fontSize = Math.max(8, Math.round((style.fontSize / 1080) * width));
    const wrapped = wrapAnnotationText(ctx, annotation.text, width - margin * 2, style, fontSize);
    const lineHeight = Math.round(fontSize * 1.5);
    const textHeight = wrapped.length * lineHeight;

    const isRtl = annotation.lang === 'ar' || /[\u0600-\u06FF]/.test(annotation.text);
    ctx.save();
    ctx.globalAlpha = opacity * style.opacity;
    ctx.fillStyle = style.color;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = Math.round(height * 0.005) * deviceScale;
    ctx.font = `400 ${fontSize}px ${style.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.direction = isRtl ? 'rtl' : 'ltr';

    if (annotation.placement === 'above') {
      const top = aboveY - textHeight;
      if (top < margin) {
        // No room above: skip rather than cover the mushaf line.
        ctx.restore();
        continue;
      }
      for (const line of wrapped) {
        ctx.fillText(line, width / 2, aboveY);
        aboveY -= lineHeight;
      }
    } else if (annotation.placement === 'inline-after') {
      // The renderer does not flow inline notes into the mushaf line yet;
      // fall back to below rather than dropping the note silently.
      if (belowY + textHeight > bottomLimit) {
        ctx.restore();
        continue;
      }
      for (const line of wrapped) {
        belowY += lineHeight;
        ctx.fillText(line, width / 2, belowY);
      }
    } else {
      if (belowY + textHeight > bottomLimit) {
        ctx.restore();
        continue;
      }
      for (const line of wrapped) {
        belowY += lineHeight;
        ctx.fillText(line, width / 2, belowY);
      }
    }
    ctx.restore();
  }
}

/**
 * Greedy word wrap measured against the annotation's own face.
 *
 * Arabic has no spaces in the mushaf but annotations are user prose, so a
 * whitespace split works for both scripts.
 */
function wrapAnnotationText(
  ctx: Canvas2DContext,
  text: string,
  maxWidth: number,
  _style: { align: 'left' | 'center' | 'right' },
  fontSize: number,
): string[] {
  void _style;
  void fontSize;
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export function drawTransformOverlay(
  ctx: Canvas2DContext,
  bounds: TextBounds,
  snap: SnapState,
  frame?: { width: number; height: number },
): void {
  const W = frame?.width ?? ctx.canvas.width;
  const H = frame?.height ?? ctx.canvas.height;
  ctx.save();

  if (snap.x) {
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(W / 2, 0);
    ctx.lineTo(W / 2, H);
    ctx.stroke();
  }
  if (snap.y) {
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(59, 130, 246, 0.9)';
  ctx.lineWidth = 2;
  ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);

  const hr = Math.max(13, Math.round(W * 0.012));
  const corners: [number, number][] = [
    [bounds.x, bounds.y],
    [bounds.x + bounds.width, bounds.y],
    [bounds.x, bounds.y + bounds.height],
    [bounds.x + bounds.width, bounds.y + bounds.height],
  ];
  ctx.lineWidth = 2;
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, hr, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(59, 130, 246, 1)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2.5, Math.round(hr * 0.32)), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(59, 130, 246, 1)';
    ctx.fill();
  }

  const edgeHandles: [number, number][] = [
    [bounds.x + bounds.width / 2, bounds.y],
    [bounds.x + bounds.width / 2, bounds.y + bounds.height],
    [bounds.x, bounds.y + bounds.height / 2],
    [bounds.x + bounds.width, bounds.y + bounds.height / 2],
  ];
  const eh = Math.max(4, Math.round(hr * 0.4));
  ctx.lineWidth = 2;
  for (const [ex, ey] of edgeHandles) {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(59, 130, 246, 1)';
    ctx.fillRect(ex - eh, ey - eh, eh * 2, eh * 2);
    ctx.strokeRect(ex - eh, ey - eh, eh * 2, eh * 2);
  }
  ctx.restore();
}

interface VerseChunk {
  verse: VerseTimelineEntry;
  isLastChunk: boolean;
  /** Index of the first word of the chunk in the parent verse. */
  firstWord: number;
}

/* Chunking rebuilds verse objects, and a fresh object every frame would defeat
 * every cache downstream (layout, rasters). Cache the slices per verse. */
const verseChunks = new WeakMap<VerseTimelineEntry, { maxWords: number; chunks: VerseChunk[] }>();

function chunkVerse(verse: VerseTimelineEntry, maxWords: number, tSeconds: number): VerseChunk {
  if (!verse.words || maxWords <= 0) return { verse, isLastChunk: true, firstWord: 0 };
  const words = verse.words;
  const totalWords = words.length;
  if (totalWords <= maxWords) return { verse, isLastChunk: true, firstWord: 0 };

  let cached = verseChunks.get(verse);
  if (!cached || cached.maxWords !== maxWords) {
    const chunks: VerseChunk[] = [];
    for (let s = 0; s < totalWords; s += maxWords) {
      const end = Math.min(s + maxWords, totalWords);
      chunks.push({
        verse: sliceChunk(verse, words, { start: s, end }),
        isLastChunk: end >= totalWords,
        firstWord: s,
      });
    }
    cached = { maxWords, chunks };
    verseChunks.set(verse, cached);
  }

  // Show the chunk whose words are being recited; during the gap between two
  // words keep the chunk that just played, and before the first word show the
  // first chunk. Falling back to the last chunk would make the caption leap to
  // the end of the ayah on every pause between words.
  //
  // A verse can also span a stretch with no word timings at all (a lead-in
  // before its first word, or a recitation pause after its last one). Then the
  // verse window goes on after the final word, and holding the last chunk is
  // what the recitation just passed — not leaping back to the first words.
  const chunks = cached.chunks;
  if (tSeconds >= words[words.length - 1].startSeconds) return chunks[chunks.length - 1];
  let chosen = chunks[0];
  for (const chunk of chunks) {
    if (words[chunk.firstWord].startSeconds > tSeconds) break;
    chosen = chunk;
  }
  return chosen;
}

function sliceChunk(
  verse: VerseTimelineEntry,
  words: WordSegmentSeconds[],
  chunk: { start: number; end: number },
): VerseTimelineEntry {
  const chunkWords = words.slice(chunk.start, chunk.end);
  return {
    ...verse,
    words: chunkWords.map((w, i) => ({ ...w, index: i })),
    startSeconds: chunkWords[0].startSeconds,
    endSeconds: chunkWords[chunkWords.length - 1].endSeconds,
  };
}

function resolveWordStyleFor(
  rules: StyleRule[],
  ref: WordRef,
  playbackState: StyleState,
): WordStyle {
  return resolveWordStyle(rules, ref, playbackState);
}

export function renderFrame(canvas: CanvasLike, opts: FrameRenderOptions): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { timeline, tSeconds, captionsOn } = opts;
  const width = opts.frameWidth ?? canvas.width;
  const height = opts.frameHeight ?? canvas.height;
  const deviceScale = width > 0 ? canvas.width / width : 1;
  const align = opts.textAlignX ?? 'center';
  const bounds = opts.bounds ?? defaultBounds(width, height);
  const textColor = opts.textColor ?? DEFAULT_TEXT_COLOR;
  const glowColor = opts.glowColor ?? DEFAULT_GLOW_COLOR;
  const textOpacity = opts.textOpacity ?? DEFAULT_TEXT_OPACITY;

  // Everything below is authored in logical frame units. When the backing store
  // is smaller (the on-screen preview) the whole frame is rasterised through
  // this transform, so layout, bounds and pointer maths stay untouched.
  ctx.save();
  ctx.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
  ctx.globalAlpha = 1;

  if (opts.drawBackground) {
    opts.drawBackground(ctx, tSeconds);
  } else {
    defaultBackground(ctx, tSeconds, width, height);
  }

  if (opts.showSafeAreaGuides) {
    drawSafeAreaGuides(ctx, width, height);
  }

  // Annotations are a third content layer: a frame with captions off but
  // annotations on is still more than a bare background.
  if (!captionsOn.uthmani && !captionsOn.translation && (opts.annotations?.length ?? 0) === 0) {
    ctx.restore();
    return;
  }

  let active: VerseTimelineEntry | null = null;
  for (const v of timeline.verses) {
    if (compareToWindow(tSeconds, v.startSeconds, v.endSeconds) === 0) {
      active = v;
      break;
    }
  }
  if (!active) {
    ctx.restore();
    return;
  }

  // Fade against the whole ayah, never against the word chunk: between two
  // chunks there is no active chunk, and a chunk-scoped fade made the caption
  // blink out mid-ayah.
  const verseWindow = active;
  const maxWords = opts.maxWordsPerScreen ?? 0;
  let showAyahNumber = true;
  if (maxWords > 0) {
    const result = chunkVerse(active, maxWords, tSeconds);
    active = result.verse;
    showAyahNumber = result.isLastChunk;
  }

  const opacity = verseOpacity(
    verseWindow,
    tSeconds,
    timeline.fade.inSeconds,
    timeline.fade.outSeconds,
  );
  if (opacity <= 0) {
    ctx.restore();
    return;
  }

  let block: UthmaniBlock | null = null;
  if (captionsOn.uthmani) {
    block = drawUthmaniVerse(ctx, active, {
      t: tSeconds,
      fonts: opts.fonts,
      height,
      bounds,
      opacity,
      align,
      scrimEnabled: opts.scrimEnabled ?? false,
      wordHighlightEnabled: opts.wordHighlightEnabled ?? false,
      textColor,
      glowColor,
      textOpacity,
      showAyahNumber,
      deviceScale,
      rules: opts.rules,
      surah: opts.timeline.meta.surah,
    });
  }
  if (captionsOn.translation) {
    drawTranslation(ctx, active, {
      fonts: opts.fonts,
      width,
      height,
      opacity,
      block: block ?? { top: height - height * 0.25, bottom: height - height * 0.12 },
      deviceScale,
    });
  }
  drawAnnotations(ctx, {
    annotations: opts.annotations ?? [],
    verse: active,
    surah: opts.timeline.meta.surah,
    width,
    height,
    opacity,
    block: block ?? { top: height - height * 0.25, bottom: height - height * 0.12 },
    deviceScale,
  });

  ctx.restore();
}
