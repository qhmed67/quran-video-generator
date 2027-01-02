/**
 * The Qur'anic face the renderer draws, named in one place.
 *
 * It lives outside `recipe.ts` on purpose: the studio needs the family name at
 * first paint, and pulling it out of the recipe module would drag the whole
 * recipe schema (and its forbidden-field table) into the entry bundle. The
 * recipe module imports these; the app imports these; neither pulls the other.
 */

/**
 * Resolved font stacks for one rendered frame.
 *
 * The strings are canvas `font-family` lists, not CSS rules; the renderer
 * only ever passes them to `ctx.font`. `uthmaniLoaded` tells the caller that
 * the primary Uthmani face is actually available — when it is `false` the
 * stacks fall back to system fonts and metrics will differ.
 */
export interface FontSet {
  uthmani: string;
  translation: string;
  uthmaniLoaded: boolean;
}

/** The family the canvas draws Uthmani text in. Part of a recipe's font pin. */
export const UTHMANI_FONT_FAMILY = 'KFGQPC HAFS Uthmanic Script';

/** The shipped font file whose bytes the font pin's digest covers. */
export const UTHMANI_FONT_FILE = 'KFGQPC-Uthmanic-HAFS.otf';
