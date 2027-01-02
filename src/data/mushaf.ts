/**
 * Range math for the Mushaf page, kept pure so the rules that decide what a
 * drag or a keypress selects are testable without a browser.
 *
 * Selection is by verse index, never by x position: the page is RTL, and a
 * geometric selection would mirror the wrong way on the way back.
 */

/** Keep an ayah number inside 1..count; a non-number falls back to the first. */
export function clampAyah(value: number, count: number): number {
  if (!Number.isFinite(value)) return 1;
  if (count < 1) return 1;
  const n = Math.trunc(value);
  if (n < 1) return 1;
  if (n > count) return count;
  return n;
}

/** from <= to, always. */
export function normalizeRange(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}

/**
 * The range a drag or shift-click selects: anchor and focus clamped to the
 * chapter and ordered. Dragging past either end clamps and stops; it never
 * wraps to the other end.
 */
export function rangeFromDrag(anchor: number, focus: number, count: number): [number, number] {
  return normalizeRange(clampAyah(anchor, count), clampAyah(focus, count));
}

/** A press that travels less than 4px is a click on one ayah, not a drag. */
export function isSingleClick(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < 4;
}

/** Move the anchor by `delta`, clamped to the chapter. */
export function stepAyah(current: number, delta: number, count: number): number {
  return clampAyah(current + delta, count);
}
