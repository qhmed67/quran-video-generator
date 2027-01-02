import type { NativeBridge } from './bridge';
import { NativeStatusBar, type ShellTheme } from './statusBar';

/**
 * Install the parts of the shell that exist outside the React tree: the
 * status bar and its colour. Called once, from the mobile entry
 * (`apps/mobile/src/shell.ts`), before the app mounts.
 *
 * Nothing here touches rendering, the timeline or styles, the WebView keeps
 * doing all of that, per ADR-001.
 */
export function installNativeShell(bridge: NativeBridge): void {
  if (!bridge.isNative) return;

  const bar = new NativeStatusBar(bridge.statusBar);
  const theme = (): ShellTheme =>
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';

  void bar.setOverlay(false);
  void bar.apply(theme());

  // The app's theme toggle writes `data-theme` on <html>; follow it.
  try {
    const observer = new MutationObserver(() => void bar.apply(theme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  } catch {
    // No MutationObserver (very old WebView): the initial theme still applies.
  }
}
