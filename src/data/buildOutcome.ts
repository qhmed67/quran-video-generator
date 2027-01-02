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
 * A build that failed. What happens to the timeline already on screen depends
 * on whose selection it is:
 *
 * - same selection: the timeline on screen is this selection's own timing, so
 *   it stays and only the error is added. A transient fetch failure must not
 *   blank a frame that is still telling the truth.
 * - different selection: the timeline belongs to the reciter or range the user
 *   has left. The badge, the duration and the transport all read it, so
 *   keeping it would show the previous reciter's timing — and play that
 *   reciter's audio — under the new selection's label. It goes.
 */
export function buildFailed(
  previous: BuildOutcome,
  message: string,
  options: { sameSelection: boolean },
): BuildOutcome {
  if (options.sameSelection && previous.timeline) {
    return { timeline: previous.timeline, notice: previous.notice, error: message };
  }
  return { timeline: null, notice: null, error: message };
}
