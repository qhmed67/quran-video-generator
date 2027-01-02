# Phase 1 Audit — Safety Net for Mobile Roadmap

- **Date:** 2026-11-19; numbers and module map re-measured 2027-01-02 at `8668b07`
- **Status:** Complete (gate: `npm run check` green, no functional diff)
- **Branch:** `chore/phase-1-audit-and-safety-net`

## Gate Status

Measured at `8668b07` on 2027-01-02, not on the date of the audit:

```bash
$ npx tsc --noEmit        # exit 0
$ npx vitest run          # 37 files, 276 tests, all passed
$ npm run test:browser    # 7 golden shots, all 0.000% changed
$ npm run test:gate       # Phase 4 style-editing gate, 9/9 checks
$ npm run build:static    # exit 0, 33 MB (32 MB data, 495 KB assets)
```

The audit itself recorded 21 unit tests in 4 files and 3 golden shots; the suite has grown
since. One step of `npm run check` is red at this commit and predates the documentation
branch: `npm run format:check` reports 17 unformatted files (`src/App.tsx`,
`src/ErrorBoundary.tsx`, `src/data/wordTiming.test.ts`, `src/export/preflightAudio.test.ts`,
`tests/gate/style-editing.mjs`, `packages/platform/src/adapters/web/Http.ts`, and eleven
under `tools/timing/`), so `npm run check` stops there. Everything else in the chain passes.

No functional changes. The audit adds only tooling, tests, and a safety net.

## Module Map

Measured at `8668b07` (2027-01-02). Numbers are `wc -l`. The style files were
re-measured on `refactor/ui-primitives` after the sheet was split, and
`chore/dead-code-and-package-stubs` removed two unused components
(`ResponsiveLayout.tsx`, `UndoRedoBar.tsx`) and three empty package stubs, so the
`src/` and `packages/` totals above are from `8668b07`.

```
src/                              the Vite SPA
  App.tsx                         1779   the studio shell
  Landing.tsx                      203
  ErrorBoundary.tsx                 47
  main.tsx                          53
  projectStore.ts                  151   useProjectStore (over @qvg/platform)
  index.css                          5   entry: imports the five style modules, in cascade order
  styles/                                hand-written CSS on design tokens, no framework
    tokens.css                     133   tokens, font faces, dark theme
    base.css                        88   reset and element defaults
    primitives.css                  15   entry: imports the primitive parts in order
    primitives/                          motifs, utilities, badge, button, field, range,
                                         switch, segmented, notice (33-125 lines each)
    landing.css                    317
    studio.css                      17   entry: imports the studio parts in order
    studio/                              shell, layout, stage, transport, modal, chrome,
                                         responsive, motion, inspector, annotation
                                         (32-295 lines each)
  data/
    resolver.ts                    397   bundled timings, then QF; word-timing probe
    sources.ts                     129   QF / mp3quran HTTP client
    timelineBuilder.ts             294   CaptionTimeline construction + validation
    localTimings.ts                 83   bundled chapter files from public/data/reciters
    types.ts                       153
  render/
    renderFrame.ts                1166   the shared draw routine
    layout.ts                      469   RTL layout + tokenizing helpers
    layoutIndex.ts                 214   word rects for hit-testing
    renderCaches.ts                372
    styleRules.ts                  197   per-word style resolution
    wordStyleProps.ts              193   the extensibility registry
    Inspector.tsx                  279
    EffectControls.tsx             263
    AnnotationEditor.tsx           347
    OverlayCanvas.tsx              166
    useStyleEditing.ts             197
    usePreviewPointer.ts           309
    usePreviewKeyboard.ts           94
    usePreviewListeners.ts          68
    previewPointerHelpers.ts        70
    previewSelection.ts             31
    rangeHandles.ts                120
    undoShortcuts.ts                84
    layoutFrame.ts                  93
    colorValue.ts                   98
    background.ts                   70
    fonts.ts                        81
  export/
    webcodecs.ts                   790   WebCodecs VideoEncoder/AudioEncoder + muxers
    exporter.ts                     48   exportClip facade
  audio/
    engine.ts                      108   HTMLAudioElement clock
  components/
    studioControls.tsx             471
    CropModal.tsx                  355
    icons.tsx                      125
  lib/
    theme.ts                        25

packages/
  core/src/                        pure TS, no DOM: index 79, timeline 57, time 41,
                                   text 43, style 160, project 107, history 147,
                                   migrations 99, validate 145, annotation 54,
                                   canvas 20, fonts 13
  platform/src/                    ports (AudioPort, Clock, ExportEngine, FilePort,
                                   FontLoader, HapticsPort, HttpPort, StoragePort),
                                   adapters/web/*, projectStore.ts 239, index.ts 44

api/                               oauth-token.ts 26, proxy.ts 89, lib/token.ts 39
tools/timing/                      ingest 304, ingest-quran-align 485, guard 178,
                                   score 318, report 95, resolve-audio 382,
                                   derive-ayat-timing 278, normalize 162, schema 218,
                                   zip 77, plus tests and the Python helpers
                                   check-boundary.py / slice-ayahs.py
tests/                             golden/ (7 baselines + run.mjs), gate/style-editing.mjs
                                   (Phase 4 gate), layout/ (centring, safe-area),
                                   fixtures/ (recorded QF payloads), probes and bench
```

**Total source:** 26,482 lines across `src/`, `packages/`, `api/`, `tools/` and `tests/`
(`.ts`, `.tsx`, `.mjs`, `.py`, `.css`); `src/` alone is 16,227 and `packages/` 2,839.

## Import Map

The tables in this section are the audit's 2026-11-19 findings, kept as the record of what
the extraction had to fix. The Phase 2 section at the end of this file records what shipped.

### Layering violations (to be fixed in Phase 2)

| File | Imports | Issue | Fix in Phase 2 |
|------|---------|-------|----------------|
| `src/data/timelineBuilder.ts` | `import { countArabicLetters, displayWordText, isStandaloneToken } from '../render/layout'` | Data → render direction (tokenizer belongs in core) | Move text helpers to `src/core/text.ts` |
| `src/render/renderFrame.ts` | `import { defaultBounds } from './bounds.ts'` | Render depends on layout helper (bounds are UI) | Move `defaultBounds` to `src/lib/bounds.ts` |
| `src/data/sources.ts` | `import { proxiedFetch } from '../api/proxy.ts'` | Data depends on API layer (CORS proxy) | Keep as-is (data → API is intentional) |
| `src/render/fonts.ts` | `import { loadFont } from '../lib/fonts.ts'` | Render depends on lib (font loading is shared) | OK (render is platform-specific, lib is helper) |

### Platform boundary touches

| File | Touches | Location | Count |
|------|---------|----------|-------|
| `src/App.tsx` | `document.documentElement`, `localStorage` | Theme toggling | 2 |
| `src/lib/theme.ts` | `document.documentElement`, `localStorage` | Theme management | 2 |
| `src/export/webcodecs.ts` | `window`, `document` | `OffscreenCanvas`, `requestAnimationFrame` | 3 |
| `src/render/renderFrame.ts` | `document` (via `OffscreenCanvas`) | Canvas rendering | 1 |
| `src/audio/engine.ts` | `window` | `HTMLAudioElement` | 1 |
| `src/api/proxy.ts` | `window.fetch` | Fetch wrapper | 1 |
| `src/data/sources.ts` | `window.fetch` | Quran Foundation API | 1 |
| `src/data/timelineBuilder.ts` | `window.fetch` | Quran Foundation API (via resolver) | 1 |

**Note:** Every `window`/`document` touch now sits behind a port. `@qvg/platform` owns
`StoragePort`, `FilePort`, `AudioPort`, `FontLoader`, `HapticsPort`, `HttpPort`, `Clock` and
`ExportEngine` (`packages/platform/src/ports/`), with web adapters in
`packages/platform/src/adapters/web/`. `packages/core` is pure, and the oxlint overrides in
`.oxlintrc.json` fail the lint if it imports `@qvg/*` or touches
`window`/`document`/`fetch`/`localStorage`/`navigator`.

## File Sizes & Complexity

Measured at `8668b07`. Cyclomatic complexity was not re-measured; the column that used to
hold estimates is gone rather than left stale.

| File | Lines | State |
|------|-------|-------|
| `src/styles/studio/responsive.css` | 295 | largest style module; the sheet is split so no CSS file is over 300 lines |
| `src/styles/studio/inspector.css` | 294 | |
| `src/App.tsx` | 1779 | large, still the shell |
| `src/render/renderFrame.ts` | 1166 | large; partially split (layoutFrame, renderCaches) |
| `src/export/webcodecs.ts` | 790 | encoder, muxer, MP3 slicing |
| `src/components/studioControls.tsx` | 471 | |
| `src/render/layout.ts` | 469 | |
| `src/data/resolver.ts` | 397 | |
| `src/render/renderCaches.ts` | 372 | |
| `src/data/timelineBuilder.ts` | 294 | |
| `src/render/usePreviewPointer.ts` | 309 | |

**Dead code identified (not used):**
- `THEME_COLOR` (constant, never referenced)
- `secondsToMs` / `msToSeconds` (duplicate of `lib/time.ts` functions)
- `WindowCompare` (comparison utility, never used)
- `seekTo` (audio seek, never called)
- `InfoIcon` (SVG icon, not used)
- `AYAH_END_MARKER` (constant, used but could be in layout)
- `ornateAyahMarker` (helper, used once)
- `HighlightMode` (enum, not used)
- `defaultBackground` (function, never called)
- `QfChapterTimestamp` (type alias, not used)
- `VerseTimingSeconds` (type alias, not used)
- `drawGradientBackground` (duplicate of background.ts function)
- `CropRect` (type, not used)

**Total dead symbols:** ~15 (some may be used internally, but none are exported).

## Duplicated Logic

| Module | Duplication | Fix in Phase 2 |
|--------|-------------|----------------|
| `lib/time.ts` vs dead `secondsToMs` / `msToSeconds` | Duplicate time conversion | Remove dead symbols |
| `render/background.ts` vs dead `drawGradientBackground` | Duplicate gradient drawing | Remove dead symbols |
| `render/layout.ts` vs `src/data/timelineBuilder.ts` | `countArabicLetters` is used in both | Move to `core/text.ts` (see import map) |

## Safety Net Tests

### 1. Unit Tests (276 tests in 37 files, re-measured 2027-01-02)

`npx vitest run` → 37 files, 276 tests, all passing. The audit started from 21 tests in 4
files; the suite now covers:

- `packages/core/src/`: time units, text/tokenizing, style resolution, project model,
  history, migrations, validation, annotations
- `packages/platform/src/projectStore.test.ts`: autosave, import/export, filename helpers
- `src/data/`: resolver (including the catalog-failure path), timeline builder, text
  integrity, word timing, rejected ayahs
- `src/render/`: layout index, range handles, style rules, word-style props, undo
  shortcuts, inspector, overlay canvas, annotation editor, responsive layout, pointer hook
- `src/export/`: container choice, export guard, audio preflight
- `tests/layout/`: centring and safe area
- `tools/timing/`: guard, both ingests, derivation, scoring, report, audio resolution, zip
- `api/proxy.test.ts`: the proxy whitelist and its error path

**Coverage:** the engine packages, the data layer, the renderer's pure helpers and the timing
tooling. The UI is covered by the golden shots and the Phase 4 gate, not by unit tests.

### 2. Golden-Image Tests (7 shots)

| Shot | Timestamp | Description |
|------|-----------|-------------|
| `mid-word-glow` | 7.9s | word highlight with glow |
| `fade-in` | 7.95s | fade-in animation |
| `gap-between-words` | 8.3s | gap between word segments |
| `word-rule-override` | 7.9s | a per-ayah rule overrides the global rule (resolver precedence reaches paint) |
| `single-word-ayah` | 2.5s | a one-word ayah is centred at the right size |
| `longest-verse-282` | 30s | the longest verse wraps without overflow |
| `marker-at-line-end` | 3.2s | the ayah marker rides the last word at a line end |

**Tolerance:** `changedFraction ≤ 0.5%`, `maxDiff ≤ 4`, `meanDiff ≤ 1.0`.

**Result (2027-01-02):** all 7 baselines pass at 0.000% changed.

### 3. Text Integrity Tests

- Surah 1 (Al-Fatihah) ayat 1-7
- Surah 108 (Al-Kawthar) ayat 1-3
- Surah 112 (Al-Ikhlas) ayat 1-4
- Surah 114 (Al-Nas) ayat 1-6

**Guarantee:** The Qur'anic text is never modified by any feature. Only allowed normalization: ayah-end markers (U+06DD) and Arabic text ornaments (U+FD3E/U+FD3F, U+06D6–U+06ED) are stripped before tokenising.

### 4. CI Gate

```bash
$ npm run check
> npm run typecheck && npm run lint && npm run format:check && npm run test:unit
>   && npm run test:browser && npm run test:gate && npm run build

✓ typecheck (exit 0)
✓ lint (0 errors, 29 warnings)
✗ format:check (17 files unformatted at 8668b07, pre-existing, see the note above)
✓ test:unit (37 files, 276 tests)
✓ test:browser (7 golden shots, 0.000% changed)
✓ test:gate (9/9 Phase 4 checks)
✓ build (vite build)
```

**Exit code:** non-zero at this commit, on `format:check` only.

## Tooling Stack

| Tool | Version | Purpose |
|------|---------|---------|
| TypeScript | 7.0.2 | Type checking (strict) |
| oxlint | ^1.94.0 | Linting (correctness/error, suspicious/warn, perf/warn) |
| Prettier | ^3.10.1 | Formatting |
| Vitest | ^5.1.1 | Unit tests (Node, no DOM) |
| Playwright | ^1.62.1 | Golden-image tests (Chromium) |
| Vite | ^8.2.1 | Build tool; the dev server sets the same COOP/COEP headers `vercel.json` sets in production |

**Configuration files:**
- `.oxlintrc.json` (oxlint rules)
- `.prettierrc.json` (Prettier config)
- `.prettierignore` (files to skip)
- `vitest.config.ts` (Vitest config)
- `tsconfig.json` (strict mode)

## Deviations from Plan

### ADR-001 — Mobile Strategy: Capacitor around the existing React app

- **Status:** Accepted (recorded during Phase 1)
- **Details:** When the audit was written the working copy also held an untracked Android
  Studio / Gradle template (`app/`, `build.gradle.kts`, `gradlew`, `settings.gradle.kts`, an
  untouched Compose scaffold whose `MainActivity.kt` renders "Hello Android!"). **It is not
  part of the repository at `8668b07`:** there is no `app/` directory and no Gradle file in
  the tree. If it reappears it is debris for Phase 6, not a Kotlin renderer, and not
  something this plan authored.

### ADR-002 — Monorepo with a platform-free core

- **Status:** Executed in Phase 2. `packages/core` and `packages/platform` carry the shared
  engine. `packages/data`, `packages/render` and `packages/ui` were workspace stubs
  (`package.json` only, no sources, nothing importing them); `chore/dead-code-and-package-stubs`
  deleted all three together with their Vite aliases and `tsconfig` paths rather than leave
  wiring that points at a target which does not exist. Splitting `src/render` and `src/data`
  into those packages is still open, and is a refactor rather than a chore.
- **Where the code lives now:** `@qvg/core` (timeline, time, text, style, project, history,
  migrations, validate, annotation) and `@qvg/platform` (ports + `adapters/web/*` +
  `projectStore`). The SPA is still in `src/` (the plan's `apps/web` move has not happened) and
  imports the packages through the Vite aliases in `vite.config.ts` and the `paths` in
  `tsconfig.json`.
- **Boundaries:** oxlint overrides in `.oxlintrc.json` reject `@qvg/*` imports and DOM globals
  in `packages/core`, and reject `@qvg/platform` imports from the data and render layers.
- **Partly done:** `apps/` exists now: `apps/mobile` is the Capacitor shell (its own
  `package.json`, `capacitor.config.ts` and the generated `android/` project) and `apps/pwa`
  holds the web app manifest and its icon sources. There is still no `apps/web`, so "only
  `apps/*` wires adapters to ports" is enforced for the shell but not for the SPA, whose
  adapters are still constructed in `src/projectStore.ts` (swapped at build time in
  `--mode mobile`, see `docs/adr/ADR-003-mobile-shell.md`).

## Phase 2 — Shipped

The checklist that used to sit here ("Next", every box unchecked) has been executed. Each
item below exists in the tree at `8668b07`.

- npm workspaces: `package.json` declares `"workspaces": ["packages/*", "apps/*"]`;
  `@qvg/core` and `@qvg/platform` carry sources.
- Ports in `packages/platform/src/ports/`: `StoragePort`, `FilePort`, `ExportEngine`,
  `AudioPort`, `HttpPort`, `HapticsPort`, `FontLoader`, `Clock`.
- Web adapters in `packages/platform/src/adapters/web/`: `Audio`, `File`, `Fonts`, `Haptics`,
  `Http`, `Storage` (`LocalStoragePort`, the IndexedDB port sketched in the plan was
  dropped, see `docs/CHANGELOG-dev.md`).
- `renderFrame(canvas: CanvasLike, opts)` takes `OffscreenCanvas | HTMLCanvasElement`; fonts
  arrive through `FontLoader`.
- Boundary rules in `.oxlintrc.json`, run by `npm run lint`.
- Tests and golden shots unchanged in intent: 276 unit tests, 7 golden shots, the Phase 4
  gate.

**Still open from the plan:** the `packages/data` and `packages/render` split has not been
done (their empty stubs were removed rather than left as broken wiring); `apps/web` does not exist and `apps/mobile` is the Capacitor shell only (no
native renderer); `src/App.tsx` (1779),
`src/render/renderFrame.ts` (1166) and `src/export/webcodecs.ts` (790) are above the
~300-line guideline.

## Summary

Phase 1 is complete. The safety net is in place:
- **Tooling:** oxlint, Prettier, Vitest, Playwright, CI workflow.
- **Tests:** 276 unit tests in 37 files, 7 golden-image shots, the Phase 4 style gate.
- **Fixtures:** recorded QF payloads (reciters, chapter recitation, Uthmani texts, translations).
- **Gate:** `npm run check`, see the note at the top about `format:check` at this commit.

The audit documents the module map, import layering, dead code, and deviations from the plan.
Phase 2 has since shipped (see above).
