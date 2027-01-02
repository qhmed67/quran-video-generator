/**
 * Logical frame sizes for the three aspect ratios (ADR-005: one place, so the
 * recipe's output pin and the studio cannot disagree about 1080x1920).
 */

export type Aspect = '9:16' | '1:1' | '4:5';

export const ASPECTS: Record<Aspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

export const ASPECT_IDS: Aspect[] = ['9:16', '1:1', '4:5'];
