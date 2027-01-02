/**
 * Public API of `@qvg/platform/native`, the Capacitor adapters.
 *
 * Imported only by `apps/mobile` (the shell entry) and by the build-time
 * adapter swap in `compat.ts`. Components never import from here: they take
 * the port interfaces from `@qvg/platform`.
 */
export { capacitorBridge } from './bridge';
export type { NativeBridge, WakeLockApiLike, WakeLockSentinelLike } from './bridge';
export { ScreenWakeLock } from './keepAwake';
export type { ReleaseWakeLock } from './keepAwake';
export { NativeExportEngine } from './NativeExportEngine';
export { NativeFilePort, safeFileName, toBase64 } from './NativeFilePort';
export { NativeStoragePort } from './NativeStoragePort';
export { installNativeShell } from './shell';
export { NativeStatusBar } from './statusBar';
export type { ShellTheme } from './statusBar';
