import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor shell for the Android/iOS apps (ADR-001, ADR-003).
 *
 * The WebView loads the same SPA as the browser. `webDir` points at the
 * mobile build: the same source and the same Vite config as
 * `npm run build:static`, built with `--mode mobile` so
 * `@qvg/platform/web` resolves to the native adapters
 * (`packages/platform/src/native/compat.ts`). `npm run build:static` itself
 * is untouched and still produces the PWA build in `dist-static/`.
 *
 * `appId` is the Play Store / App Store identity. Changing it after a release
 * creates a second app, so it is fixed here on purpose.
 */
const config: CapacitorConfig = {
  appId: 'com.qhmed67.quranicvideo',
  appName: 'Quranic Video',
  webDir: '../../dist-mobile',
  backgroundColor: '#171c1a',
  android: {
    backgroundColor: '#171c1a',
    // The app talks to the Quran Foundation API over https only; a plaintext
    // origin would be a downgrade the export path does not need.
    allowMixedContent: false,
    // Debug builds only: `npm run mobile:apk` is a debug build, and the
    // WebView inspector is how a real device gets debugged.
    webContentsDebuggingEnabled: true,
  },
  ios: {
    backgroundColor: '#171c1a',
    // The studio draws its own safe-area insets; the shell must not add a
    // second inset on top of them.
    contentInset: 'never',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DEFAULT',
    },
  },
};

export default config;
