import { describe, expect, it } from 'vitest';
import { Style } from '@capacitor/status-bar';
import { FakeStatusBar } from './fakeBridge';
import { NativeStatusBar } from './statusBar';

describe('NativeStatusBar', () => {
  it('maps the app theme to the status bar text colour', async () => {
    const plugin = new FakeStatusBar();
    const bar = new NativeStatusBar(plugin);

    await bar.apply('dark');
    await bar.apply('light');

    // Style.Dark is light text for dark backgrounds.
    expect(plugin.styles.map((s) => s.style)).toEqual([Style.Dark, Style.Light]);
  });

  it('turns the overlay off so the studio is not drawn under the bar', async () => {
    const plugin = new FakeStatusBar();
    await new NativeStatusBar(plugin).setOverlay(false);
    expect(plugin.overlays).toEqual([false]);
  });

  it('survives a plugin that throws', async () => {
    const throwing = {
      setStyle: async () => {
        throw new Error('unsupported');
      },
      setOverlaysWebView: async () => {
        throw new Error('unsupported');
      },
    };
    const bar = new NativeStatusBar(throwing);

    await expect(bar.apply('dark')).resolves.toBeUndefined();
    await expect(bar.setOverlay(false)).resolves.toBeUndefined();
  });

  it('does nothing when there is no plugin (browser)', async () => {
    const bar = new NativeStatusBar(null);
    await expect(bar.apply('dark')).resolves.toBeUndefined();
    await expect(bar.setOverlay(false)).resolves.toBeUndefined();
  });
});
