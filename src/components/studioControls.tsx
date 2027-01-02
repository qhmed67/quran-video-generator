/**
 * Small shared controls and helpers for the studio (plan phase 4.3).
 *
 * Extracted from App.tsx: the field label wrapper, the switch, the colour
 * wheel, the notice bar, and the pure helpers they share (HSL↔HSV, notice
 * copy, subtitle formatting).
 */

import { useEffect, useMemo, useRef } from 'react';
import type { HslColor } from '../render/renderFrame';
import type {
  RejectedAyah,
  TimingGranularity,
  VerseTimelineEntry,
  WordTimingKind,
} from '@qvg/core';
import type { WordTimingEvidence } from '../data/types';
import { CloseIcon, InfoIcon, WarnIcon } from './icons';

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function formatSeconds(t: number): string {
  const safe = Number.isFinite(t) && t > 0 ? t : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(1).padStart(4, '0')}`;
}

interface HsvColor {
  h: number;
  s: number;
  v: number;
}

function hslToHsv(color: HslColor): HsvColor {
  const l = color.l / 100;
  const s = color.s / 100;
  const v = l + s * Math.min(l, 1 - l);
  const sv = v === 0 ? 0 : 2 * (1 - l / v);
  return { h: color.h, s: sv * 100, v: v * 100 };
}

function hsvToHsl(color: HsvColor): HslColor {
  const s = color.s / 100;
  const v = color.v / 100;
  const l = v * (1 - s / 2);
  const sl = l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l);
  return { h: color.h, s: sl * 100, l: l * 100 };
}

export const GRANULARITY_LABEL: Record<TimingGranularity, string> = {
  word: 'Word timing',
  ayah: 'Ayah timing',
  estimated: 'Estimated timing',
  'no-word-timing': 'No word timing',
};

/**
 * The header badge for a resolved timeline — a readout of the timeline
 * itself (its granularity and rejected ayahs), never of the reciter
 * index, so a timeline that degrades at runtime changes the badge.
 * Measured word timing is the only state that may say plain "Word
 * timing": a derived timeline (scaled from ayah windows, never
 * verified) says "Word timing (derived)", and a timeline without word
 * data says "No word timing". Derived is never rendered as measured.
 * The base label is the chapter's granularity — identical for every
 * range of the same chapter. Rejected ayahs are a separate,
 * range-scoped fact: when the selected range contains any, the badge
 * appends "· N ayahs at ayah level in this range" (no count when
 * zero), so neither fact overwrites the other.
 */
export function timingBadgeLabel(
  granularity: TimingGranularity,
  wordTimingKind?: WordTimingKind,
  rejectedAyahs?: readonly RejectedAyah[],
): string {
  let label: string;
  if (granularity === 'word' && wordTimingKind === 'derived') label = 'Word timing (derived)';
  else if (granularity === 'word' && wordTimingKind === 'none') label = 'No word timing';
  else label = GRANULARITY_LABEL[granularity];
  const rejected = rejectedAyahs?.length ?? 0;
  if (rejected > 0) {
    label += ` · ${rejected} ${rejected === 1 ? 'ayah' : 'ayahs'} at ayah level in this range`;
  }
  return label;
}

/**
 * Panel copy for timeline.meta.rejectedAyahs: the headline says where
 * the ayahs render (ayah level, no word highlight) and each following
 * line is the rejection reason verbatim, in the builder's own words.
 * Null when there is nothing to surface.
 */
export function rejectedAyahsNotice(
  rejectedAyahs: readonly RejectedAyah[] | undefined,
): string[] | null {
  if (!rejectedAyahs || rejectedAyahs.length === 0) return null;
  const n = rejectedAyahs.length;
  return [
    `${n} ${n === 1 ? 'ayah' : 'ayahs'} rejected at ingest — rendered at ayah level (no word highlight):`,
    ...rejectedAyahs.map((r) => r.reason),
  ];
}

/**
 * What the exported file actually contains, stated in the studio and carried
 * on the export result. A file exported while word highlighting is on still
 * contains ayah-level captions when the selected reciter has no word timing
 * for the range, and the user must be told which of the two they got.
 */
export type ExportTimingMode = 'word-highlight' | 'ayah-level';

export function exportTimingStatement(mode: ExportTimingMode): string {
  return mode === 'word-highlight'
    ? 'Exported with word highlighting: the reciting word lights as it is spoken.'
    : 'Exported at ayah level: no word timing for this reciter and range, so no word is highlighted.';
}

/**
 * The download name states the mode, because the container cannot: WebM
 * written by the bundled muxer carries no tags, and the file is what the
 * user opens weeks later. The suffix is part of the name, not a decoration -
 * quran-36-1-5-word.webm and quran-36-1-5-ayah.webm say which captions the
 * file actually has.
 */
export function exportFileName(opts: {
  surah: number;
  from: number;
  to: number;
  container: 'webm' | 'mp4';
  wordHighlighted: boolean;
}): string {
  const mode = opts.wordHighlighted ? 'word' : 'ayah';
  return `quran-${opts.surah}-${opts.from}-${opts.to}-${mode}.${opts.container}`;
}

/**
 * The Word highlight switch is on by default whenever the selected reciter
 * has word timing for the selected range, and off with a visible reason when
 * it does not, so nobody exports a file expecting a highlight that the data
 * cannot produce.
 */
export function wordHighlightHint(available: boolean, ayahLevelInRange = 0): string {
  if (!available) {
    return 'Unavailable: this reciter has no word timing for these ayat, so captions export at ayah level.';
  }
  if (ayahLevelInRange > 0) {
    const n = ayahLevelInRange;
    return `Lights the word being recited; ${n} ${n === 1 ? 'ayah renders' : 'ayahs render'} at ayah level in this range.`;
  }
  return 'Lights the word being recited.';
}

/** Resolver warnings are internal codes; the studio speaks in sentences. */
const WARNING_COPY: Record<string, string> = {
  'qf-v4 returned no timestamps for the selected range':
    'This reciter has no timing data for these ayat.',
  'qf-v4 chapter audio unavailable for this surah':
    'This reciter has no chapter audio for this surah.',
  'no verified timing source; captions are estimated':
    'Caption timing is estimated rather than taken from a verified timing source.',
  'no word timing data available; captions have no word timing':
    'No word timing data is available for this reciter; nothing is estimated.',
};

function buildNotice(warnings: string[], hasAudio: boolean): string | null {
  if (!hasAudio) {
    return 'No audio is available for this range with this reciter, so playback and MP4 export stay disabled. Choose another reciter to continue.';
  }
  const messages = warnings.map((w) => WARNING_COPY[w] ?? w).filter((w) => w.length > 0);
  return messages.length > 0 ? messages.join(' ') : null;
}

/**
 * Why Export is disabled, or null when Export may proceed.
 * A control that can only produce a failure must not be clickable.
 */
export function exportDisabledReason(state: {
  hasTimeline: boolean;
  isExporting: boolean;
  audioUrl: string;
  audioLoadError: string | null;
}): string | null {
  if (!state.hasTimeline) return 'Load a recitation range first.';
  if (state.isExporting) return 'Export is already running.';
  if (!state.audioUrl) return 'No audio is available for this recitation.';
  if (state.audioLoadError) return 'Export disabled: the recitation audio did not load.';
  return null;
}

/**
 * The frame the stage shows at rest. The player sits at 0, inside the first
 * verse's fade-in, so the stage would render an empty canvas. The middle of
 * the selected range is a real frame of the video and usually representative.
 */
function posterTimeOf(verses: VerseTimelineEntry[]): number {
  const first = verses[0];
  const last = verses[verses.length - 1];
  return first && last ? (first.startSeconds + last.endSeconds) / 2 : 0;
}

/* ── Small components ── */

function Field({
  label,
  value,
  className,
  children,
}: {
  label: string;
  value?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={className ? `field ${className}` : 'field'}>
      <span className="field__label">
        <span>{label}</span>
        {value !== undefined && <span className="field__value">{value}</span>}
      </span>
      {children}
    </label>
  );
}

function Switch({
  checked,
  onChange,
  name,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  name: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`switch${disabled ? ' switch--disabled' : ''}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch__track" aria-hidden="true" />
      <span className="switch__text">
        <span className="switch__name">{name}</span>
        {hint && <span className="switch__hint">{hint}</span>}
      </span>
    </label>
  );
}

const WHEEL_SIZE = 132;
const WHEEL_CENTER = WHEEL_SIZE / 2;
const WHEEL_RING_WIDTH = 10;
const WHEEL_RING_OUTER = WHEEL_CENTER - 1;
const WHEEL_RING_INNER = WHEEL_RING_OUTER - WHEEL_RING_WIDTH;
const WHEEL_SQUARE = Math.round(WHEEL_RING_INNER * 1.16);
const WHEEL_DEG = Math.PI / 180;
const clampPercent = (n: number) => Math.min(100, Math.max(0, n));

function ColorControl({
  name,
  color,
  onChange,
}: {
  name: string;
  color: HslColor;
  onChange: (c: HslColor) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hsv = useMemo(() => hslToHsv(color), [color]);
  const hsvRef = useRef(hsv);
  const dragRef = useRef<'hue' | 'sv' | null>(null);
  hsvRef.current = hsv;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(WHEEL_SIZE * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, WHEEL_SIZE, WHEEL_SIZE);

    // Hue ring — one arc per degree keeps every hue exact.
    const rMid = (WHEEL_RING_OUTER + WHEEL_RING_INNER) / 2;
    ctx.lineWidth = WHEEL_RING_WIDTH + 0.6;
    for (let deg = 0; deg < 360; deg += 1) {
      ctx.beginPath();
      ctx.arc(WHEEL_CENTER, WHEEL_CENTER, rMid, (deg - 0.8) * WHEEL_DEG, (deg + 0.8) * WHEEL_DEG);
      ctx.strokeStyle = `hsl(${deg}, 100%, 50%)`;
      ctx.stroke();
    }

    // Saturation / value square inside the ring.
    const x0 = WHEEL_CENTER - WHEEL_SQUARE / 2;
    const y0 = WHEEL_CENTER - WHEEL_SQUARE / 2;
    ctx.fillStyle = `hsl(${hsv.h}, 100%, 50%)`;
    ctx.fillRect(x0, y0, WHEEL_SQUARE, WHEEL_SQUARE);
    const white = ctx.createLinearGradient(x0, 0, x0 + WHEEL_SQUARE, 0);
    white.addColorStop(0, 'rgba(255, 255, 255, 1)');
    white.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = white;
    ctx.fillRect(x0, y0, WHEEL_SQUARE, WHEEL_SQUARE);
    const black = ctx.createLinearGradient(0, y0, 0, y0 + WHEEL_SQUARE);
    black.addColorStop(0, 'rgba(0, 0, 0, 0)');
    black.addColorStop(1, 'rgba(0, 0, 0, 1)');
    ctx.fillStyle = black;
    ctx.fillRect(x0, y0, WHEEL_SQUARE, WHEEL_SQUARE);

    const solid = hsvToHsl(hsv);
    const marker = (x: number, y: number) => {
      ctx.beginPath();
      ctx.arc(x, y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = `hsl(${solid.h}, ${solid.s}%, ${solid.l}%)`;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.arc(x, y, 4.4, 0, Math.PI * 2);
      ctx.stroke();
    };

    const hueAngle = (hsv.h % 360) * WHEEL_DEG;
    marker(WHEEL_CENTER + Math.cos(hueAngle) * rMid, WHEEL_CENTER + Math.sin(hueAngle) * rMid);
    marker(
      x0 + (clampPercent(hsv.s) / 100) * WHEEL_SQUARE,
      y0 + (1 - clampPercent(hsv.v) / 100) * WHEEL_SQUARE,
    );
  }, [hsv]);

  const pointOf = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * WHEEL_SIZE,
      y: ((e.clientY - r.top) / r.height) * WHEEL_SIZE,
    };
  };

  const pick = (x: number, y: number, mode: 'hue' | 'sv') => {
    const cur = hsvRef.current;
    if (mode === 'hue') {
      const deg = (Math.atan2(y - WHEEL_CENTER, x - WHEEL_CENTER) / WHEEL_DEG + 360) % 360;
      onChange(hsvToHsl({ ...cur, h: Math.round(deg) % 360 }));
      return;
    }
    const half = WHEEL_SQUARE / 2;
    const s = clampPercent(((x - (WHEEL_CENTER - half)) / WHEEL_SQUARE) * 100);
    const v = clampPercent((1 - (y - (WHEEL_CENTER - half)) / WHEEL_SQUARE) * 100);
    onChange(hsvToHsl({ h: cur.h, s: Math.round(s), v: Math.round(v) }));
  };

  const modeFor = (p: { x: number; y: number }): 'hue' | 'sv' | null => {
    const d = Math.hypot(p.x - WHEEL_CENTER, p.y - WHEEL_CENTER);
    if (d <= WHEEL_RING_INNER) return 'sv';
    if (d <= WHEEL_RING_OUTER + 8) return 'hue';
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = pointOf(e);
    const mode = modeFor(p);
    if (!mode) return;
    dragRef.current = mode;
    e.currentTarget.setPointerCapture(e.pointerId);
    pick(p.x, p.y, mode);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mode = dragRef.current;
    if (!mode) return;
    const p = pointOf(e);
    pick(p.x, p.y, mode);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const cur = hsvRef.current;
    if (e.key === 'ArrowLeft') onChange(hsvToHsl({ ...cur, h: (cur.h + 360 - step) % 360 }));
    else if (e.key === 'ArrowRight') onChange(hsvToHsl({ ...cur, h: (cur.h + step) % 360 }));
    else if (e.key === 'ArrowUp') onChange(hsvToHsl({ ...cur, v: Math.min(100, cur.v + step) }));
    else if (e.key === 'ArrowDown') onChange(hsvToHsl({ ...cur, v: Math.max(0, cur.v - step) }));
    else return;
    e.preventDefault();
  };

  return (
    <div className="color-control">
      <span className="color-control__name">{name}</span>
      <canvas
        ref={canvasRef}
        className="color-wheel"
        width={WHEEL_SIZE}
        height={WHEEL_SIZE}
        tabIndex={0}
        role="application"
        aria-label={`${name} colour wheel — hue ${Math.round(hsv.h)} degrees, saturation ${Math.round(hsv.s)} percent, brightness ${Math.round(hsv.v)} percent. Arrow keys adjust hue and brightness; hold Shift for larger steps.`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      />
      <span className="color-control__readout">
        {Math.round(hsv.h)}° {Math.round(hsv.s)}% {Math.round(hsv.v)}%
      </span>
    </div>
  );
}

function Notice({
  tone,
  children,
  onClose,
}: {
  tone: 'warn' | 'danger' | 'info';
  children: React.ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {tone === 'info' ? <InfoIcon /> : <WarnIcon />}
      <span className="notice__text">{children}</span>
      {onClose && (
        <button
          type="button"
          className="notice__close"
          onClick={onClose}
          aria-label="Dismiss message"
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

export {
  Field,
  Switch,
  ColorControl,
  Notice,
  downloadBlob,
  formatSeconds,
  buildNotice,
  posterTimeOf,
};

/**
 * The rail note for a reciter proven to have no word timing. It names the
 * surah the absence was proven on and repeats the reason the shipped file
 * records, so the user is told why instead of only that. The proof is
 * surah-scoped: a mark from surah 36 must not claim the reciter has no word
 * timing while surah 1 is on screen with word timing.
 */
export function noWordTimingNote(
  evidence: WordTimingEvidence | undefined,
  surah: number,
): string | null {
  if (!evidence || evidence.status !== 'none' || evidence.surah !== surah) return null;
  const base = `No word timing: this reciter has no word-level timing source (checked surah ${evidence.surah} via ${evidence.source}). No timing is estimated for it.`;
  return evidence.detail ? `${base} Why: ${evidence.detail}` : base;
}
