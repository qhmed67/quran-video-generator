# Mobile shell (Capacitor), Android first

The native app is a WebView around the same SPA. Nothing in here draws,
lays out or styles anything: the renderer, timeline and styles stay in the
shared TypeScript (`src/`, `packages/`). See
`docs/adr/ADR-003-mobile-shell.md` for the decision and for what is and is
not verified.

## Layout

| Path | What it is |
|---|---|
| `capacitor.config.ts` | App id, name, `webDir` (`../../dist-mobile`), plugin config. |
| `package.json` | The Capacitor project's own dependencies, so `cap sync` registers the plugins in Gradle. |
| `android/` | The generated Android project, checked in. Customized: launcher icons, launch screens, `values/ic_launcher_background.xml`. Everything else is the Capacitor template, regenerate with `cap add android` rather than hand-editing, and re-apply those four customizations. |

Generated and ignored, never committed: `android/app/src/main/assets/public/`
(the synced web build), `android/app/src/main/assets/capacitor.config.json`,
`android/app/src/main/assets/capacitor.plugins.json`,
`android/capacitor-cordova-android-plugins/`, `android/.gradle/`,
`android/**/build/`, `android/local.properties`.

## Commands (from the repo root)

```
npm run build:mobile     # the SPA with the native adapters -> dist-mobile/
npm run mobile:sync      # build:mobile, then copy into the Android project
npm run mobile:android   # ./gradlew assembleDebug in apps/mobile/android
npm run mobile:apk       # the same command, the name the docs used first
npm run mobile:open      # open the project in Android Studio
```

Output: `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

There is no `mobile:ios` script: iOS needs macOS and Xcode to generate and
build, and the project does not exist yet.

## Requirements

- Node 22 (Capacitor 8 CLI requires >= 22; Capacitor 9 needs >= 24, which is
  why this project is on 8.x).
- **JDK 21.** AGP 8.13 refuses to run on anything older: with JDK 11 the build
  stops at `Android Gradle plugin requires Java 17 to run`.
- **Android SDK 36** (`compileSdk 36`), build-tools 36, and `ANDROID_HOME`
  pointing at it. Without it Gradle stops at `SDK location not found`.
- No Android Studio is required; the Gradle wrapper does the build.

## What the app does differently on Android

- Storage: project documents and autosaves are files under the app's
  `Directory.Data`, not `localStorage` (`NativeStoragePort`).
- Saving an export: the file is written to `Directory.Cache` and handed to the
  OS share sheet (`NativeFilePort`), there is no download folder to write to.
- Export: unchanged. `src/App.tsx` still calls `src/export/webcodecs.ts`
  directly, so the WebView's WebCodecs path is what runs on the phone.
  `NativeExportEngine` + `ScreenWakeLock` exist and are tested, but nothing
  constructs them yet: they are the seam Phase 5's native encoder plugs into.
  Do not read them as a shipped behaviour.
- Status bar: no overlay, text colour follows the app theme.

## Not verified

The APK builds, but it has never been installed or run: no device and no
emulator were available. The export → share → gallery flow is UNKNOWN until
someone runs it on a real phone. iOS is not generated at all (needs macOS).

## What actually runs on device today

Storage (`NativeStoragePort`), the file port (`NativeFilePort`) and the status
bar (`NativeStatusBar`, installed by `compat.ts`). Nothing else. The wake-lock
export wrapper is not constructed by any app code yet.
