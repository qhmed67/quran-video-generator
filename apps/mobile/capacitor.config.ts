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
/**
 * A release build is the only thing that turns the WebView inspector off, and
 * nothing turns it on by default in a release: the flag is derived from the
 * build, never hardcoded true.
 */
const releaseBuild = process.env.QVG_RELEASE === '1' || process.env.NODE_ENV === 'production';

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
    // Debug builds only. `npm run mobile:apk` and `mobile:sync` leave this on so
    // a real device can be inspected; a release build sets QVG_RELEASE=1 (see
    // `mobile:sync:release`) and the WebView inspector is compiled out.
    webContentsDebuggingEnabled: !releaseBuild,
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
