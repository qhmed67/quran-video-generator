/**
 * The in-page command surface an external agent drives (ADR-005 §8).
 *
 * This file is types only, so it costs nothing in the bundle. The studio
 * installs an object of this shape on `window.qvg`; the headless CLI (a later
 * pass) launches the app in Chromium, calls these three functions, and
 * captures the download the export triggers. Nothing here may grow its own
 * render path: `applyRecipe` and `exportVideo` go through the studio's own
 * `build` and `exportClip`, which is what keeps a recipe meaning one thing.
 */

import type { ValidationIssue } from '@qvg/core';

/** The global the studio installs the surface on. */
export const AGENT_SURFACE_GLOBAL = 'qvg';

/** Bumped when a method's contract changes; the CLI refuses an unknown version. */
export const AGENT_SURFACE_VERSION = 1;

export interface AgentSurface {
  version: typeof AGENT_SURFACE_VERSION;
  /**
   * Validate a recipe, apply it to the studio, build the timeline through the
   * studio's own path, and verify the recipe against that timeline.
   *
   * Returns the rejection reasons — never a repaired recipe — so a caller can
   * act on them.
   */
  applyRecipe(json: string): Promise<{
    ok: boolean;
    issues: ValidationIssue[];
    warnings: string[];
    /** Clip length in seconds when the build succeeded. */
    seconds: number | null;
  }>;
  /** The current studio state as a recipe document, or why it cannot be one. */
  exportRecipe(): Promise<{ ok: boolean; json?: string; issues: ValidationIssue[] }>;
  /**
   * Run the studio's export. The file arrives as a browser download (the CLI
   * captures it with Playwright's download event), so no video bytes ever
   * cross the CDP boundary.
   */
  exportVideo(): Promise<{
    ok: boolean;
    container?: 'mp4' | 'webm';
    hasAudio?: boolean;
    error?: string;
  }>;
}
