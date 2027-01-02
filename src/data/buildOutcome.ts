import type { CaptionTimeline } from '@qvg/core';

/**
 * What one build attempt leaves behind: the timeline the studio shows, the
 * notice under the frame, and the error message, if any.
 */
export interface BuildOutcome {
  timeline: CaptionTimeline | null;
  notice: string | null;
  error: string | null;
}

export function buildSucceeded(timeline: CaptionTimeline, notice: string | null): BuildOutcome {
  return { timeline, notice, error: null };
}

/**
 * A build that failed must not leave the previous selection's timeline on
 * screen. The badge, the duration and the transport all read it, so keeping
 * it shows the previous reciter's timing — and plays that reciter's audio —
 * as if it were the selection that just failed.
 */
export function buildFailed(_previous: BuildOutcome, message: string): BuildOutcome {
  return { timeline: null, notice: null, error: message };
}
