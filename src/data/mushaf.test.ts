import { describe, expect, it } from 'vitest';
import { clampAyah, isSingleClick, normalizeRange, rangeFromDrag, stepAyah } from './mushaf';

describe('mushaf range math', () => {
  it('clamps to the chapter and never wraps', () => {
    expect(clampAyah(0, 83)).toBe(1);
    expect(clampAyah(-4, 83)).toBe(1);
    expect(clampAyah(84, 83)).toBe(83);
    expect(clampAyah(Number.NaN, 83)).toBe(1);
    expect(clampAyah(5.9, 83)).toBe(5);
  });

  it('orders the range so from <= to in both drag directions', () => {
    expect(normalizeRange(7, 3)).toEqual([3, 7]);
    expect(normalizeRange(3, 7)).toEqual([3, 7]);
    expect(normalizeRange(4, 4)).toEqual([4, 4]);
  });

  it('keeps a single-ayah range legal', () => {
    expect(rangeFromDrag(5, 5, 83)).toEqual([5, 5]);
  });

  it('clamps a drag that runs past either end', () => {
    expect(rangeFromDrag(2, 999, 83)).toEqual([2, 83]);
    expect(rangeFromDrag(40, -10, 83)).toEqual([1, 40]);
  });

  it('treats travel under 4px as a click and 4px or more as a drag', () => {
    expect(isSingleClick(0, 0)).toBe(true);
    expect(isSingleClick(3, 2)).toBe(true);
    expect(isSingleClick(4, 0)).toBe(false);
    expect(isSingleClick(0, -4)).toBe(false);
  });

  it('steps the anchor without leaving the chapter', () => {
    expect(stepAyah(1, -1, 83)).toBe(1);
    expect(stepAyah(83, 1, 83)).toBe(83);
    expect(stepAyah(5, 1, 83)).toBe(6);
  });
});
