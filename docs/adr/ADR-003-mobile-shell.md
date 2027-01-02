# ADR-003, Mobile shell: Capacitor around the static build, Android first

- **Status:** Accepted (Phase 6 of `plan-mobile.md`, Android first; iOS project not generated yet)
- **Date:** 2027-01-02
- **Supersedes nothing.** Builds on ADR-001 (Capacitor around the existing SPA) and ADR-002 (monorepo with a platform-free core).
- **Numbering note:** `plan-mobile.md` §2 labels the *native export plugin* decision ADR-003 too. This file is the shell decision; the encoder plugin still owes its own ADR with its benchmark (Phase 5).

## Context

Phase 6 of `plan-mobile.md` asks for the native shells: a Capacitor project
checked in, the plugins a real export flow needs, native adapters behind the
existing ports, and a CI build. ADR-001 already chose Capacitor; this ADR
records how the shell is wired and the one constraint that decides which iOS
versions the app can support.

## Decision

### 1. One SPA, two builds, one shell

The shell wraps the existing Vite SPA. There is no second UI, no second
renderer, and no native code that draws anything.

- `npm run build:static` is unchanged: `tsc --noEmit && vite build --mode static
  --outDir dist-static`. It produces the PWA build, including the manifest and
  icons (below).
- `npm run build:mobile` runs the same Vite config in `--mode mobile`, writing
  `dist-mobile`. The only differences from the static build are (a) the
  `@qvg/platform/web` specifier resolves to the native adapters and (b) the
  proxy base is empty (`.env.mobile`), because a WebView has no `/api/proxy`
  function to answer it.
- `apps/mobile/capacitor.config.ts` sets `webDir: '../../dist-mobile'`, so
  `npm run mobile:sync` copies that build into the checked-in Android project.

**Why a second build and not `dist-static` directly.** The adapter swap has to
happen at bundle time: `src/projectStore.ts` imports `LocalStoragePort` and
`BrowserFilePort` from `@qvg/platform/web`, and `src/` is owned by another
branch this phase must not touch. A Vite alias in `--mode mobile`
(`vite.config.ts` → `packages/platform/src/native/compat.ts`) swaps the two
adapters without editing a single line of app code. The alternative, editing
`src/` to read a platform switch, was rejected because it changes shared app
code and collides with the per-word styling branch. If `src/` later grows a
proper adapter injection point, `compat.ts` can be deleted and the shell can
consume `dist-static` unchanged.

`compat.ts` also installs the shell chrome (status bar) on import, since it is
the one module the mobile build is guaranteed to evaluate before React mounts.

Because the alias replaces the **whole** `@qvg/platform/web` module, `compat.ts`
re-exports every other name that module exports (HTTP, audio, fonts, haptics)
from the web implementations: only storage and files have native adapters, and
a future import of one of the others must resolve to a working adapter rather
than to `undefined`. `compat.test.ts` asserts the two export surfaces are
identical, so they cannot drift silently.

### 2. Plugins: Filesystem, Share, StatusBar, and the platform wake lock

| Need | Choice | Why |
|---|---|---|
| Persistent storage | `@capacitor/filesystem` 8.1.7, `Directory.Data` | WebView `localStorage` is cleared with app data and is not part of the app's backup; project files belong in the app directory. One file per key. |
| Saving / sharing the export | `@capacitor/share` 8.0.4 | An app has no download folder. The encoded file is written to `Directory.Cache` and handed to the OS share sheet. |
| Status bar and safe area | `@capacitor/status-bar` 8.0.6 | Overlay off, text colour follows the app's `data-theme`. |
| Keep the screen awake during export | **W3C Screen Wake Lock** (`navigator.wakeLock`) | `@capacitor/keep-awake` is not resolvable: `npm view @capacitor/keep-awake` returns 404 (measured 2027-01-02). Android WebView and iOS Safari 16.4+ implement the standard API, and it degrades to a no-op when refused. |

Capacitor is pinned to **8.7.2**, not 9.x: `@capacitor/cli@9` declares
`engines.node >= 24`, while this repo and its CI pin Node 22. Upgrading the
shell's CLI means upgrading the repo's Node version first, a separate change.

### 3. Everything native goes through the ports

`packages/platform/src/native/` contains `NativeStoragePort`, `NativeFilePort`,
`NativeExportEngine`, `ScreenWakeLock`, `NativeStatusBar`, and `bridge.ts`, the
only module that imports a Capacitor plugin. The port interfaces in
`packages/platform/src/ports/` are untouched; components never import from
`native/`. The adapters take a `NativeBridge`, which is why they are unit-tested
in Node against an in-memory fake (`fakeBridge.ts`) rather than only on a device.

`NativeExportEngine` wraps an engine and adds the screen wake lock around
`export()`. **It is not wired into the shipped app yet**: `src/App.tsx` calls
`src/export/webcodecs.ts` directly and constructs no `ExportEngine`, so the
wrapper does not run on device today. It is the seam Phase 5's `QvgExport`
plugs into, and it is unit-tested so that wiring it is a two-line change.
**It keeps the wrapped engine's `id`**, it is never `'native'`: the hardware
encoder does not exist yet and the UI shows that id to the user, so claiming
`'native'` would misreport which encoder produced the file.

**What actually runs on a device today:** storage (`NativeStoragePort`), the
file port (`NativeFilePort`) and the status bar (`NativeStatusBar`, installed
by `compat.ts`). Nothing else.

### 4. The hard constraint: WebView codecs decide the iOS floor

The web export path is WebCodecs (`src/export/webcodecs.ts`). What a WebView
supports decides whether that path can produce a video with sound:

| API | Chrome / Android WebView | Safari / iOS WKWebView |
|---|---|---|
| `VideoEncoder` | 94 | **16.4** |
| `AudioEncoder` | 94 | **26** |

(Source: MDN browser-compat-data, `api/VideoEncoder.json` and
`api/AudioEncoder.json`, read 2027-01-02.)

Android is fine from WebView 94, and `minSdkVersion` 24 with an updated
Android System WebView is the practical floor there.

iOS is not: on 16.4 through 25.x the WebView has `VideoEncoder` but no
`AudioEncoder`, so the app's own code takes the silent path ,
`src/export/webcodecs.ts:43` returns container `webm` when `AudioEncoder` is
undefined, the muxer is built without an audio track (`:676-693`), and
`src/App.tsx:1048-1050` warns the user that the export has no audio track. A
Qur'an video without the recitation is not the product.

**Decision: the iOS app's minimum is iOS 26.0.** This is a product decision, not
an observation about what happens to work. Below iOS 26 the app would ship a
flow that silently produces silent video, and the correct answer is to not offer
the app rather than to offer a broken export.

Consequences, to be handled when the iOS project is generated:

- `IPHONEOS_DEPLOYMENT_TARGET = 26.0`; the App Store listing says iOS 26 or later.
- The iOS shell is **not** generated in this phase. Generating it needs macOS
  and Xcode (`npx cap add ios`), which this environment does not have.
- If a lower iOS floor is ever required, the only honest route is the Phase 5
  native `QvgExport` plugin (AVAssetWriter), not a WebView fallback.

### 5. PWA from the same build

`apps/pwa/manifest.webmanifest` plus the icon set are emitted by a small Vite
plugin (`pwaAssets()` in `vite.config.ts`) at stable paths, and the manifest /
`theme-color` / `apple-touch-icon` links are injected into `index.html` so the
hrefs follow `base` (`./` for the static build). They are not in `public/`
because the manifest's URLs are relative to the build, not to the source tree.
Icons are generated from `public/download.png` by `apps/pwa/generate-icons.py`
(committed output; the script is only needed when the logo changes).

## Verified on this machine (2027-01-02)

- `npx cap add android` generated `apps/mobile/android/` (Gradle 8.14.3, AGP
  8.13.0, `compileSdk 36`, `minSdk 24`, Java 21 source/target).
- `npx cap sync android` registers all three plugins in
  `android/capacitor.settings.gradle` and `android/app/capacitor.build.gradle`.
- `npm run build:mobile` produces `dist-mobile` (482 kB JS, 37 kB CSS, the
  manifest, the icons); the bundle contains the native adapters
  (`qvg-storage`, `setOverlaysWebView`, the share path) and no longer the web
  storage/file adapters.
- `./gradlew assembleDebug` **succeeded**: `app/build/outputs/apk/debug/app-debug.apk`,
  18.8 MB, `package="com.qhmed67.quranicvideo"`, `minSdkVersion 24`,
  `targetSdkVersion 36`, with `assets/public/index.html` and the JS/CSS chunks
  inside. This needed a JDK 21 and an Android SDK 36 installed by hand in the
  sandbox (the image ships JDK 11 and no SDK); the run is reproducible from
  `apps/mobile/android` with `ANDROID_HOME` and `JAVA_HOME` set.

## Not verified here, treat as UNKNOWN

- **The export wrapper does not run.** `NativeExportEngine` and
  `ScreenWakeLock` are tested but no app code constructs them; the phone
  exports through `src/export/webcodecs.ts` like the browser.
- **The APK has never been installed or run.** No device, no emulator. The
  full flow (choose surah → style a word → export → share) is unverified on
  Android.
- **The share sheet path is unverified.** `Share.share({ files: [...] })` with a
  `file://` uri from `Directory.Cache` is the documented contract, but the
  FileProvider handoff has not been exercised on a device.
- **`Directory.Data` storage is unverified on Android.** The unit tests cover
  the call sequence against a fake, not the filesystem.
- **The wake lock is unverified in a WebView.** `navigator.wakeLock` exists in
  Android WebView 84+ and iOS Safari 16.4+, but this app has not requested one
  on a device.
- **The CI Android job has never run** (it is added in this branch; see
  `docs/deploy.md`).
- **iOS: everything.** No project generated, no build, no simulator.

## Alternatives rejected

- **Editing `src/` to inject native adapters**, collides with the branch that
  owns the studio files, and puts platform knowledge back into app code.
- **A second app entry / second index.html**, duplicates the theme bootstrap
  and the route shell, and drifts.
- **`@capacitor/keep-awake`**, not published in the registry this repo builds
  against (404).
- **Saving to the Gallery with MediaStore now**, needs a native plugin this
  phase does not add; the share sheet covers the flow until Phase 5.
