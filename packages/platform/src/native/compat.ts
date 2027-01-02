/**
 * Build-time adapter swap for the Capacitor shell.
 *
 * `src/projectStore.ts` imports `LocalStoragePort` and `BrowserFilePort`
 * from `@qvg/platform/web`. In the mobile build, `vite.config.ts` aliases
 * that specifier to this module, so the same untouched app source runs on
 * the native adapters instead of `localStorage` and a download anchor.
 *
 * The exported names are the web ones on purpose, the call sites are
 * `new LocalStoragePort()` / `new BrowserFilePort()`, and the swap must not
 * require editing them. What is constructed here is the native adapter:
 * app-directory storage and the OS share sheet.
 *
 * Only `apps/mobile` builds resolve this file; the web and static builds
 * keep the browser adapters.
 */
import type { FilePort } from '../ports/FilePort';
import type { StoragePort } from '../ports/StoragePort';
import { capacitorBridge } from './bridge';
import { NativeFilePort } from './NativeFilePort';
import { NativeStoragePort } from './NativeStoragePort';
import { installNativeShell } from './shell';

export class LocalStoragePort extends NativeStoragePort implements StoragePort {
  constructor() {
    super(capacitorBridge());
  }
}

export class BrowserFilePort extends NativeFilePort implements FilePort {
  constructor() {
    super(capacitorBridge());
  }
}

/**
 * The shell chrome (status bar colour, no overlay) is installed when this
 * module is first evaluated: the app imports it at startup through
 * `projectStore`, before React mounts, and this is the one module the mobile
 * build is guaranteed to load. Doing it here keeps `src/` untouched, which is
 * the whole point of the adapter swap.
 */
installNativeShell(capacitorBridge());
