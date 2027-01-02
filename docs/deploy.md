# Deploying the app as a static site

The app is a single-page bundle plus the bundled reciter timings under
`public/data/`. Nothing in it needs a server at runtime.

## Build

```
npm run build:static
```

Output: `dist-static/`. Two environment values change the build:

- `VITE_BASE=./` makes every asset and data URL relative, so the app runs
  from a subpath (a Cloudflare Pages project URL such as
  `https://<project>.pages.dev`) and not only from a domain root.
- `VITE_PROXY_BASE=` (empty) drops the `/api/proxy` prefix. On a static host
  there is no proxy function to answer it, so the browser calls the upstream
  APIs directly. Both are public and send `access-control-allow-origin: *`
  (measured 2027-01-01 on `api.quran.com` and `cdn.mp3quran.net`).

Measured output of the static build: 35 MB total, of which 34 MB is
`data/` (bundled timings) and 504 KB is `assets/` (JS + CSS).

## What the static build does not have

- `api/proxy.ts` and `api/oauth-token.ts` are Vercel functions. They exist to
  attach Quran Foundation credentials server-side and to work around CORS.
  Neither is needed for the public route the app uses by default
  (`api.quran.com`, no key). A deployment that wants the authenticated
  `apis.quran.foundation` host still needs a proxy and therefore a server.
- No secret is read at build time or runtime on the static path. `QF_CLIENT_ID`
  and `QF_CLIENT_SECRET` are read only by the two server functions.

## Headers

`public/_headers` is copied into the build root and read by Cloudflare Pages:

- `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy` on every response.
- `assets/*` immutable for a year (hashed filenames), `data/*` for an hour
  (filenames carry no hash), the shell revalidates on every load.

`Cross-Origin-Embedder-Policy` is deliberately not set: nothing in the app
uses `SharedArrayBuffer` or `crossOriginIsolated`, and requiring CORP would
block the cross-origin audio and font responses the page depends on.

## Mobile (Android) build path

The Android app is a Capacitor WebView around this same SPA, no second UI and
no second renderer (ADR-001, ADR-003). It does **not** consume `dist-static`:
the shell needs the native adapters, which are swapped in at bundle time.

```
npm ci
npm run build:mobile     # same Vite config, --mode mobile -> dist-mobile/
npm run mobile:sync      # cap sync android: copies dist-mobile into the project
npm run mobile:apk       # apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

- `npm run build:static` is untouched and still produces the PWA build in
  `dist-static/` (the manifest and icon set are part of it).
- `--mode mobile` differs from `--mode static` in two ways: `@qvg/platform/web`
  resolves to `packages/platform/src/native/compat.ts` (app-directory storage,
  OS share sheet instead of `localStorage` and a download anchor), and
  `.env.mobile` sets `VITE_PROXY_BASE=` empty, because a WebView has no
  `/api/proxy` function. Asset URLs stay absolute (`base: '/'`), since the
  WebView serves the bundle from its own origin root.
- Requirements: Node 22, **JDK 21** (AGP 8.13 refuses JDK 11), **Android SDK 36**
  with `ANDROID_HOME` set. `npm run mobile:sync` and `mobile:apk` need both; the
  static and web builds need neither.
- CI job `android-debug-apk` in `.github/workflows/ci.yml` runs the same three
  steps and uploads the APK. It has not been executed yet (added 2027-01-02).

Measured on 2027-01-02 in a Linux sandbox with JDK 21 and SDK 36 installed by
hand: `assembleDebug` succeeded, `app-debug.apk` 18.8 MB, `minSdk 24`,
`targetSdk 36`, package `com.qhmed67.quranicvideo`, with the web bundle inside
`assets/public/`. **The APK has never been installed or run**, no device or
emulator was available, so the export and share flow on a phone is UNKNOWN.

iOS is not generated: it needs macOS and Xcode. The iOS minimum is 26.0 by
decision (ADR-003), because below iOS 26 a WebView export is silent video.
