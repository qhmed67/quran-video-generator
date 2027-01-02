/**
 * Recipe bridge — the studio's state and the resolved data, in both directions
 * (ADR-005).
 *
 * `@qvg/core` owns the recipe *document*: its shape, its forbidden fields and
 * the checks that need nothing but the document itself. This module owns the
 * part that needs the app: the pins are computed from a `CaptionTimeline` that
 * the resolver and `buildTimeline` already produced, and a recipe is verified
 * against a freshly resolved timeline before anything renders.
 *
 * The rule the whole file exists to keep: a pin is *compared*, never consumed.
 * The render inputs come from the timeline (the data), so a forged pin can only
 * make a recipe fail, never change a frame.
 */

import {
  secondsToMs,
  type Annotation,
  type CaptionTimeline,
  type StyleRule,
  type ValidationIssue,
} from '@qvg/core';
// The recipe schema is a subpath, not the barrel: importing it from '@qvg/core'
// would put the schema and its forbidden-field table in the first-paint bundle.
import {
  CANONICAL_TEXT_SOURCE,
  RECIPE_KIND,
  RECIPE_VERSION,
  SUPPORTED_TRANSLATION_IDS,
  UTHMANI_FONT_FAMILY,
  UTHMANI_FONT_FILE,
  canonicalJson,
  parseRecipe,
  type Recipe,
} from '@qvg/core/recipe';
import { GRADIENT_PRESETS } from '../render/background';
import { UTHMANI_FONT_SHA256 } from '../render/fonts';
import { ASPECTS, type Aspect } from '../render/frameSize';
import { canonicalTokenCount, validateTimeline } from './timelineBuilder';

/** A colour the renderer consumes; the recipe stores the same numbers. */
export interface RecipeColor {
  h: number;
  s: number;
  l: number;
}

/**
 * Everything the studio holds that a recipe can express.
 *
 * Deliberately not a `Project`: the project document also carries annotations,
 * a custom background image and free-form naming, and none of those belong in
 * something an agent may write. `recipeFromStudio` refuses rather than drops.
 */
export interface StudioRecipeState {
  reciterId: string;
  surah: number;
  from: number;
  to: number;
  translationEnabled: boolean;
  aspect: Aspect;
  bgId: string;
  /** The studio has a custom background image loaded (not representable). */
  hasCustomImage: boolean;
  wordHighlightEnabled: boolean;
  maxWordsPerScreen: number;
  textColor: RecipeColor;
  glowColor: RecipeColor;
  textOpacity: number;
  scrimEnabled: boolean;
  rules: StyleRule[];
  annotations: Annotation[];
}

/** What a verified recipe resolves to: exactly what the renderer and encoder take. */
export interface RecipeRenderInputs {
  captionsOn: { uthmani: boolean; translation: boolean };
  wordHighlightEnabled: boolean;
  maxWordsPerScreen: number;
  textColor: RecipeColor;
  glowColor: RecipeColor;
  textOpacity: number;
  scrimEnabled: boolean;
  rules: StyleRule[];
  backgroundPreset: string;
  frame: { width: number; height: number };
  fps: number;
  videoBitrate: number;
  videoCodec: 'avc1.640033' | 'vp09.00.10.08' | 'av01.0.05M.08';
  audioCodec: 'mp4a.40.2' | 'opus' | 'none';
  /** `any` = the platform chooses; the produced container is in ExportResult. */
  container: 'mp4' | 'webm' | 'any';
}

export type RecipeOutcome<T> =
  { ok: true; value: T; warnings: string[] } | { ok: false; issues: ValidationIssue[] };

/** SHA-256 of a UTF-8 string, lowercase hex. Available in browsers and Node 22. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The canonical text a pin is computed over: the letters and their token counts. */
function textRows(
  timeline: CaptionTimeline,
): { verseKey: string; uthmani: string; tokens: number }[] {
  return timeline.verses.map((verse) => ({
    verseKey: verse.verseKey,
    uthmani: verse.uthmani,
    tokens: canonicalTokenCount(verse.uthmani),
  }));
}

/**
 * The timing a pin is computed over: the whole resolution, word windows
 * included. The pin's own rows keep only counts and windows, so the document
 * stays readable; the digest is what makes it exact.
 */
function timingRows(timeline: CaptionTimeline): unknown {
  return {
    reciterId: timeline.meta.reciterId,
    sourceChain: timeline.meta.sourceChain,
    granularity: timeline.meta.granularity,
    wordTimingKind: timeline.meta.wordTimingKind ?? 'none',
    clipStartOffsetMs: Math.round(secondsToMs(timeline.meta.clipStartOffsetSeconds)),
    rejectedAyahs: [...(timeline.meta.rejectedAyahs ?? [])]
      .map((rejected) => rejected.verseKey)
      .sort(),
    verses: timeline.verses.map((verse) => ({
      verseKey: verse.verseKey,
      startMs: Math.round(secondsToMs(verse.startSeconds)),
      endMs: Math.round(secondsToMs(verse.endSeconds)),
      words: verse.words
        ? verse.words.map((word) => [
            word.index,
            Math.round(secondsToMs(word.startSeconds)),
            Math.round(secondsToMs(word.endSeconds)),
          ])
        : null,
    })),
  };
}

export async function textPinFor(
  timeline: CaptionTimeline,
): Promise<Recipe['pins']['canonicalText']> {
  const rows = textRows(timeline);
  return {
    source: CANONICAL_TEXT_SOURCE,
    surah: timeline.meta.surah,
    verses: rows.map((row) => ({ verseKey: row.verseKey, tokens: row.tokens })),
    sha256: await sha256Hex(canonicalJson(rows)),
  };
}

export async function timingPinFor(timeline: CaptionTimeline): Promise<Recipe['pins']['timing']> {
  const rows = timingRows(timeline);
  return {
    sourceChain: [...timeline.meta.sourceChain],
    reciterId: timeline.meta.reciterId,
    granularity: timeline.meta.granularity,
    wordTimingKind: timeline.meta.wordTimingKind ?? 'none',
    clipStartOffsetMs: Math.round(secondsToMs(timeline.meta.clipStartOffsetSeconds)),
    verses: timeline.verses.map((verse) => ({
      verseKey: verse.verseKey,
      startMs: Math.round(secondsToMs(verse.startSeconds)),
      endMs: Math.round(secondsToMs(verse.endSeconds)),
      words: verse.words?.length ?? 0,
    })),
    rejectedAyahs: [...(timeline.meta.rejectedAyahs ?? [])]
      .map((rejected) => rejected.verseKey)
      .sort(),
    sha256: await sha256Hex(canonicalJson(rows)),
  };
}

/**
 * The translation's own revision identity.
 *
 * A translation can be revised upstream with no change to the canonical text,
 * so it needs its own pin: per-ayah digests, so the rejection can name the ayah
 * whose wording moved.
 */
export async function translationPinFor(
  timeline: CaptionTimeline,
): Promise<NonNullable<Recipe['pins']['translation']>> {
  const rows = timeline.verses.map((verse) => ({
    verseKey: verse.verseKey,
    text: verse.translation,
  }));
  const verses = await Promise.all(
    rows.map(async (row) => ({
      verseKey: row.verseKey,
      sha256: await sha256Hex(row.text),
    })),
  );
  return {
    translationId: timeline.meta.captions.translation.translationId,
    language: 'en',
    verses,
    sha256: await sha256Hex(canonicalJson(rows)),
  };
}

export function fontPinFor(): Recipe['pins']['fonts'] {
  return { uthmani: { family: UTHMANI_FONT_FAMILY, sha256: UTHMANI_FONT_SHA256 } };
}

/**
 * Build a recipe from the studio's live state and the timeline it is showing.
 *
 * Refuses instead of dropping: a custom background image can contain any text,
 * and an annotation is text drawn into the frame, so neither is representable
 * and neither is silently discarded. The result is parsed with `parseRecipe`
 * before it is returned, so an export can never produce a document that an
 * import rejects.
 */
export async function recipeFromStudio(
  state: StudioRecipeState,
  timeline: CaptionTimeline,
): Promise<RecipeOutcome<{ recipe: Recipe; json: string }>> {
  const issues: ValidationIssue[] = [];
  if (state.annotations.length > 0) {
    issues.push({
      path: 'annotations',
      code: 'RECIPE_NOT_REPRESENTABLE',
      message: `this studio session has ${state.annotations.length} annotation(s), and an annotation draws your own text into the frame, which a recipe may not carry. Delete the notes, or save a .qvg.json project instead of a recipe.`,
    });
  }
  if (state.hasCustomImage) {
    issues.push({
      path: 'background.customImage',
      code: 'RECIPE_NOT_REPRESENTABLE',
      message:
        'this session uses a custom background image, and an image can contain any text, which a recipe may not carry. Clear the image to use a preset, or save a .qvg.json project instead.',
    });
  }
  if (issues.length > 0) return { ok: false, issues };

  const aspect = ASPECTS[state.aspect];
  const draft = {
    kind: RECIPE_KIND,
    recipeVersion: RECIPE_VERSION,
    recitation: {
      reciterId: state.reciterId,
      surah: state.surah,
      fromAyah: state.from,
      toAyah: state.to,
    },
    captions: {
      uthmani: true as const,
      translation: {
        enabled: state.translationEnabled,
        translationId: SUPPORTED_TRANSLATION_IDS[0] as number,
        language: 'en' as const,
      },
    },
    highlight: {
      wordHighlight: state.wordHighlightEnabled,
      maxWordsPerScreen: state.maxWordsPerScreen,
    },
    style: {
      textColor: state.textColor,
      glowColor: state.glowColor,
      textOpacity: state.textOpacity,
      scrim: state.scrimEnabled,
      rules: state.rules,
    },
    background: { preset: state.bgId },
    output: {
      aspect: state.aspect,
      width: aspect.width,
      height: aspect.height,
      fps: 30,
      videoBitrate: 8_000_000,
      videoCodec: 'avc1.640033' as const,
      audioCodec: 'mp4a.40.2' as const,
      container: 'mp4' as const,
    },
    pins: {
      canonicalText: await textPinFor(timeline),
      timing: await timingPinFor(timeline),
      fonts: fontPinFor(),
      ...(state.translationEnabled ? { translation: await translationPinFor(timeline) } : {}),
    },
  };

  const parsed = parseRecipe(draft);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  return {
    ok: true,
    value: { recipe: parsed.recipe, json: JSON.stringify(parsed.recipe, null, 2) },
    warnings: [],
  };
}

/** The studio state a recipe describes. The inverse of `recipeFromStudio`. */
export function studioFromRecipe(recipe: Recipe): StudioRecipeState {
  return {
    reciterId: recipe.recitation.reciterId,
    surah: recipe.recitation.surah,
    from: recipe.recitation.fromAyah,
    to: recipe.recitation.toAyah,
    translationEnabled: recipe.captions.translation.enabled,
    aspect: recipe.output.aspect,
    bgId: recipe.background.preset,
    hasCustomImage: false,
    wordHighlightEnabled: recipe.highlight.wordHighlight,
    maxWordsPerScreen: recipe.highlight.maxWordsPerScreen,
    textColor: { ...recipe.style.textColor },
    glowColor: { ...recipe.style.glowColor },
    textOpacity: recipe.style.textOpacity,
    scrimEnabled: recipe.style.scrim,
    rules: rulesOf(structuredClone(recipe.style.rules)),
    annotations: [],
  };
}

/**
 * The parsed rule shape is the project's own (`styleRuleSchema`), and its
 * `entrance` prop is `{ kind, durationMs }` while `@qvg/core`'s `AnimationSpec`
 * is `{ kind, start, end }`. That mismatch predates this ADR and cannot change
 * a frame: `renderFrame` never reads `entrance` (MEASURED, ADR-005 §4). The
 * cast lives in this one function so the gap is visible instead of spreading
 * through the call sites.
 */
function rulesOf(rules: Recipe['style']['rules']): StyleRule[] {
  return rules as unknown as StyleRule[];
}

/** What the renderer and the encoder take from a verified recipe. */
export function renderInputsFromRecipe(recipe: Recipe): RecipeRenderInputs {
  return {
    captionsOn: { uthmani: true, translation: recipe.captions.translation.enabled },
    wordHighlightEnabled: recipe.highlight.wordHighlight,
    maxWordsPerScreen: recipe.highlight.maxWordsPerScreen,
    textColor: { ...recipe.style.textColor },
    glowColor: { ...recipe.style.glowColor },
    textOpacity: recipe.style.textOpacity,
    scrimEnabled: recipe.style.scrim,
    rules: rulesOf(recipe.style.rules),
    backgroundPreset: recipe.background.preset,
    frame: { width: recipe.output.width, height: recipe.output.height },
    fps: recipe.output.fps,
    videoBitrate: recipe.output.videoBitrate,
    videoCodec: recipe.output.videoCodec,
    audioCodec: recipe.output.audioCodec,
    container: recipe.output.container,
  };
}

function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Check a recipe against the timeline the app just resolved.
 *
 * Every disagreement is a rejection with the reason and the data it saw. The
 * canonical text is never edited to match a pin, and a range whose canonical
 * token count moved is rejected, not repaired (ADR-005 §5).
 */
export async function verifyRecipe(
  recipe: Recipe,
  timeline: CaptionTimeline,
): Promise<RecipeOutcome<RecipeRenderInputs>> {
  const issues: ValidationIssue[] = [];
  const warnings: string[] = [];

  // 1. The recitation the recipe names is the one that was resolved.
  const wanted = recipe.recitation;
  const got = timeline.meta;
  if (
    wanted.reciterId !== got.reciterId ||
    wanted.surah !== got.surah ||
    wanted.fromAyah !== got.versesFrom ||
    wanted.toAyah !== got.versesTo
  ) {
    issues.push({
      path: 'recitation',
      code: 'RECIPE_RECITATION_MISMATCH',
      message: `the recipe names ${wanted.reciterId} ${wanted.surah}:${wanted.fromAyah}-${wanted.toAyah}, but the timeline was resolved for ${got.reciterId} ${got.surah}:${got.versesFrom}-${got.versesTo}`,
    });
  }

  // 2. The canonical text: token counts first (that is the actionable message),
  //    then the digest, which also covers the letters themselves.
  const rows = textRows(timeline);
  const pinned = new Map(recipe.pins.canonicalText.verses.map((row) => [row.verseKey, row.tokens]));
  for (const row of rows) {
    const pinnedTokens = pinned.get(row.verseKey);
    if (pinnedTokens === undefined) {
      issues.push({
        path: `pins.canonicalText.verses.${row.verseKey}`,
        code: 'RECIPE_TEXT_TOKEN_MISMATCH',
        message: `${row.verseKey} is in the resolved range but the recipe's text pin does not list it`,
      });
    } else if (pinnedTokens !== row.tokens) {
      issues.push({
        path: `pins.canonicalText.verses.${row.verseKey}`,
        code: 'RECIPE_TEXT_TOKEN_MISMATCH',
        message: `${row.verseKey}: the recipe pins ${pinnedTokens} words, the canonical text has ${row.tokens}. The canonical text is never edited to match a recipe, so the recipe is rejected. Re-export it against the current data.`,
      });
    }
  }
  const textDigest = await sha256Hex(canonicalJson(rows));
  if (textDigest !== recipe.pins.canonicalText.sha256) {
    issues.push({
      path: 'pins.canonicalText.sha256',
      code: 'RECIPE_TEXT_DIGEST_MISMATCH',
      message: `the canonical text for ${wanted.surah}:${wanted.fromAyah}-${wanted.toAyah} hashes to ${textDigest}, but the recipe pins ${recipe.pins.canonicalText.sha256}. The letters or their marks changed since the recipe was authored; the recipe is rejected rather than rendered over different text.`,
    });
  }

  // 2b. The translation the recipe draws: its wording is pinned the same way,
  //     because a revision upstream changes the frame without touching the
  //     canonical text.
  if (recipe.captions.translation.enabled) {
    const pin = recipe.pins.translation;
    if (!pin) {
      issues.push({
        path: 'pins.translation',
        code: 'RECIPE_TRANSLATION_DIGEST_MISMATCH',
        message:
          'the recipe draws a translation but carries no translation pin, so a revision upstream could change the frame unnoticed',
      });
    } else {
      const translationRowsNow = timeline.verses.map((verse) => ({
        verseKey: verse.verseKey,
        text: verse.translation,
      }));
      const pinnedByKey = new Map(pin.verses.map((row) => [row.verseKey, row.sha256]));
      for (const row of translationRowsNow) {
        const pinnedHash = pinnedByKey.get(row.verseKey);
        const actual = await sha256Hex(row.text);
        if (pinnedHash !== undefined && pinnedHash !== actual) {
          issues.push({
            path: `pins.translation.verses.${row.verseKey}`,
            code: 'RECIPE_TRANSLATION_DIGEST_MISMATCH',
            message: `${row.verseKey}: the served translation for id ${recipe.captions.translation.translationId} hashes to ${actual}, the recipe pins ${pinnedHash}. The translation was revised upstream; the recipe is rejected rather than re-rendered over different wording.`,
          });
        }
      }
      const digest = await sha256Hex(canonicalJson(translationRowsNow));
      if (digest !== pin.sha256) {
        issues.push({
          path: 'pins.translation.sha256',
          code: 'RECIPE_TRANSLATION_DIGEST_MISMATCH',
          message: `the served translation for ${wanted.surah}:${wanted.fromAyah}-${wanted.toAyah} hashes to ${digest}, but the recipe pins ${pin.sha256}`,
        });
      }
    }
  }

  // 3. The timing data: source, then windows and word counts, then the digest.
  const timing = recipe.pins.timing;
  if (!sameStrings(timing.sourceChain, got.sourceChain)) {
    issues.push({
      path: 'pins.timing.sourceChain',
      code: 'RECIPE_TIMING_SOURCE_MISMATCH',
      message: `the recipe pins timing from ${timing.sourceChain.join(' -> ')}, but ${got.reciterId} ${got.surah} now resolves from ${got.sourceChain.join(' -> ')}. A reciter whose timing source changed is not substituted silently; the recipe is rejected.`,
    });
  }
  if (
    timing.granularity !== got.granularity ||
    timing.wordTimingKind !== (got.wordTimingKind ?? 'none')
  ) {
    issues.push({
      path: 'pins.timing.granularity',
      code: 'RECIPE_TIMING_SOURCE_MISMATCH',
      message: `the recipe pins ${timing.granularity}/${timing.wordTimingKind} timing, but this range resolves as ${got.granularity}/${got.wordTimingKind ?? 'none'}`,
    });
  }
  const pinnedWindows = new Map(timing.verses.map((row) => [row.verseKey, row]));
  for (const verse of timeline.verses) {
    const row = pinnedWindows.get(verse.verseKey);
    if (!row) {
      issues.push({
        path: `pins.timing.verses.${verse.verseKey}`,
        code: 'RECIPE_TIMING_WINDOW_MISMATCH',
        message: `${verse.verseKey} is in the resolved range but the recipe's timing pin does not list it`,
      });
      continue;
    }
    const startMs = Math.round(secondsToMs(verse.startSeconds));
    const endMs = Math.round(secondsToMs(verse.endSeconds));
    const words = verse.words?.length ?? 0;
    if (!sameNumbers([row.startMs, row.endMs, row.words], [startMs, endMs, words])) {
      issues.push({
        path: `pins.timing.verses.${verse.verseKey}`,
        code: 'RECIPE_TIMING_WINDOW_MISMATCH',
        message: `${verse.verseKey}: the recipe pins ${row.startMs}-${row.endMs} ms with ${row.words} word(s), the data now gives ${startMs}-${endMs} ms with ${words}. Timestamps are never taken from a recipe.`,
      });
    }
  }
  const clipMs = Math.round(secondsToMs(got.clipStartOffsetSeconds));
  if (timing.clipStartOffsetMs !== clipMs) {
    issues.push({
      path: 'pins.timing.clipStartOffsetMs',
      code: 'RECIPE_TIMING_WINDOW_MISMATCH',
      message: `the recipe pins the clip starting at ${timing.clipStartOffsetMs} ms inside the audio file; the data now starts it at ${clipMs} ms`,
    });
  }
  const rejectedNow = [...(got.rejectedAyahs ?? [])].map((rejected) => rejected.verseKey).sort();
  if (!sameStrings(timing.rejectedAyahs, rejectedNow)) {
    issues.push({
      path: 'pins.timing.rejectedAyahs',
      code: 'RECIPE_REJECTED_AYAH_MISMATCH',
      message: `the recipe expects ayat at ayah level: [${timing.rejectedAyahs.join(', ') || 'none'}], but this range now rejects [${rejectedNow.join(', ') || 'none'}]. A viewer would see a different video, so the recipe is rejected.`,
    });
  }
  const timingDigest = await sha256Hex(canonicalJson(timingRows(timeline)));
  if (timingDigest !== timing.sha256) {
    issues.push({
      path: 'pins.timing.sha256',
      code: 'RECIPE_TIMING_DIGEST_MISMATCH',
      message: `the timing for ${wanted.surah}:${wanted.fromAyah}-${wanted.toAyah} hashes to ${timingDigest}, but the recipe pins ${timing.sha256}; the word windows moved since the recipe was authored`,
    });
  }

  // 4. The font the frame is drawn in.
  if (recipe.pins.fonts.uthmani.sha256 !== UTHMANI_FONT_SHA256) {
    issues.push({
      path: 'pins.fonts.uthmani.sha256',
      code: 'RECIPE_FONT_MISMATCH',
      message: `the recipe pins the Uthmani face as ${recipe.pins.fonts.uthmani.sha256}, but this build ships ${UTHMANI_FONT_SHA256} (${UTHMANI_FONT_FILE}). Glyph metrics differ between cuts, so the recipe is rejected rather than rendered in a different face.`,
    });
  }

  // 5. Things only the app knows: the preset list and the aspect sizes.
  const presetIds = GRADIENT_PRESETS.map((preset) => preset.id);
  if (!presetIds.includes(recipe.background.preset)) {
    issues.push({
      path: 'background.preset',
      code: 'RECIPE_BACKGROUND_UNKNOWN',
      message: `unknown background preset "${recipe.background.preset}"; this build has ${presetIds.join(', ')}`,
    });
  }
  const expectedSize = ASPECTS[recipe.output.aspect];
  if (recipe.output.width !== expectedSize.width || recipe.output.height !== expectedSize.height) {
    issues.push({
      path: 'output',
      code: 'RECIPE_OUTPUT_ASPECT_SIZE',
      message: `${recipe.output.aspect} is ${expectedSize.width}x${expectedSize.height} in this build, but the recipe pins ${recipe.output.width}x${recipe.output.height}`,
    });
  }

  // 6. Word highlight needs word timing. This is a rejection, not a fallback:
  //    an ayah-level render would show the caller something else.
  if (recipe.highlight.wordHighlight && got.granularity !== 'word') {
    issues.push({
      path: 'highlight.wordHighlight',
      code: 'RECIPE_WORD_TIMING_UNAVAILABLE',
      message: `word highlight was requested, but ${got.reciterId} ${got.surah}:${got.versesFrom}-${got.versesTo} resolves as "${got.granularity}" from ${got.sourceChain.join(' -> ')}. Pick a reciter with word timing, or set wordHighlight to false to accept ayah-level captions.`,
    });
  }

  // A structurally defective timeline is worth saying out loud even when the
  // pins agree, because the export would carry the defect.
  for (const issue of validateTimeline(timeline)) {
    warnings.push(`${issue.verseKey}: ${issue.message}`);
  }
  // Ayat the data rejects are a documented outcome, not a surprise: they keep
  // their window, lose their word timing, and the caller is told which ones.
  for (const rejected of got.rejectedAyahs ?? []) {
    warnings.push(`${rejected.verseKey} renders at ayah level: ${rejected.reason}`);
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: renderInputsFromRecipe(recipe), warnings };
}

/** Suggested file name for an exported recipe. */
export function recipeFileName(recipe: Recipe): string {
  const { surah, fromAyah, toAyah } = recipe.recitation;
  return `${surah}-${fromAyah}-${toAyah}.qvg-recipe.json`;
}

/** Read and validate a recipe file's text. JSON errors are a rejection too. */
export function parseRecipeText(text: string): RecipeOutcome<Recipe> {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          path: '(root)',
          code: 'RECIPE_NOT_JSON',
          message: `not valid JSON: ${error instanceof Error ? error.message : 'parse failed'}`,
        },
      ],
    };
  }
  const parsed = parseRecipe(doc);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  return { ok: true, value: parsed.recipe, warnings: [] };
}
