import { Style } from '@capacitor/status-bar';
import type { StatusBarLike } from './bridge';

/** The app's two themes, as the shell needs to name them. */
export type ShellTheme = 'light' | 'dark';

/**
 * Status bar for the shell.
 *
 * The app draws edge to edge; the status bar must not overlay the studio, so
 * the shell turns overlay off and picks the text colour that matches the
 * app's `data-theme`. Every call is best-effort: a plugin failure must never
 * break the app.
 */
export class NativeStatusBar {
  constructor(private readonly plugin: StatusBarLike | null) {}

  async apply(theme: ShellTheme): Promise<void> {
    if (this.plugin === null) return;
    try {
      // Style.Dark is light text for dark backgrounds (Capacitor's naming),
      // so the app's dark theme maps to Style.Dark.
      await this.plugin.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
    } catch {
      // Some Android versions refuse style changes; the app still runs.
    }
  }

  async setOverlay(overlay: boolean): Promise<void> {
    if (this.plugin === null) return;
    try {
      await this.plugin.setOverlaysWebView({ overlay });
    } catch {
      // Not fatal: the app's layout does not depend on the status bar height.
    }
  }
}
