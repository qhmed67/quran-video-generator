/**
 * Public API of @qvg/core.
 *
 * Named exports only; the package is pure TypeScript (no DOM, no fetch, no
 * platform globals) and may be imported from every other package.
 */

export type { Canvas2DContext, CanvasLike } from './canvas';
export type { FontSet } from './fonts';
export {
  clampSeconds,
  compareToWindow,
  LEAD_TOLERANCE_MS,
  msToSeconds,
  secondsToMs,
  TAIL_TOLERANCE_MS,
  VERSE_GAP_TOLERANCE_MS,
  type WindowCompare,
} from './time';
export type {
  CaptionTimeline,
  RejectedAyah,
  TimingGranularity,
  VerseTimelineEntry,
  WordSegmentSeconds,
  WordTimingKind,
} from './timeline';
export {
  AYAH_END_MARKER,
  countArabicLetters,
  displayWordText,
  isStandaloneToken,
  ornateAyahMarker,
  stripAyahOrnaments,
  stripQuranicMarks,
  toArabicIndicDigits,
} from './text';
export { DEFAULT_WORD_STYLE, resolveWordStyle, wordKey } from './style';
export type {
  AnimationSpec,
  GlowSpec,
  HighlightSpec,
  ShadowSpec,
  StyleRule,
  StyleState,
  StyleTarget,
  UnderlineSpec,
  WordRef,
  WordStyle,
  WordStyleOverrides,
} from './style';
export { DEFAULT_TEXT_STYLE, resolveTextStyle } from './annotation';
export type {
  Annotation,
  AnnotationAnchor,
  AnnotationPlacement,
  TextStyle,
  TextStyleOverrides,
} from './annotation';
export { createProject, updateProject, DEFAULT_PROJECT, CURRENT_PROJECT_VERSION } from './project';
export type { BackgroundSpec, Project } from './project';
export { CURRENT_SCHEMA_VERSION, migrateProject } from './migrations';
export type { MigrationResult } from './migrations';
export { parseProject, projectSchema, styleRuleSchema } from './validate';
export type { ParseResult, ValidationIssue } from './validate';
export {
  CANONICAL_TEXT_SOURCE,
  FORBIDDEN_FIELDS,
  RECIPE_EXTENSION,
  RECIPE_KIND,
  RECIPE_VERSION,
  SUPPORTED_TRANSLATION_IDS,
  UTHMANI_FONT_FAMILY,
  UTHMANI_FONT_FILE,
  canonicalJson,
  parseRecipe,
  recipeSchema,
} from './recipe';
export type { Recipe, RecipeParseResult } from './recipe';
export {
  DEFAULT_HISTORY_LIMIT,
  COALESCE_WINDOW_MS,
  canRedo,
  canUndo,
  commit,
  createHistory,
  redo,
  redoLabel,
  resetHistory,
  undo,
  undoLabel,
} from './history';
export type { CommitMeta, History, HistoryEntry } from './history';
