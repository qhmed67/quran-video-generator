import { describe, expect, it } from 'vitest';
import { applyGuard, assertShipable, findGuardViolations, guardViolations } from './guard.ts';
import type { ChapterTimestamp } from './schema.ts';

const expected = new Map([
  ['1:1', 4],
  ['1:2', 7],
  ['1:3', 6],
]);

function chapter(timestamps: ChapterTimestamp[]): { timestamps: ChapterTimestamp[] } {
  return { timestamps };
}

const good: ChapterTimestamp[] = [
  {
    verse_key: '1:1',
    timestamp_from: 0,
    timestamp_to: 6100,
    segments: [
      [1, 0, 550],
      [2, 550, 1310],
      [3, 1310, 2450],
      [4, 2450, 6100],
    ],
  },
  {
    verse_key: '1:2',
    timestamp_from: 6100,
    timestamp_to: 8610,
    segments: [
      [1, 6100, 6400],
      [2, 6450, 6750],
      [3, 6800, 7100],
      [4, 7150, 7450],
      [5, 7500, 7800],
      [6, 7850, 8150],
      [7, 8200, 8610],
    ],
  },
  {
    verse_key: '1:3',
    timestamp_from: 8610,
    timestamp_to: 12000,
    segments: [
      [1, 8610, 9100],
      [2, 9100, 9600],
      [3, 9600, 10100],
      [4, 10100, 10600],
      [5, 10600, 11100],
      [6, 11100, 12000],
    ],
  },
];

describe('ship guard: exact canonical token count + M2 = 1.0', () => {
  it('accepts a chapter whose every ayah matches the canonical count and is structural', () => {
    expect(findGuardViolations(chapter(good), expected)).toEqual([]);
  });

  it('rejects an ayah whose segment count is one short of the canonical count', () => {
    const short = good.map((t) =>
      t.verse_key === '1:2' ? { ...t, segments: t.segments!.slice(0, 6) } : t,
    );
    const v = findGuardViolations(chapter(short), expected);
    expect(v.some((x) => x.verseKey === '1:2' && x.kind === 'token-count')).toBe(true);
  });

  it('rejects an ayah whose segment count is one over the canonical count', () => {
    const over = good.map((t) =>
      t.verse_key === '1:3'
        ? { ...t, segments: [...(t.segments ?? []), [7, 12000, 12100] as [number, number, number]] }
        : t,
    );
    const v = findGuardViolations(chapter(over), expected);
    expect(v.some((x) => x.verseKey === '1:3' && x.kind === 'token-count')).toBe(true);
  });

  it('rejects a structurally bad ayah even when its count matches', () => {
    const zero = good.map((t) =>
      t.verse_key === '1:1'
        ? {
            ...t,
            segments: [
              [1, 0, 550],
              [2, 550, 550],
              [3, 550, 2450],
              [4, 2450, 6100],
            ] as [number, number, number][],
          }
        : t,
    );
    const v = findGuardViolations(chapter(zero), expected);
    expect(v.some((x) => x.verseKey === '1:1' && x.kind === 'structural')).toBe(true);
  });

  it('rejects an ayah with no segments at all', () => {
    const none = good.map((t) => (t.verse_key === '1:3' ? { ...t, segments: null } : t));
    const v = findGuardViolations(chapter(none), expected);
    expect(v.some((x) => x.verseKey === '1:3' && x.kind === 'token-count')).toBe(true);
  });

  it('rejects an ayah that has no canonical expectation (cannot be proven)', () => {
    const v = findGuardViolations(chapter(good), new Map([['1:1', 4]]));
    expect(v.some((x) => x.verseKey === '1:2' && x.kind === 'no-expectation')).toBe(true);
    expect(v.some((x) => x.verseKey === '1:3' && x.kind === 'no-expectation')).toBe(true);
  });

  it('assertShipable throws, naming every violating ayah', () => {
    const bad = good.map((t) =>
      t.verse_key === '1:2' ? { ...t, segments: t.segments!.slice(0, 6) } : t,
    );
    expect(() => assertShipable(chapter(bad), expected)).toThrowError(/1:2/);
    expect(guardViolations(chapter(bad), expected)).toHaveLength(1);
  });

  it('applyGuard degrades a rejected ayah to ayah-level timing and names it', () => {
    const bad = good.map((t) =>
      t.verse_key === '1:2' ? { ...t, segments: t.segments!.slice(0, 6) } : t,
    );
    const result = applyGuard(chapter(bad), expected);
    const degraded = result.chapter.timestamps.find((t) => t.verse_key === '1:2')!;
    const rejected = result.rejected;
    expect(degraded.segments).toBeNull();
    expect(degraded.timestamp_from).toBe(6100);
    expect(degraded.timestamp_to).toBe(8610);
    expect(degraded.flags).toContain('needs_review');
    expect(degraded.flags).toContain('guard-rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].verseKey).toBe('1:2');
    // Input is not mutated, and every other ayah keeps its segments.
    expect(bad[1].segments).toHaveLength(6);
    expect(result.chapter.timestamps.find((t) => t.verse_key === '1:1')!.segments).toHaveLength(4);
  });

  it('does not repair: the input chapter is left untouched', () => {
    const bad = good.map((t) =>
      t.verse_key === '1:2' ? { ...t, segments: t.segments!.slice(0, 6) } : t,
    );
    const snapshot = JSON.parse(JSON.stringify(bad));
    expect(() => assertShipable(chapter(bad), expected)).toThrow();
    expect(bad).toEqual(snapshot);
  });
});
