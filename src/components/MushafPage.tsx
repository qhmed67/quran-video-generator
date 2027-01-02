import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toArabicIndicDigits, type CaptionTimeline } from '@qvg/core';
import { clampAyah, isSingleClick, normalizeRange, rangeFromDrag, stepAyah } from '../data/mushaf';
import { juzOf, surahMeta, surahTitle } from '../data/surahs';

/**
 * The surah page: the input for the verse range.
 *
 * It sets the same three pieces of state the numeric fields set (surah, from,
 * to) and nothing else. The page is text only, one span per ayah, so a long
 * surah costs one text node per verse rather than one per word.
 */

export interface ChapterVerse {
  verseKey: string;
  textUthmani: string;
}

interface MushafPageProps {
  surah: number;
  from: number;
  to: number;
  /** The whole chapter, or null while it is not available for this surah. */
  verses: ChapterVerse[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** The timeline on screen; its verses carry the in-range per-ayah state. */
  timeline: CaptionTimeline | null;
  onChangeRange: (from: number, to: number) => void;
}

const SCROLL_EDGE = 24;
/** Six skeleton rows, each its own width so the block reads as text. */
const SKELETON_ROWS = ['100%', '92%', '78%', '96%', '84%', '54%'];

function Rosette() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 .8 14.6 6.1 20.4 4.3 18.6 10.1 23.9 12 18.6 13.9 20.4 19.7 14.6 17.9 12 23.2 9.4 17.9 3.6 19.7 5.4 13.9 .1 12 5.4 10.1 3.6 4.3 9.4 6.1Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

export function MushafPage({
  surah,
  from,
  to,
  verses,
  loading,
  error,
  onRetry,
  timeline,
  onChangeRange,
}: MushafPageProps) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    anchor: number;
    x: number;
    y: number;
    last: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  /** The point shift-click extends from: the last ayah a press landed on. */
  const anchorRef = useRef<number | null>(null);
  const [pending, setPending] = useState<{ anchor: number; focus: number } | null>(null);

  const count = verses?.length ?? 0;

  /** In-range per-ayah state, keyed by ayah number. Out-of-range ayat have none. */
  const timed = useMemo(() => {
    const map = new Map<number, { startSeconds: number; endSeconds: number }>();
    for (const verse of timeline?.verses ?? []) {
      map.set(verse.ayahNumber, { startSeconds: verse.startSeconds, endSeconds: verse.endSeconds });
    }
    return map;
  }, [timeline]);

  const range = pending ? normalizeRange(pending.anchor, pending.focus) : [from, to];
  const active = clampAyah(pending ? pending.focus : from, Math.max(count, 1));

  // Bring the selected range into view when it changes from outside (numeric
  // fields, a recipe, a click on another ayah), not on every render.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || count === 0) return;
    const target = body.querySelector<HTMLElement>(`[data-ayah="${from}"]`);
    if (!target) return;
    const style = getComputedStyle(body);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 2.15;
    const box = body.getBoundingClientRect();
    const first = target.getClientRects()[0] ?? target.getBoundingClientRect();
    // Land one line below the top, then snap to a multiple of the line height:
    // every line is the same height, so a multiple puts the container's edge
    // exactly between two lines. Qur'anic text is never cut through a glyph.
    const desired = body.scrollTop + (first.top - box.top) - line;
    body.scrollTop = Math.max(0, Math.round(desired / line) * line);
  }, [from, surah, count]);

  /**
   * Keep the scroll box an exact number of lines tall, so the bottom edge also
   * falls between two lines. A half-line of Qur'anic text at the bottom reads
   * as a mistake even though the page continues.
   */
  const syncBodyHeight = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;
    const style = getComputedStyle(body);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 2.15;
    body.style.maxHeight = '';
    body.style.paddingBottom = '0px';
    const available = body.clientHeight;
    if (available <= 0 || line <= 0) return;
    const lines = Math.max(1, Math.floor(available / line));
    body.style.maxHeight = `${Math.round(lines * line)}px`;
    // The content itself also has to end on a line boundary, or the last
    // screen (scrolled to the end) shows a half line at the bottom.
    const remainder = body.scrollHeight % line;
    if (remainder > 0.5) body.style.paddingBottom = `${Math.round(line - remainder)}px`;
  }, []);

  useEffect(() => {
    syncBodyHeight();
    window.addEventListener('resize', syncBodyHeight);
    return () => window.removeEventListener('resize', syncBodyHeight);
  }, [syncBodyHeight, count]);

  const focusAyah = useCallback((n: number) => {
    requestAnimationFrame(() => {
      bodyRef.current?.querySelector<HTMLElement>(`[data-ayah="${n}"]`)?.focus();
    });
  }, []);

  /**
   * Which ayah is under the pointer.
   *
   * The page is justified running text, so an inline ayah covers its glyph
   * line boxes and not the leading between them: a press in the gap between
   * two lines hits the body, not the verse. Falling back to the nearest line
   * fragment keeps the whole sheet draggable, and makes a drag past the last
   * ayah land on the last ayah instead of on nothing.
   */
  const ayahAt = (x: number, y: number): number | null => {
    const direct = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-ayah]');
    if (direct?.dataset.ayah) return Number(direct.dataset.ayah);
    const body = bodyRef.current;
    if (!body) return null;
    const view = body.getBoundingClientRect();
    let best: { ayah: number; distance: number } | null = null;
    // Walk backwards: a later verse paints on top of an earlier one, so where
    // two padded line boxes overlap (the selection band adds padding), the
    // verse the reader is looking at is the later one.
    for (const el of Array.from(body.querySelectorAll<HTMLElement>('[data-ayah]')).reverse()) {
      const ayah = Number(el.dataset.ayah);
      if (!Number.isFinite(ayah)) continue;
      for (const rect of el.getClientRects()) {
        // Only what is actually on screen counts: a line fragment scrolled out
        // of the page is not something the pointer can be over.
        const top = Math.max(rect.top, view.top);
        const bottom = Math.min(rect.bottom, view.bottom);
        if (bottom <= top) continue;
        const left = Math.max(rect.left, view.left);
        const right = Math.min(rect.right, view.right);
        if (right <= left) continue;
        const dx = x < left ? left - x : x > right ? x - right : 0;
        const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
        if (dx === 0 && dy === 0) return ayah;
        const distance = Math.hypot(dx, dy);
        if (!best || distance < best.distance) best = { ayah, distance };
      }
    }
    return best ? best.ayah : null;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const n = ayahAt(event.clientX, event.clientY);
    if (n === null || !Number.isFinite(n)) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      anchor: n,
      x: event.clientX,
      y: event.clientY,
      last: n,
      moved: false,
      pointerId: event.pointerId,
    };
    if (!event.shiftKey) anchorRef.current = n;
    setPending({ anchor: event.shiftKey ? (anchorRef.current ?? n) : n, focus: n });
    // Keep the press from starting a text selection; the page is the control.
    event.preventDefault();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && !isSingleClick(event.clientX - drag.x, event.clientY - drag.y)) {
      drag.moved = true;
    }
    const hit = ayahAt(event.clientX, event.clientY);
    if (hit !== null) drag.last = hit;
    setPending({ anchor: drag.anchor, focus: drag.last });

    const body = bodyRef.current;
    if (body) {
      const rect = body.getBoundingClientRect();
      if (event.clientY - rect.top < SCROLL_EDGE) body.scrollTop -= 14;
      else if (rect.bottom - event.clientY < SCROLL_EDGE) body.scrollTop += 14;
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const landing = drag.moved ? drag.last : drag.anchor;
    const anchor = event.shiftKey ? (anchorRef.current ?? drag.anchor) : drag.anchor;
    const [lo, hi] = rangeFromDrag(anchor, landing, Math.max(count, 1));
    setPending(null);
    onChangeRange(lo, hi);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (count === 0) return;
    const focus = pending ? pending.focus : from;
    const anchor = pending ? pending.anchor : from;
    const extend = event.shiftKey;
    const move = (next: number) => {
      setPending(extend ? { anchor, focus: next } : { anchor: next, focus: next });
      focusAyah(next);
    };
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        move(stepAyah(focus, 1, count));
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        move(stepAyah(focus, -1, count));
        break;
      case 'Home':
        move(1);
        break;
      case 'End':
        move(count);
        break;
      case 'Enter':
      case ' ': {
        const [lo, hi] = rangeFromDrag(anchor, focus, count);
        setPending(null);
        onChangeRange(lo, hi);
        break;
      }
      case 'Escape':
        setPending(null);
        return;
      default:
        return;
    }
    event.preventDefault();
  };

  const liveLabel =
    pending && count > 0 ? `${surah}:${range[0]}–${range[1]}` : `${surah}:${from}–${to}`;

  const meta = surahMeta(surah);
  const juz = juzOf(surah, from);
  const metaLine = [
    meta ? (meta.place === 'makkah' ? 'Meccan' : 'Medinan') : null,
    // The shipped table is the reference, not however many verses came back:
    // a truncated chapter must not rewrite the header.
    `${meta?.verses ?? count} ayat`,
    juz ? `Juz ${juz}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const sheetHead = (
    <div className="mushaf__head">
      <span className="mushaf__surah">{meta ? surahTitle(meta) : `Surah ${surah}`}</span>
      <span className="mushaf__meta">{metaLine}</span>
    </div>
  );

  if (count === 0) {
    return (
      <section className="mushaf" aria-label="Surah page">
        <div className="mushaf__sheet">
          {sheetHead}
          {loading && (
            <div className="mushaf__skeletons" aria-hidden="true">
              {SKELETON_ROWS.map((width) => (
                <span key={width} className="mushaf__skeleton" style={{ width }} />
              ))}
            </div>
          )}
          {!loading && error && (
            <div className="mushaf__note" role="alert">
              <p>The page could not be loaded. Check the connection and try again.</p>
              <p>
                <button type="button" className="mushaf__retry" onClick={onRetry}>
                  Retry
                </button>
              </p>
              <details className="mushaf__detail">
                <summary>Details</summary>
                <p>{error}</p>
              </details>
            </div>
          )}
          {!loading && !error && (
            <p className="mushaf__note" role="alert">
              This surah came back empty.{' '}
              <button type="button" className="mushaf__retry" onClick={onRetry}>
                Retry
              </button>
            </p>
          )}
          {loading && <p className="mushaf__note">Loading the page…</p>}
        </div>
      </section>
    );
  }

  return (
    <section className="mushaf" aria-label="Surah page">
      <div className="mushaf__sheet">
        {sheetHead}
        <div
          className="mushaf__body"
          ref={bodyRef}
          role="listbox"
          aria-multiselectable="true"
          aria-label={`Surah ${surah} ayat, choose the range`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
        >
          {verses?.map((verse, index) => {
            const ayah = index + 1;
            const inRange = ayah >= range[0] && ayah <= range[1];
            const timing = inRange ? timed.get(ayah) : undefined;
            return (
              <span
                key={verse.verseKey}
                data-ayah={ayah}
                data-verse-key={verse.verseKey}
                data-timed={timing ? 'true' : undefined}
                data-start={timing ? String(timing.startSeconds) : undefined}
                role="option"
                aria-selected={inRange}
                tabIndex={ayah === active ? 0 : -1}
                className={[
                  'mushaf__ayah',
                  inRange ? 'is-in' : 'is-out',
                  ayah === active ? 'is-focus' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {verse.textUthmani}
                <span className="mushaf__mark" aria-hidden="true">
                  <Rosette />
                  <span className="mushaf__num">{toArabicIndicDigits(ayah)}</span>
                </span>
              </span>
            );
          })}
        </div>
        {error && (
          <div className="mushaf__note" role="alert">
            <p>The page could not refresh. The ayat on screen are still the last ones loaded.</p>
            <p>
              <button type="button" className="mushaf__retry" onClick={onRetry}>
                Retry
              </button>
            </p>
            <details className="mushaf__detail">
              <summary>Details</summary>
              <p>{error}</p>
            </details>
          </div>
        )}
      </div>
      <p className="mushaf__live" aria-live="polite">
        {liveLabel}
      </p>
    </section>
  );
}
