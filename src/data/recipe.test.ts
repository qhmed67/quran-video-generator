import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CaptionTimeline, VerseTimelineEntry } from '@qvg/core';
import { canonicalJson, parseRecipe } from '@qvg/core/recipe';
import {
  fontPinFor,
  parseRecipeText,
  recipeFileName,
  recipeFromStudio,
  renderInputsFromRecipe,
  sha256Hex,
  studioFromRecipe,
  verifyRecipe,
  type StudioRecipeState,
} from './recipe';

/**
 * A timeline shaped exactly like the one `buildTimeline` produces for
 * 36:1-3 with the bundled Luhaidan word timing: seconds, word segments, the
 * clip starting 2.41 s inside the surah file.
 */
function timeline(overrides: Partial<CaptionTimeline['meta']> = {}): CaptionTimeline {
  const verses: VerseTimelineEntry[] = [
    {
      verseKey: '36:1',
      ayahNumber: 1,
      startSeconds: 0,
      endSeconds: 1.15,
      uthmani: 'يسٓ',
      translation: 'Yā, Sīn.',
      words: [{ index: 0, text: 'يسٓ', startSeconds: 0, endSeconds: 1.15 }],
    },
    {
      verseKey: '36:2',
      ayahNumber: 2,
      startSeconds: 1.15,
      endSeconds: 2.6,
      uthmani: 'وَٱلْقُرْءَانِ ٱلْحَكِيمِ',
      translation: 'By the wise Qur’ān,',
      words: [
        { index: 0, text: 'وَٱلْقُرْءَانِ', startSeconds: 1.15, endSeconds: 2.05 },
        { index: 1, text: 'ٱلْحَكِيمِ', startSeconds: 2.05, endSeconds: 2.6 },
      ],
    },
    {
      verseKey: '36:3',
      ayahNumber: 3,
      startSeconds: 2.6,
      endSeconds: 4.1,
      uthmani: 'إِنَّكَ لَمِنَ ٱلْمُرْسَلِينَ',
      translation: 'Indeed you are among the messengers,',
      words: [
        { index: 0, text: 'إِنَّكَ', startSeconds: 2.6, endSeconds: 3.1 },
        { index: 1, text: 'لَمِنَ', startSeconds: 3.1, endSeconds: 3.5 },
        { index: 2, text: 'ٱلْمُرْسَلِينَ', startSeconds: 3.5, endSeconds: 4.1 },
      ],
    },
  ];
  return {
    version: 1,
    units: { time: 'seconds' },
    meta: {
      granularity: 'word',
      wordTimingKind: 'measured',
      sourceChain: ['local:muhammad-al-luhaidan:word'],
      reciterId: 'muhammad-al-luhaidan',
      surah: 36,
      versesFrom: 1,
      versesTo: 3,
      audioUrl: 'https://cdn.example.test/036.mp3',
      clipStartOffsetSeconds: 2.41,
      captions: {
        uthmani: true,
        translation: { enabled: true, translationId: 131, language: 'en' },
      },
      ...overrides,
    },
    verses,
    fade: { inSeconds: 0.25, outSeconds: 0.25 },
  };
}

function studioState(overrides: Partial<StudioRecipeState> = {}): StudioRecipeState {
  return {
    reciterId: 'muhammad-al-luhaidan',
    surah: 36,
    from: 1,
    to: 3,
    translationEnabled: true,
    aspect: '9:16',
    bgId: 'forest',
    hasCustomImage: false,
    wordHighlightEnabled: true,
    maxWordsPerScreen: 3,
    textColor: { h: 0, s: 0, l: 100 },
    glowColor: { h: 38, s: 100, l: 70 },
    textOpacity: 1,
    scrimEnabled: false,
    rules: [
      {
        id: 'rule-1',
        target: { kind: 'word', ref: { surah: 36, ayah: 2, word: 1 } },
        props: { color: '#ffcc00', fontScale: 1.1 },
      },
    ],
    annotations: [],
    ...overrides,
  };
}

describe('recipe round trip: the studio state comes back unchanged', () => {
  it('exports, re-parses and re-imports to the same render inputs', async () => {
    const state = studioState();
    const built = await recipeFromStudio(state, timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    // The export is a document an import accepts: same bytes, same recipe.
    const reimported = parseRecipeText(built.value.json);
    expect(reimported.ok).toBe(true);
    if (!reimported.ok) return;

    expect(studioFromRecipe(reimported.value)).toEqual(state);
    expect(renderInputsFromRecipe(reimported.value)).toEqual(
      renderInputsFromRecipe(built.value.recipe),
    );

    // And the pins describe the data the studio was showing.
    const verified = await verifyRecipe(reimported.value, timeline());
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value.captionsOn).toEqual({ uthmani: true, translation: true });
    expect(verified.value.frame).toEqual({ width: 1080, height: 1920 });
    expect(verified.value.rules).toHaveLength(1);
    expect(verified.value.backgroundPreset).toBe('forest');
  });

  it('names the file after the range', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(recipeFileName(built.value.recipe)).toBe('36-1-3.qvg-recipe.json');
  });

  it('is deterministic: the same state and data produce the same bytes', async () => {
    const a = await recipeFromStudio(studioState(), timeline());
    const b = await recipeFromStudio(studioState(), timeline());
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.value.json).toBe(b.value.json);
    expect(await sha256Hex(canonicalJson(a.value.recipe))).toBe(
      await sha256Hex(canonicalJson(b.value.recipe)),
    );
  });

  it('the digest covers the frame: a styling change changes it', async () => {
    const a = await recipeFromStudio(studioState(), timeline());
    const b = await recipeFromStudio(
      studioState({ textColor: { h: 120, s: 50, l: 50 } }),
      timeline(),
    );
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(await sha256Hex(canonicalJson(a.value.recipe))).not.toBe(
      await sha256Hex(canonicalJson(b.value.recipe)),
    );
  });
});

describe('recipe export refuses what a recipe cannot carry', () => {
  it('refuses annotations instead of dropping them', async () => {
    const built = await recipeFromStudio(
      studioState({
        annotations: [
          {
            id: 'a1',
            anchor: { kind: 'ayah', surah: 36, ayah: 1 },
            placement: 'below',
            text: 'note',
            lang: 'en',
            style: {},
          },
        ],
      }),
      timeline(),
    );
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.issues[0]?.code).toBe('RECIPE_NOT_REPRESENTABLE');
    expect(built.issues[0]?.message).toContain('Delete the notes');
  });

  it('refuses a custom background image instead of dropping it', async () => {
    const built = await recipeFromStudio(studioState({ hasCustomImage: true }), timeline());
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.issues[0]?.message).toContain('custom background image');
  });

  it('refuses a preset this build does not have', async () => {
    const built = await recipeFromStudio(studioState({ bgId: 'not-a-preset' }), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const verified = await verifyRecipe(built.value.recipe, timeline());
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues[0]?.code).toBe('RECIPE_BACKGROUND_UNKNOWN');
    expect(verified.issues[0]?.message).toContain('forest, dusk, ocean');
  });
});

describe('recipe verification rejects instead of repairing', () => {
  it('rejects a range whose canonical token count moved', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    // The canonical text gained a word in 36:2 since the recipe was authored.
    const changed = timeline();
    changed.verses[1]!.uthmani = 'وَٱلْقُرْءَانِ ٱلْحَكِيمِ إِنَّ';
    const verified = await verifyRecipe(built.value.recipe, changed);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    const issue = verified.issues.find((i) => i.code === 'RECIPE_TEXT_TOKEN_MISMATCH');
    expect(issue?.path).toBe('pins.canonicalText.verses.36:2');
    expect(issue?.message).toContain('the recipe pins 2 words, the canonical text has 3');
    expect(issue?.message).toContain('never edited to match a recipe');
    // And the text itself is untouched: the verifier never returns a timeline.
    expect(changed.verses[1]!.uthmani).toBe('وَٱلْقُرْءَانِ ٱلْحَكِيمِ إِنَّ');
  });

  it('rejects changed letters that keep the token count (the digest case)', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const changed = timeline();
    changed.verses[1]!.uthmani = 'وَٱلْقُرْآنِ ٱلْحَكِيمِ'; // same two words, one hamza moved
    const verified = await verifyRecipe(built.value.recipe, changed);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues.map((i) => i.code)).toContain('RECIPE_TEXT_DIGEST_MISMATCH');
    expect(verified.issues.some((i) => i.code === 'RECIPE_TEXT_TOKEN_MISMATCH')).toBe(false);
  });

  it('rejects a translation that was revised upstream, naming the ayah', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const revised = timeline();
    revised.verses[1]!.translation = 'By the wise Qur’an, (revised)';
    const verified = await verifyRecipe(built.value.recipe, revised);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    const issue = verified.issues.find((i) => i.code === 'RECIPE_TRANSLATION_DIGEST_MISMATCH');
    expect(issue?.path).toBe('pins.translation.verses.36:2');
    expect(issue?.message).toContain('revised upstream');
  });

  it('does not pin a translation that is not drawn', async () => {
    const built = await recipeFromStudio(studioState({ translationEnabled: false }), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.recipe.pins.translation).toBeUndefined();
  });

  it('passes the "any container" escape hatch through to the render inputs', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const doc = JSON.parse(built.value.json);
    doc.output.container = 'any';
    doc.output.audioCodec = 'opus';
    const parsed = parseRecipeText(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const verified = await verifyRecipe(parsed.value, timeline());
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value.container).toBe('any');
  });

  it('rejects a reciter whose timing source changed rather than substituting it', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const fallback = timeline({ sourceChain: ['qf-v4:chapter:ayah'], granularity: 'ayah' });
    const verified = await verifyRecipe(built.value.recipe, fallback);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    const source = verified.issues.find((i) => i.code === 'RECIPE_TIMING_SOURCE_MISMATCH');
    expect(source?.message).toContain('not substituted silently');
  });

  it('rejects a moved verse window by name', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const moved = timeline();
    moved.verses[1]!.endSeconds = 2.9;
    const verified = await verifyRecipe(built.value.recipe, moved);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    const issue = verified.issues.find((i) => i.code === 'RECIPE_TIMING_WINDOW_MISMATCH');
    expect(issue?.path).toBe('pins.timing.verses.36:2');
    expect(issue?.message).toContain('Timestamps are never taken from a recipe');
  });

  it('rejects a moved word inside a verse (the digest catches what the rows do not)', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const moved = timeline();
    moved.verses[2]!.words![1]!.startSeconds = 3.2;
    const verified = await verifyRecipe(built.value.recipe, moved);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues.map((i) => i.code)).toContain('RECIPE_TIMING_DIGEST_MISMATCH');
  });

  it('rejects a clip offset that moved', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const verified = await verifyRecipe(
      built.value.recipe,
      timeline({ clipStartOffsetSeconds: 2.75 }),
    );
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues.some((i) => i.path === 'pins.timing.clipStartOffsetMs')).toBe(true);
  });

  it('rejects a recipe that names a different reciter than the timeline', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const verified = await verifyRecipe(built.value.recipe, timeline({ reciterId: '1' }));
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues[0]?.code).toBe('RECIPE_RECITATION_MISMATCH');
  });

  it('rejects a font pin that does not match the shipped face', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const forged = structuredClone(built.value.recipe);
    forged.pins.fonts.uthmani.sha256 = 'c'.repeat(64);
    const verified = await verifyRecipe(forged, timeline());
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues[0]?.code).toBe('RECIPE_FONT_MISMATCH');
  });

  it('rejects an aspect and frame size that disagree', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const forged = structuredClone(built.value.recipe);
    forged.output.width = 1080;
    forged.output.height = 1080; // a 9:16 recipe claiming a square frame
    const verified = await verifyRecipe(forged, timeline());
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    expect(verified.issues[0]?.code).toBe('RECIPE_OUTPUT_ASPECT_SIZE');
  });
});

describe('word timing is an outcome, not a fallback', () => {
  it('rejects wordHighlight on a reciter with no word timing', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const ayahLevel = timeline({ sourceChain: ['qf-v4:chapter:ayah'], granularity: 'ayah' });
    ayahLevel.verses.forEach((verse) => (verse.words = null));
    const verified = await verifyRecipe(built.value.recipe, ayahLevel);
    expect(verified.ok).toBe(false);
    if (verified.ok) return;
    const issue = verified.issues.find((i) => i.code === 'RECIPE_WORD_TIMING_UNAVAILABLE');
    expect(issue?.message).toContain('set wordHighlight to false to accept ayah-level captions');
  });

  it('accepts ayah-level captions when the recipe asks for them', async () => {
    const ayahLevel = timeline({ sourceChain: ['qf-v4:chapter:ayah'], granularity: 'ayah' });
    ayahLevel.verses.forEach((verse) => (verse.words = null));
    const built = await recipeFromStudio(studioState({ wordHighlightEnabled: false }), ayahLevel);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const verified = await verifyRecipe(built.value.recipe, ayahLevel);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.value.wordHighlightEnabled).toBe(false);
  });

  it('records a rejected ayah in the pin, and a recipe that disagrees is rejected', async () => {
    const withRejection = timeline();
    withRejection.verses[1]!.words = null;
    withRejection.meta.rejectedAyahs = [
      { verseKey: '36:2', reason: '36:2 rejected: 3 tokens in file, 2 in canonical text' },
    ];

    // Exported from that state: the pin says 36:2 has no words, so the recipe
    // predicts exactly what the viewer sees.
    const built = await recipeFromStudio(studioState(), withRejection);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.value.recipe.pins.timing.rejectedAyahs).toEqual(['36:2']);
    expect(built.value.recipe.pins.timing.verses[1]?.words).toBe(0);
    const verified = await verifyRecipe(built.value.recipe, withRejection);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.warnings.some((w) => w.includes('36:2'))).toBe(true);

    // The same recipe against data that rejects a different ayah: rejected,
    // because the viewer would see something else.
    const other = timeline();
    other.verses[2]!.words = null;
    other.meta.rejectedAyahs = [{ verseKey: '36:3', reason: '36:3 rejected' }];
    const mismatch = await verifyRecipe(built.value.recipe, other);
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok) return;
    expect(mismatch.issues.some((i) => i.code === 'RECIPE_REJECTED_AYAH_MISMATCH')).toBe(true);
  });
});

describe('the font pin is the shipped file', () => {
  it('matches the committed Uthmani face byte for byte', () => {
    const bytes = readFileSync('public/fonts/KFGQPC-Uthmanic-HAFS.otf');
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(fontPinFor().uthmani.sha256).toBe(digest);
    expect(bytes.byteLength).toBe(246_428);
  });
});

describe('parseRecipeText', () => {
  it('rejects text that is not JSON with a reason', () => {
    const result = parseRecipeText('{ not json');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('RECIPE_NOT_JSON');
  });

  it('rejects a valid JSON document that is not a recipe', () => {
    const result = parseRecipeText(JSON.stringify({ schemaVersion: 1, source: { surah: 36 } }));
    expect(result.ok).toBe(false);
  });

  it('accepts a parsed export', async () => {
    const built = await recipeFromStudio(studioState(), timeline());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const parsed = parseRecipeText(built.value.json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parseRecipe(parsed.value).ok).toBe(true);
  });
});
