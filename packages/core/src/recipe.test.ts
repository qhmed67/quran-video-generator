import { describe, expect, it } from 'vitest';
import {
  RECIPE_KIND,
  RECIPE_VERSION,
  UTHMANI_FONT_FAMILY,
  canonicalJson,
  parseRecipe,
  recipeSchema,
} from './recipe';

const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);

/** A minimal recipe that must parse: 36:1-3, word timing, one style rule. */
function validRecipe(): Record<string, unknown> {
  return {
    kind: RECIPE_KIND,
    recipeVersion: RECIPE_VERSION,
    recitation: { reciterId: 'muhammad-al-luhaidan', surah: 36, fromAyah: 1, toAyah: 3 },
    captions: {
      uthmani: true,
      translation: { enabled: true, translationId: 131, language: 'en' },
    },
    highlight: { wordHighlight: true, maxWordsPerScreen: 3 },
    style: {
      textColor: { h: 0, s: 0, l: 100 },
      glowColor: { h: 38, s: 100, l: 70 },
      textOpacity: 1,
      scrim: false,
      rules: [
        {
          id: 'rule-1',
          target: { kind: 'word', ref: { surah: 36, ayah: 2, word: 1 } },
          props: { color: '#ffcc00' },
        },
      ],
    },
    background: { preset: 'forest' },
    output: {
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      videoBitrate: 8_000_000,
      videoCodec: 'avc1.640033',
      audioCodec: 'mp4a.40.2',
      container: 'mp4',
    },
    pins: {
      canonicalText: {
        source: 'qf-v4:quran/uthmani',
        surah: 36,
        verses: [
          { verseKey: '36:1', tokens: 1 },
          { verseKey: '36:2', tokens: 2 },
          { verseKey: '36:3', tokens: 3 },
        ],
        sha256: HEX_A,
      },
      timing: {
        sourceChain: ['local:muhammad-al-luhaidan:word'],
        reciterId: 'muhammad-al-luhaidan',
        granularity: 'word',
        wordTimingKind: 'measured',
        clipStartOffsetMs: 0,
        verses: [
          { verseKey: '36:1', startMs: 0, endMs: 1150, words: 1 },
          { verseKey: '36:2', startMs: 1150, endMs: 2600, words: 2 },
          { verseKey: '36:3', startMs: 2600, endMs: 4100, words: 3 },
        ],
        rejectedAyahs: [],
        sha256: HEX_B,
      },
      fonts: { uthmani: { family: UTHMANI_FONT_FAMILY, sha256: HEX_A } },
      translation: {
        translationId: 131,
        language: 'en',
        verses: [
          { verseKey: '36:1', sha256: HEX_B },
          { verseKey: '36:2', sha256: HEX_B },
          { verseKey: '36:3', sha256: HEX_B },
        ],
        sha256: HEX_B,
      },
    },
  };
}

/** Apply a mutation to a fresh copy of the valid recipe. */
function mutated(fn: (doc: Record<string, any>) => void): unknown {
  const doc = validRecipe();
  fn(doc);
  return doc;
}

function codesOf(input: unknown): string[] {
  const result = parseRecipe(input);
  if (result.ok) return [];
  return result.issues.map((issue) => issue.code ?? 'schema');
}

describe('recipe schema: the accepted shape', () => {
  it('accepts a complete recipe', () => {
    const result = parseRecipe(validRecipe());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.recipe.recitation.surah).toBe(36);
    expect(result.recipe.style.rules).toHaveLength(1);
    expect(result.recipe.output.fps).toBe(30);
  });

  it('fills documented defaults so a short recipe is still complete', () => {
    const doc = validRecipe() as Record<string, any>;
    delete doc.captions.translation;
    delete doc.highlight.maxWordsPerScreen;
    delete doc.style.textOpacity;
    delete doc.style.scrim;
    delete doc.output.fps;
    delete doc.output.videoBitrate;
    delete doc.pins.timing.rejectedAyahs;
    const result = parseRecipe(doc);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.recipe.captions.translation).toEqual({
      enabled: false,
      translationId: 131,
      language: 'en',
    });
    expect(result.recipe.highlight.maxWordsPerScreen).toBe(0);
    expect(result.recipe.style.textOpacity).toBe(1);
    expect(result.recipe.style.scrim).toBe(false);
    expect(result.recipe.output.fps).toBe(30);
    expect(result.recipe.output.videoBitrate).toBe(8_000_000);
    expect(result.recipe.pins.timing.rejectedAyahs).toEqual([]);
  });

  it('is stable under key order: the same document hashes the same', () => {
    const a = validRecipe();
    const b = validRecipe();
    // Rebuild b with its keys in the opposite order at every level.
    const reversed = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reversed);
      if (value === null || typeof value !== 'object') return value;
      const entries = Object.entries(value as Record<string, unknown>);
      const out: Record<string, unknown> = {};
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const [key, child] = entries[i]!;
        out[key] = reversed(child);
      }
      return out;
    };
    expect(canonicalJson(reversed(b))).toBe(canonicalJson(a));
    expect(recipeSchema.safeParse(b).success).toBe(true);
  });
});

describe('recipe schema: the locked things are rejected with a reason', () => {
  it('rejects the Quran text under any of its names', () => {
    const result = parseRecipe(mutated((d) => (d.recitation.text = 'يس')));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.code === 'RECIPE_FORBIDDEN_FIELD');
    expect(issue?.path).toBe('recitation.text');
    expect(issue?.message).toContain('canonical data');
  });

  it('rejects a text field hidden inside a pin row (the pins are a closed shape)', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.pins.canonicalText.verses[0].text = 'يس';
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects a supplied uthmani verse body', () => {
    expect(codesOf(mutated((d) => (d.verses = [{ verseKey: '36:1', uthmani: 'يس' }])))).toContain(
      'RECIPE_FORBIDDEN_FIELD',
    );
  });

  it('rejects audio of the caller\u2019s own', () => {
    const result = parseRecipe(mutated((d) => (d.audioUrl = 'https://example.test/a.mp3')));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.code).toBe('RECIPE_FORBIDDEN_FIELD');
    expect(result.issues[0]?.message).toContain('served file');
  });

  it('rejects a timestamp the renderer would trust', () => {
    expect(codesOf(mutated((d) => (d.recitation.startMs = 4000)))).toContain(
      'RECIPE_FORBIDDEN_FIELD',
    );
  });

  it('rejects annotations, which draw user text into the frame', () => {
    const result = parseRecipe(mutated((d) => (d.annotations = [{ id: 'a', text: 'my note' }])));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.message).toContain('draw user text into the frame');
  });

  it('rejects a custom background image, which can contain any text', () => {
    expect(
      codesOf(mutated((d) => (d.background.customImage = 'data:image/png;base64,AA'))),
    ).toContain('RECIPE_FORBIDDEN_FIELD');
  });

  it('rejects a publish intent inside the recipe, and says where it belongs', () => {
    const result = parseRecipe(
      mutated((d) => (d.publish = { platforms: ['youtube'], scheduleAt: '2027-01-05T09:00:00Z' })),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'publish');
    expect(issue?.code).toBe('RECIPE_FORBIDDEN_FIELD');
    expect(issue?.message).toContain('PublishPlan');
  });

  it('rejects an unknown top-level field rather than ignoring it', () => {
    const result = parseRecipe(mutated((d) => (d.extra = 1)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((i) => i.path === '(root)')).toBe(true);
  });

  it('rejects a font chosen per recipe', () => {
    expect(codesOf(mutated((d) => (d.style.fontFamily = 'Amiri')))).toContain(
      'RECIPE_FORBIDDEN_FIELD',
    );
  });
});

describe('recipe schema: cross-field rejections a caller can act on', () => {
  it('rejects an empty range', () => {
    const result = parseRecipe(mutated((d) => (d.recitation.toAyah = 0)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain('recitation.toAyah');
  });

  it('rejects a range that runs backwards', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.recitation.fromAyah = 5;
        d.recitation.toAyah = 2;
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'recitation.toAyah');
    expect(issue?.message).toContain('toAyah (2) is below fromAyah (5)');
  });

  it('rejects a surah outside the mushaf', () => {
    expect(parseRecipe(mutated((d) => (d.recitation.surah = 115))).ok).toBe(false);
  });

  it('rejects a text pin that does not describe the range', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.pins.canonicalText.verses = d.pins.canonicalText.verses.slice(0, 2);
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'pins.canonicalText.verses');
    expect(issue?.message).toContain('must list 3 ayat in range order');
  });

  it('rejects a text pin for a different surah', () => {
    expect(parseRecipe(mutated((d) => (d.pins.canonicalText.surah = 35))).ok).toBe(false);
  });

  it('rejects a word highlight on ayah-level timing instead of falling back', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.pins.timing.granularity = 'ayah';
        d.pins.timing.wordTimingKind = 'none';
        d.pins.timing.verses.forEach((row: { words: number }) => (row.words = 0));
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'highlight.wordHighlight');
    expect(issue?.message).toContain('drop wordHighlight or pick a reciter with word timing');
  });

  it('rejects a style rule that targets an ayah outside the range', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.style.rules[0].target = { kind: 'ayah', surah: 36, ayah: 40 };
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'style.rules.0.target');
    expect(issue?.message).toContain('outside the recitation range 36:1-3');
  });

  it('rejects a rejected ayah that the pin gives words to', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.pins.timing.rejectedAyahs = ['36:2'];
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((i) => i.message.includes('gives it 2 words'))).toBe(true);
  });

  it('rejects an unsupported translation id', () => {
    const result = parseRecipe(mutated((d) => (d.captions.translation.translationId = 9999)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.message).toContain('served translation ids (131)');
  });

  it('rejects a container and audio codec that cannot be muxed together', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.output.container = 'webm';
        d.output.audioCodec = 'mp4a.40.2';
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.message).toContain('opus');
  });

  it('rejects a non-integer frame rate', () => {
    expect(parseRecipe(mutated((d) => (d.output.fps = 29.97))).ok).toBe(false);
  });

  it('rejects an odd frame width, which 4:2:0 cannot encode', () => {
    const result = parseRecipe(mutated((d) => (d.output.width = 1081)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.message).toContain('even');
  });

  it('rejects a translation that renders without a pin', () => {
    const result = parseRecipe(mutated((d) => delete d.pins.translation));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.issues.find((i) => i.path === 'pins.translation');
    expect(issue?.message).toContain('must pin it');
  });

  it('accepts the explicit "any container" escape hatch', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.output.container = 'any';
        d.output.audioCodec = 'opus';
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.recipe.output.container).toBe('any');
  });

  it('rejects a translation pin for a different translation id', () => {
    const result = parseRecipe(mutated((d) => (d.pins.translation.translationId = 20)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.path).toBe('pins.translation.translationId');
  });

  it('rejects a malformed digest', () => {
    expect(parseRecipe(mutated((d) => (d.pins.canonicalText.sha256 = 'not-a-digest'))).ok).toBe(
      false,
    );
  });

  it('gives every rejection a code a caller can branch on', () => {
    // The ADR tells callers to branch on `code`, so no issue may come back
    // without one — including the shape errors the schema produces itself.
    const cases: unknown[] = [
      mutated((d) => (d.extra = 1)),
      mutated((d) => (d.recitation.text = 'يس')),
      mutated((d) => (d.recitation.surah = 115)),
      mutated((d) => (d.recitation.toAyah = 0)),
      mutated((d) => (d.pins.canonicalText.verses = [])),
      mutated((d) => (d.pins.timing.reciterId = 'someone-else')),
      mutated((d) => (d.pins.translation.translationId = 20)),
      mutated((d) => delete d.pins.translation),
      mutated((d) => (d.output.width = 1081)),
      mutated((d) => (d.output.container = 'webm')),
      mutated((d) => (d.captions.translation.translationId = 9999)),
      mutated((d) => (d.style.rules[0].target = { kind: 'ayah', surah: 36, ayah: 40 })),
      mutated((d) => (d.pins.timing.rejectedAyahs = ['36:2'])),
      'not an object at all',
      {},
    ];
    for (const doc of cases) {
      const result = parseRecipe(doc);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.issues.length).toBeGreaterThan(0);
      for (const issue of result.issues) {
        expect(issue.code, `${issue.path}: ${issue.message}`).toBeTruthy();
        expect(issue.path).toBeTruthy();
      }
    }
  });

  it('reports every problem, not only the first', () => {
    const result = parseRecipe(
      mutated((d) => {
        d.recitation.surah = 115;
        d.output.fps = 0;
        d.pins.canonicalText.verses = [];
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.length).toBeGreaterThanOrEqual(3);
  });
});
