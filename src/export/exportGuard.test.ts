import { describe, expect, it } from 'vitest';
import { exportDisabledReason } from '../components/studioControls';

describe('exportDisabledReason', () => {
  const ready = {
    hasTimeline: true,
    isExporting: false,
    audioUrl: 'https://cdn.mp3quran.net/audio/mishary-alafasy/r1/036.mp3',
    audioLoadError: null,
  };

  it('allows export when timeline and audio are loaded with no error', () => {
    expect(exportDisabledReason(ready)).toBeNull();
  });

  it('disables export with a clear reason when audio failed to load', () => {
    const reason = exportDisabledReason({ ...ready, audioLoadError: 'audio failed to load' });
    expect(reason).toBe('Export disabled: the recitation audio did not load.');
  });

  it('disables export when audioUrl is empty or timeline is missing', () => {
    expect(exportDisabledReason({ ...ready, audioUrl: '' })).toContain('No audio');
    expect(exportDisabledReason({ ...ready, hasTimeline: false })).toContain('Load a recitation');
    expect(exportDisabledReason({ ...ready, isExporting: true })).toContain('already running');
  });
});
