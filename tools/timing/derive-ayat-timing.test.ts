import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scaleAyahSegments, writeIndexUpdate } from './derive-ayat-timing.ts';
import type { WordTimingMeta } from './schema.ts';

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

describe('writeIndexUpdate on a scratch root', () => {
  const wordTiming: WordTimingMeta = {
    status: 'word',
    kind: 'derived',
    method: 'derived: test',
    reference: null,
    reason: null,
  };

  it('reports no-index instead of throwing when the root has no index.json', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    expect(() => writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).not.toThrow();
    expect(writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).toBe('no-index');
  });

  it('reports no-entry when the index exists but does not list the slug', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    writeFileSync(join(root, 'index.json'), JSON.stringify({ reciters: [] }));
    expect(writeIndexUpdate(root, 'luhaidan-derived', wordTiming)).toBe('no-entry');
  });

  it('updates the entry when the index lists it', () => {
    const root = mkdtempSync(join(tmpdir(), 'derive-scratch-'));
    writeFileSync(
      join(root, 'index.json'),
      JSON.stringify({ reciters: [{ slug: 'alafasy', granularity: 'no-word-timing' }] }),
    );
    expect(writeIndexUpdate(root, 'alafasy', wordTiming)).toBe('updated');
    const written = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')) as {
      reciters: { slug: string; granularity: string; wordTiming: WordTimingMeta }[];
    };
    expect(written.reciters[0]?.granularity).toBe('word');
    expect(written.reciters[0]?.wordTiming.kind).toBe('derived');
  });
});
