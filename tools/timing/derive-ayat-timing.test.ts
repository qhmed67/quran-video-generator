import { describe, expect, it } from 'vitest';
import { scaleAyahSegments } from './derive-ayat-timing.ts';

describe('scaleAyahSegments (Part 2 Option B)', () => {
  it('places word spans inside the true ayah window and records scaleFactor', () => {
    const out = scaleAyahSegments(
      [
        [1, 0, 1000],
        [2, 1000, 2000],
      ],
      0,
      2000,
      6430,
      8630,
    );
    expect(out.scaleFactor).toBe(1.1);
    expect(out.segments).toEqual([
      [1, 6430, 7530],
      [2, 7530, 8630],
    ]);
  });

  it('throws on non-positive ayah window durations', () => {
    expect(() => scaleAyahSegments([[1, 0, 0]], 0, 0, 1000, 2000)).toThrow(/invalid ayah window/);
    expect(() => scaleAyahSegments([[1, 0, 1000]], 0, 1000, 2000, 2000)).toThrow(
      /invalid ayah window/,
    );
  });
});
