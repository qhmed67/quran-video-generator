import { Capacitor } from '@capacitor/core';
import type {
  DeleteFileOptions,
  FilesystemPlugin,
  MkdirOptions,
  ReadFileOptions,
  ReadFileResult,
  ReaddirOptions,
  ReaddirResult,
  StatOptions,
  StatResult,
  WriteFileOptions,
  WriteFileResult,
} from '@capacitor/filesystem';
import { Filesystem } from '@capacitor/filesystem';
import type { ShareOptions, SharePlugin, ShareResult } from '@capacitor/share';
import { Share } from '@capacitor/share';
import type { StatusBarPlugin, StyleOptions } from '@capacitor/status-bar';
import { StatusBar } from '@capacitor/status-bar';

/**
 * The native bridge, the only module in the app that knows Capacitor
 * exists.
 *
 * Everything in `packages/platform/src/native/` takes a `NativeBridge`
 * instead of importing a plugin directly, for two reasons: the adapters stay
 * unit-testable in Node (no WebView, no device), and a component can never
 * reach a plugin on its own. The port interfaces in
 * `packages/platform/src/ports/` remain the only contract callers see.
 *
 * The plugin members are structural (the option and result types come
 * straight from the plugins, the method sets are the subset this app calls),
 * so the real plugin objects satisfy them and a test double can too.
 */

export type FilesystemLike = Pick<
  FilesystemPlugin,
  'writeFile' | 'readFile' | 'deleteFile' | 'mkdir' | 'readdir' | 'stat'
>;

export type ShareLike = Pick<SharePlugin, 'share'>;

export type StatusBarLike = Pick<StatusBarPlugin, 'setStyle' | 'setOverlaysWebView'>;

/** The subset of the W3C Screen Wake Lock API this app uses. */
export interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export interface WakeLockApiLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface NativeBridge {
  /** False in a plain browser, where the web adapters are the right ones. */
  readonly isNative: boolean;
  readonly platform: 'android' | 'ios' | 'web';
  readonly filesystem: FilesystemLike;
  readonly share: ShareLike;
  readonly statusBar: StatusBarLike;
  /**
   * `navigator.wakeLock` when the WebView exposes it. Android WebView and
   * iOS Safari 16.4+ do; the app treats a missing API as "no wake lock",
   * never as an error.
   */
  readonly wakeLock: WakeLockApiLike | null;
}

/** Option types re-exported so callers and tests share one source. */
export type {
  DeleteFileOptions,
  MkdirOptions,
  ReadFileOptions,
  ReadFileResult,
  ReaddirOptions,
  ReaddirResult,
  ShareOptions,
  ShareResult,
  StatOptions,
  StatResult,
  StyleOptions,
  WriteFileOptions,
  WriteFileResult,
};

/**
 * Build the bridge from the live Capacitor runtime.
 *
 * The plugin imports are static on purpose: the mobile build always includes
 * the plugins, and the web build never imports this module at all, it
 * resolves `@qvg/platform/web` instead (see `compat.ts`).
 */
export function capacitorBridge(): NativeBridge {
  const platform = Capacitor.getPlatform();
  const nav = globalThis.navigator as (Navigator & { wakeLock?: WakeLockApiLike }) | undefined;
  return {
    isNative: Capacitor.isNativePlatform(),
    platform: platform === 'android' || platform === 'ios' ? platform : 'web',
    filesystem: Filesystem,
    share: Share,
    statusBar: StatusBar,
    wakeLock: nav?.wakeLock ?? null,
  };
}
