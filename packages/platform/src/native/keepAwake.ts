import type { WakeLockApiLike } from './bridge';

/**
 * Screen wake lock, keeps the display on while an export runs.
 *
 * The W3C Screen Wake Lock API is used instead of a Capacitor plugin:
 * `@capacitor/keep-awake` is not resolvable from the npm registry this repo
 * builds against (measured 2027-01-02: `npm view @capacitor/keep-awake`
 * returns 404), and both WebViews we target implement the standard API
 * (Android WebView 84+, iOS Safari 16.4+). See ADR-003.
 *
 * Every path here is best-effort. A device that refuses the lock, or a
 * WebView without the API, must still export, the screen may just sleep.
 */
export type ReleaseWakeLock = () => Promise<void>;

const noop: ReleaseWakeLock = async () => {};

export class ScreenWakeLock {
  constructor(private readonly api: WakeLockApiLike | null) {}

  get available(): boolean {
    return this.api !== null;
  }

  /**
   * Request the lock. Resolves with a release function that is always safe
   * to call, including twice, and never rejects.
   */
  async acquire(): Promise<ReleaseWakeLock> {
    if (this.api === null) return noop;
    let sentinel: { release(): Promise<void> };
    try {
      sentinel = await this.api.request('screen');
    } catch {
      // Denied (background tab, low battery, unsupported). Export anyway.
      return noop;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      try {
        await sentinel.release();
      } catch {
        // The page may already have released it on visibility change.
      }
    };
  }
}
