/**
 * Recipe document — the agent layer's input format (ADR-005).
 *
 * A recipe is a declarative description of one video: it names a recitation
 * range and a reciter, the word styling, the background and the output
 * format, and it carries *pins* that identify the canonical text, the timing
 * data and the font the recipe was authored against.
 *
 * What a recipe deliberately cannot carry is the part that matters: no text,
 * no audio, no timestamps, no token counts, no ayah or word indices that the
 * renderer would use in place of the data, and no text drawn into the frame.
 * The only numbers in a recipe that look like data are the pins, and pins are
 * compared against the resolved data and rejected on mismatch — never consumed
 * in their place. `FORBIDDEN_FIELDS` below is the list, with the reason for
 * each, and `parseRecipe` rejects a document that carries one.
 *
 * Everything here is pure TypeScript: no DOM, no fetch, no platform globals.
 * Checking a recipe against the resolved data needs the network and the app's
 * own constants, so it lives in `src/data/recipe.ts` and calls the functions
 * named in ADR-005 §5.
 */

import { z } from 'zod';
import { UTHMANI_FONT_FAMILY } from './fonts';
import { styleRuleSchema } from './validate';
import type { StyleRule } from './style';
import type { ValidationIssue } from './validate';

/** Discriminator, so a project file or a timeline is never read as a recipe. */
export const RECIPE_KIND = 'qvg.recipe';

/** Schema version of the recipe document itself. */
export const RECIPE_VERSION = 1;

/** File extension the studio writes and the CLI reads. */
export const RECIPE_EXTENSION = 'qvg-recipe.json';

/** The canonical text source a recipe may pin. */
export const CANONICAL_TEXT_SOURCE = 'qf-v4:quran/uthmani';

/**
 * Translation ids the caption path can actually serve. One entry today:
 * Sahih International (131), the id `src/App.tsx` has always requested.
 */
export const SUPPORTED_TRANSLATION_IDS: readonly number[] = [131];

export { UTHMANI_FONT_FAMILY, UTHMANI_FONT_FILE } from './fonts';

/**
 * Fields a recipe may not carry, and why.
 *
 * These are the four locked things of ADR-005 §4 (the recitation, the letters,
 * the numbers, the frame) plus publishing, which is a separate document. The
 * check is by exact key name at any depth: a document that carries one of these
 * names is rejected with the reason, whether or not the value is well-formed.
 */
export const FORBIDDEN_FIELDS: Readonly<Record<string, string>> = {
  // The letters: the canonical text comes from the committed data.
  text: 'the Quran text comes from the canonical data for the named range; a recipe names a range and never supplies text',
  uthmani: 'the Uthmani text comes from the canonical data; a recipe may not carry it',
  verseText: 'the Quran text comes from the canonical data for the named range',
  translationText: 'translation text comes from the served translation for the named id',
  words: 'word text comes from the canonical data; a recipe may not carry it',
  wordText: 'word text comes from the canonical data; a recipe may not carry it',
  glyphs: 'glyphs come from the canonical data; a recipe may not carry them',

  // The recitation: audio comes from the bundled and served files.
  audio:
    'audio comes from the reciter\u2019s own served file; a recipe may not point at audio of its own',
  audioUrl:
    'audio comes from the reciter\u2019s own served file; a recipe may not point at audio of its own',
  recitationUrl: 'audio comes from the reciter\u2019s own served file',
  url: 'a recipe names a reciter, not a resource location',

  // The numbers: numbering and word timing come from the data.
  timestamps: 'word timing comes from the timing data; a recipe may not state a timestamp',
  timestamp: 'word timing comes from the timing data; a recipe may not state a timestamp',
  segments: 'word timing comes from the timing data; a recipe may not state segments',
  wordSegments: 'word timing comes from the timing data; a recipe may not state segments',
  startSeconds: 'word timing comes from the timing data; a recipe may not state a timestamp',
  endSeconds: 'word timing comes from the timing data; a recipe may not state a timestamp',
  startMs: 'word timing comes from the timing data; a recipe may not state a timestamp',
  endMs: 'word timing comes from the timing data; a recipe may not state a timestamp',
  tokens: 'token counts come from the canonical text; a recipe may not state them',
  tokenCount: 'token counts come from the canonical text; a recipe may not state them',
  ayahNumber: 'ayah numbering comes from the data; a recipe may not state it',
  ayahIndex: 'ayah numbering comes from the data; a recipe may not state it',
  wordIndex: 'word indices come from the data; a recipe may not state them',

  // The frame: nothing that puts text or foreign pixels on screen.
  annotations:
    'annotations draw user text into the frame; a recipe may not carry text that renders',
  notes: 'annotations draw user text into the frame; a recipe may not carry text that renders',
  overlayText: 'text drawn into the frame is not part of a recipe',
  captionText: 'caption text is the canonical text or the served translation, never supplied text',
  watermark: 'a recipe may not draw text or a mark into the frame',
  customImage:
    'a custom background image can contain any text; a recipe names a background preset instead',
  backgroundImage:
    'a custom background image can contain any text; a recipe names a background preset instead',
  image: 'a recipe names a background preset, not pixels',
  fontFamily: 'the face is pinned by the font pin, not chosen per recipe',
  font: 'the face is pinned by the font pin, not chosen per recipe',

  // Publishing: a separate document that references this recipe.
  publish:
    'publishing is a separate PublishPlan document that references the recipe digest (ADR-005 \u00a77); it never travels inside a recipe',
  publishTo: 'publishing is a separate PublishPlan document (ADR-005 \u00a77)',
  platforms: 'publishing is a separate PublishPlan document (ADR-005 \u00a77)',
  schedule: 'a schedule belongs to the PublishPlan document, not to what renders (ADR-005 \u00a77)',
};

const sha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'must be a lowercase hex SHA-256 (64 characters)');

const verseKeySchema = z.string().regex(/^\d{1,3}:\d{1,3}$/, 'must look like "36:1"');

const hslColor = z.strictObject({
  h: z.number().min(0).max(360),
  s: z.number().min(0).max(100),
  l: z.number().min(0).max(100),
});

const recitationSchema = z.strictObject({
  /** The studio's own id space: a bundled slug, or a QF reciter id as a string. */
  reciterId: z.string().min(1).max(120),
  surah: z.number().int().min(1).max(114),
  fromAyah: z.number().int().min(1),
  toAyah: z.number().int().min(1),
});

const captionsSchema = z.strictObject({
  /** Locked true: a Qur'an video without the Qur'anic text is not this product. */
  uthmani: z.literal(true),
  translation: z
    .strictObject({
      enabled: z.boolean(),
      translationId: z
        .number()
        .int()
        .refine((id) => SUPPORTED_TRANSLATION_IDS.includes(id), {
          message: `must be one of the served translation ids (${SUPPORTED_TRANSLATION_IDS.join(', ')})`,
        }),
      language: z.literal('en'),
    })
    .default({
      enabled: false,
      translationId: SUPPORTED_TRANSLATION_IDS[0] as number,
      language: 'en',
    }),
});

const highlightSchema = z.strictObject({
  /**
   * Word-level highlight. `true` means the recipe requires word timing and is
   * rejected when the reciter serves none (ADR-005 §6), rather than silently
   * rendering ayah-level frames the caller did not ask for.
   */
  wordHighlight: z.boolean(),
  /** 0 = no cap, matching the studio's "Auto". */
  maxWordsPerScreen: z.number().int().min(0).max(6).default(0),
});

const styleSchema = z.strictObject({
  textColor: hslColor.default({ h: 0, s: 0, l: 100 }),
  glowColor: hslColor.default({ h: 38, s: 100, l: 70 }),
  textOpacity: z.number().min(0).max(1).default(1),
  scrim: z.boolean().default(false),
  rules: z.array(styleRuleSchema).max(2000).default([]),
});

const backgroundSchema = z.strictObject({
  /** A `GRADIENT_PRESETS` id. The app checks membership; core cannot see the list. */
  preset: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'must be a background preset id'),
});

const outputSchema = z
  .strictObject({
    aspect: z.enum(['9:16', '1:1', '4:5']),
    width: z
      .number()
      .int()
      .min(2)
      .max(4096)
      .refine((n) => n % 2 === 0, 'must be even: 4:2:0 video encodes even dimensions'),
    height: z
      .number()
      .int()
      .min(2)
      .max(4096)
      .refine((n) => n % 2 === 0, 'must be even: 4:2:0 video encodes even dimensions'),
    fps: z.number().int().min(1).max(120).default(30),
    videoBitrate: z.number().int().min(100_000).max(50_000_000).default(8_000_000),
    /** Pinned, not negotiated: the same recipe must not silently change codec. */
    videoCodec: z.enum(['avc1.640033', 'vp09.00.10.08', 'av01.0.05M.08']),
    audioCodec: z.enum(['mp4a.40.2', 'opus', 'none']),
    /**
     * `any` is the explicit escape hatch: the platform picks the container it
     * can actually write (a WebView without AAC produces WebM), and the
     * produced container is reported in the output metadata. It is chosen, not
     * fallen back to; `mp4` and `webm` fail instead of substituting.
     */
    container: z.enum(['mp4', 'webm', 'any']),
  })
  .superRefine((out, ctx) => {
    if (out.container === 'webm' && out.audioCodec !== 'opus') {
      ctx.addIssue({
        code: 'custom',
        path: ['audioCodec'],
        params: { code: 'RECIPE_CONTAINER_CODEC' },
        message: 'a webm container carries opus audio (Opus-in-MP4 is never written)',
      });
    }
    if (out.container === 'mp4' && out.audioCodec === 'opus') {
      ctx.addIssue({
        code: 'custom',
        path: ['audioCodec'],
        params: { code: 'RECIPE_CONTAINER_CODEC' },
        message: 'an mp4 container carries AAC or no audio (Opus-in-MP4 is never written)',
      });
    }
  });

const textPinSchema = z.strictObject({
  source: z.literal(CANONICAL_TEXT_SOURCE),
  surah: z.number().int().min(1).max(114),
  /** One row per ayah in the range: the canonical token count, nothing else. */
  verses: z
    .array(
      z.strictObject({
        verseKey: verseKeySchema,
        tokens: z.number().int().min(1).max(200),
      }),
    )
    .min(1)
    .max(300),
  /** SHA-256 of the canonical text rows the recipe was authored against. */
  sha256: sha256Schema,
});

const timingPinSchema = z.strictObject({
  /** The resolver's own provenance strings, verbatim (e.g. `local:<slug>:word`). */
  sourceChain: z.array(z.string().min(1).max(200)).min(1).max(8),
  reciterId: z.string().min(1).max(120),
  granularity: z.enum(['word', 'ayah', 'estimated', 'no-word-timing']),
  wordTimingKind: z.enum(['measured', 'derived', 'none']),
  /** The range's start inside the audio file, in whole milliseconds. */
  clipStartOffsetMs: z.number().int().min(0),
  /** One row per ayah: its window in ms and how many words it carries. */
  verses: z
    .array(
      z.strictObject({
        verseKey: verseKeySchema,
        startMs: z.number().int().min(0),
        endMs: z.number().int().min(0),
        words: z.number().int().min(0).max(200),
      }),
    )
    .min(1)
    .max(300),
  /** Ayat the data rejects in this range: they render at ayah level, and the pin says so. */
  rejectedAyahs: z.array(verseKeySchema).max(300).default([]),
  sha256: sha256Schema,
});

const fontPinSchema = z.strictObject({
  uthmani: z.strictObject({
    family: z.literal(UTHMANI_FONT_FAMILY),
    sha256: sha256Schema,
  }),
});

const translationPinSchema = z.strictObject({
  translationId: z.number().int(),
  language: z.literal('en'),
  /**
   * One row per ayah. A translation can be revised upstream without any change
   * to the canonical text, so its digest is the revision identity: the ayah
   * whose text moved is named in the rejection.
   */
  verses: z
    .array(
      z.strictObject({
        verseKey: verseKeySchema,
        sha256: sha256Schema,
      }),
    )
    .min(1)
    .max(300),
  sha256: sha256Schema,
});

const pinsSchema = z.strictObject({
  /**
   * Named `canonicalText`, not `text`: the key is a pin *about* the canonical
   * text (counts and a digest), and a key called `text` is exactly what the
   * forbidden-field scan refuses everywhere else.
   */
  canonicalText: textPinSchema,
  timing: timingPinSchema,
  fonts: fontPinSchema,
  /** Present exactly when the recipe draws a translation. */
  translation: translationPinSchema.optional(),
});

/** Every word reference a style rule can carry, for the in-range check. */
function ruleRefs(rule: StyleRule): { surah: number; ayah: number }[] {
  switch (rule.target.kind) {
    case 'ayah':
      return [{ surah: rule.target.surah, ayah: rule.target.ayah }];
    case 'word':
      return [{ surah: rule.target.ref.surah, ayah: rule.target.ref.ayah }];
    case 'wordRange':
      return [
        { surah: rule.target.from.surah, ayah: rule.target.from.ayah },
        { surah: rule.target.to.surah, ayah: rule.target.to.ayah },
      ];
    default:
      return [];
  }
}

export const recipeSchema = z
  .strictObject({
    kind: z.literal(RECIPE_KIND),
    recipeVersion: z.literal(RECIPE_VERSION),
    recitation: recitationSchema,
    captions: captionsSchema,
    highlight: highlightSchema,
    style: styleSchema,
    background: backgroundSchema,
    output: outputSchema,
    pins: pinsSchema,
  })
  .superRefine((recipe, ctx) => {
    const { surah, fromAyah, toAyah } = recipe.recitation;
    if (toAyah < fromAyah) {
      ctx.addIssue({
        code: 'custom',
        path: ['recitation', 'toAyah'],
        params: { code: 'RECIPE_RANGE_EMPTY' },
        message: `the range is empty: toAyah (${toAyah}) is below fromAyah (${fromAyah})`,
      });
    }

    // The text pin must describe exactly the range the recipe names.
    if (recipe.pins.canonicalText.surah !== surah) {
      ctx.addIssue({
        code: 'custom',
        path: ['pins', 'canonicalText', 'surah'],
        params: { code: 'RECIPE_TEXT_PIN_SURAH' },
        message: `the text pin is for surah ${recipe.pins.canonicalText.surah} but the recipe recites surah ${surah}`,
      });
    }
    const expectedKeys: string[] = [];
    for (let ayah = fromAyah; ayah <= toAyah && ayah - fromAyah < 300; ayah += 1) {
      expectedKeys.push(`${surah}:${ayah}`);
    }
    const pinnedKeys = recipe.pins.canonicalText.verses.map((v) => v.verseKey);
    if (pinnedKeys.join(',') !== expectedKeys.join(',')) {
      ctx.addIssue({
        code: 'custom',
        path: ['pins', 'canonicalText', 'verses'],
        params: { code: 'RECIPE_TEXT_PIN_RANGE' },
        message: `the text pin must list ${expectedKeys.length} ayat in range order (${expectedKeys[0]}..${expectedKeys[expectedKeys.length - 1]}); it lists ${pinnedKeys.length} (${pinnedKeys[0] ?? 'none'}..${pinnedKeys[pinnedKeys.length - 1] ?? 'none'})`,
      });
    }

    // The timing pin belongs to the recitation the recipe names.
    if (recipe.pins.timing.reciterId !== recipe.recitation.reciterId) {
      ctx.addIssue({
        code: 'custom',
        path: ['pins', 'timing', 'reciterId'],
        params: { code: 'RECIPE_TIMING_PIN_RECITER' },
        message: `the timing pin is for reciter ${recipe.pins.timing.reciterId} but the recipe names ${recipe.recitation.reciterId}`,
      });
    }
    const timingKeys = recipe.pins.timing.verses.map((v) => v.verseKey);
    if (timingKeys.join(',') !== expectedKeys.join(',')) {
      ctx.addIssue({
        code: 'custom',
        path: ['pins', 'timing', 'verses'],
        params: { code: 'RECIPE_TIMING_PIN_RANGE' },
        message: 'the timing pin must list one window per ayah in range order',
      });
    }
    for (const key of recipe.pins.timing.rejectedAyahs) {
      const row = recipe.pins.timing.verses.find((v) => v.verseKey === key);
      if (!row) {
        ctx.addIssue({
          code: 'custom',
          path: ['pins', 'timing', 'rejectedAyahs'],
          params: { code: 'RECIPE_REJECTED_AYAH_PIN' },
          message: `${key} is listed as rejected but has no window in the timing pin`,
        });
      } else if (row.words !== 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['pins', 'timing', 'rejectedAyahs'],
          params: { code: 'RECIPE_REJECTED_AYAH_PIN' },
          message: `${key} is listed as rejected but the pin gives it ${row.words} words`,
        });
      }
    }

    // A translation that renders must be pinned: a revision upstream would
    // otherwise change the frame while every other pin still matched.
    if (recipe.captions.translation.enabled && !recipe.pins.translation) {
      ctx.addIssue({
        code: 'custom',
        path: ['pins', 'translation'],
        params: { code: 'RECIPE_TRANSLATION_PIN_MISSING' },
        message:
          'the recipe draws a translation, so it must pin it: add pins.translation (per-ayah digests of the served translation), or set captions.translation.enabled to false',
      });
    }
    if (recipe.pins.translation) {
      if (recipe.pins.translation.translationId !== recipe.captions.translation.translationId) {
        ctx.addIssue({
          code: 'custom',
          path: ['pins', 'translation', 'translationId'],
          params: { code: 'RECIPE_TRANSLATION_PIN_ID' },
          message: `the translation pin is for id ${recipe.pins.translation.translationId} but the recipe draws id ${recipe.captions.translation.translationId}`,
        });
      }
      const translationKeys = recipe.pins.translation.verses.map((row) => row.verseKey);
      if (translationKeys.join(',') !== expectedKeys.join(',')) {
        ctx.addIssue({
          code: 'custom',
          path: ['pins', 'translation', 'verses'],
          params: { code: 'RECIPE_TRANSLATION_PIN_RANGE' },
          message: 'the translation pin must list one digest per ayah in range order',
        });
      }
    }

    // A word-level highlight cannot be asked for on ayah-level timing.
    if (recipe.highlight.wordHighlight && recipe.pins.timing.granularity !== 'word') {
      ctx.addIssue({
        code: 'custom',
        path: ['highlight', 'wordHighlight'],
        params: { code: 'RECIPE_WORD_TIMING_UNAVAILABLE' },
        message: `word highlight was requested, but the pinned timing for ${recipe.recitation.reciterId} is "${recipe.pins.timing.granularity}" (${recipe.pins.timing.sourceChain.join(' -> ')}); drop wordHighlight or pick a reciter with word timing`,
      });
    }

    // Style rules are selectors into data that exists; a selector outside the
    // range would silently do nothing, which is a caller error, not a style.
    recipe.style.rules.forEach((rule, index) => {
      for (const ref of ruleRefs(rule as StyleRule)) {
        const inRange = ref.surah === surah && ref.ayah >= fromAyah && ref.ayah <= toAyah;
        if (!inRange) {
          ctx.addIssue({
            code: 'custom',
            path: ['style', 'rules', index, 'target'],
            params: { code: 'RECIPE_RULE_OUT_OF_RANGE' },
            message: `targets ${ref.surah}:${ref.ayah}, which is outside the recitation range ${surah}:${fromAyah}-${toAyah}`,
          });
        }
      }
    });
  });

/** A validated recipe. */
export type Recipe = z.infer<typeof recipeSchema>;

export type RecipeParseResult =
  { ok: true; recipe: Recipe } | { ok: false; issues: ValidationIssue[] };

/**
 * Where a forbidden name is legitimate.
 *
 * `captions.uthmani` is the switch for drawing the canonical text, not a
 * carrier for it. The `pins` subtree is skipped entirely: it is a closed
 * structure whose rows are exactly what the pin is for (`tokens`, `startMs`,
 * `endMs` are the numbers the verifier compares), and the schema below rejects
 * any key there that is not one of them. Everywhere else the scan applies.
 */
const ALLOWED_PATHS = new Set(['captions.uthmani']);

/**
 * Walk the document for keys a recipe may not carry, at any depth.
 *
 * Runs before the schema so the caller gets the reason ("the Quran text comes
 * from the canonical data ...") instead of a bare "unrecognized key".
 */
function collectForbidden(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  seen: Set<string>,
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectForbidden(item, `${path}[${index}]`, out, seen));
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  if (path === 'pins' || path.startsWith('pins.')) return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = path ? `${path}.${key}` : key;
    const reason = ALLOWED_PATHS.has(childPath) ? undefined : FORBIDDEN_FIELDS[key];
    if (reason) {
      const code = 'RECIPE_FORBIDDEN_FIELD';
      const id = `${code}:${childPath}`;
      if (!seen.has(id)) {
        seen.add(id);
        out.push({
          path: childPath,
          code,
          message: `"${key}" is not a recipe field: ${reason}`,
        });
      }
    }
    collectForbidden(child, childPath, out, seen);
  }
}

/**
 * The code a caller branches on, for every issue `parseRecipe` can return.
 *
 * Hand-written checks carry their own code (zod keeps it in `params`); the
 * shape errors the schema itself produces get one from their kind, so a caller
 * never has to guess whether a rejection is a shape error or a recipe rule.
 */
function codeOf(issue: { code: string; params?: unknown }, path: string): string {
  const own = (issue.params as { code?: string } | undefined)?.code;
  if (own) return own;
  if (issue.code === 'unrecognized_keys') return 'RECIPE_UNKNOWN_FIELD';
  if (path === 'output.width' || path === 'output.height') return 'RECIPE_FRAME_SIZE';
  if (path === 'captions.translation.translationId') return 'RECIPE_TRANSLATION_ID';
  return 'RECIPE_SCHEMA';
}

/**
 * Validate an untrusted recipe.
 *
 * Returns every problem, not just the first, each with a `path` and a `code`
 * a caller can branch on. A document that carries a locked field is rejected
 * with the reason; it is never repaired into something valid.
 */
export function parseRecipe(input: unknown): RecipeParseResult {
  const issues: ValidationIssue[] = [];
  collectForbidden(input, '', issues, new Set());
  const forbiddenPaths = new Set(issues.map((issue) => issue.path));

  const result = recipeSchema.safeParse(input);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const path = issue.path.map(String).join('.') || '(root)';
      // The forbidden-key scan already explained these, with a better message.
      if (issue.code === 'unrecognized_keys') {
        const keys = (issue as unknown as { keys?: string[] }).keys ?? [];
        const explained =
          keys.length > 0 && keys.every((key) => forbiddenPaths.has(`${path}.${key}`));
        if (explained) continue;
      }
      issues.push({ path, message: issue.message, code: codeOf(issue, path) });
    }
  }
  if (issues.length > 0 || !result.success) {
    return { ok: false, issues };
  }
  return { ok: true, recipe: result.data };
}

/**
 * Stable JSON: object keys sorted, `undefined` dropped, arrays in order.
 *
 * The pins and the recipe digest are computed over this form, so the same
 * document always hashes the same, whatever order its keys were written in.
 */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`;
}
