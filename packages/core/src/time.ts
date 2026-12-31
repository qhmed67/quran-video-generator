const S_PER_MS = 0.001;

/* Shared word/verse timing tolerances, used by the app's timeline
 * validator (src/data/timelineBuilder.ts) and the harness
 * (tools/timing/score.ts) so both sides judge the same data identically.
 * Word segments legitimately lead their verse start (measured 65-1245 ms
 * on real QF data) and may trail its end slightly. */
export const LEAD_TOLERANCE_MS = 1500;
export const TAIL_TOLERANCE_MS = 500;

/* Gaps above this between consecutive verse windows are reported as a
 * warning (meta.warnings) instead of being silently absorbed. A gap is a
 * property of the recording, not of the word boundaries, so it never
 * downgrades granularity: reciter 97, surah 36 has gaps of 260/160/10/80/
 * 130 ms, and derived reciters pause far longer (measured 4560-8190 ms).
 * Mirrors TILE_MAX_GAP_MS in tools/timing/normalize.ts. */
export const VERSE_GAP_TOLERANCE_MS = 2000;

export function msToSeconds(ms: number): number {
  return ms * S_PER_MS;
}

export function secondsToMs(s: number): number {
  return s * 1000;
}

export type WindowCompare = -1 | 0 | 1;

export function compareToWindow(
  positionSeconds: number,
  startSeconds: number,
  endSeconds: number,
): WindowCompare {
  if (positionSeconds < startSeconds) return -1;
  if (positionSeconds >= endSeconds) return 1;
  return 0;
}

export function clampSeconds(v: number): number {
  return Math.max(0, v);
}
