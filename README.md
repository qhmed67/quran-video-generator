# Quranic Video Generator

Client-side web app that generates short-form vertical (9:16), square (1:1) or 4:5
videos combining a nature background, official Quranic recitation, and
word-synchronized Uthmani captions. Everything runs in the browser; there is no
backend at runtime.

The mobile route is a Capacitor shell around this same app (ADR-001,
`docs/adr/ADR-001-mobile-strategy-capacitor.md`). No Kotlin or Swift renderer is
written by hand, and the shell itself is not built yet. Per-phase status is in
`docs/plan-mobile.md`.

## Stack

- Vite + React + TypeScript SPA. The shared engine lives in two workspace
  packages: `@qvg/core` (timeline, time units, project model, styles, history,
  migrations, validation) and `@qvg/platform` (port interfaces + web adapters).
  The SPA itself is still `src/`; splitting `src/render` and `src/data` into
  packages is open work, and the empty stubs that used to sit there were removed
  rather than left pointing at a target that did not exist
- Export: WebCodecs `VideoEncoder`/`AudioEncoder` muxed by `mp4-muxer` (H.264/AAC
  MP4) or `webm-muxer` (VP9/AV1 + Opus WebM) in `src/export/webcodecs.ts`. No
  MediaRecorder, no ffmpeg.wasm; the export runs entirely in the page
- Vercel: static hosting + two serverless functions (`api/oauth-token.ts`,
  `api/proxy.ts`). `npm run build:static` builds a copy that needs no server at
  all (`docs/deploy.md`)
- No backend of its own: the Vercel deployment carries those two thin functions
  and the static build needs none. No GPU, no ASR. Timing and text come from
  pre-verified sources bundled under `public/data/reciters/`, and at runtime the
  browser talks to `api.quran.com` and the mp3quran CDN, directly or through
  `/api/proxy`

## Quick start

```bash
npm install
npm run dev
```

The dev server injects COOP/COEP headers and a local `/api/proxy` middleware so
everything works without Vercel.

Production:

```bash
npm run build      # typechecks (tsc --noEmit), then vite build
npm run typecheck
```

## Environment (Vercel)

Set in the Vercel project dashboard:

| Variable | Purpose |
|---|---|
| `QF_CLIENT_ID` | Quran Foundation app client id |
| `QF_CLIENT_SECRET` | Quran Foundation app client secret (never sent to the browser) |
| `QF_TOKEN_ENDPOINT` | OAuth token endpoint (defaults to `https://oauth2.quran.foundation/oauth2/token`) |
| `QF_API_BASE` | API host used by the proxy (defaults to `https://apis.quran.foundation`) |
| `VITE_QF_API_BASE` | API base incl. path used by the client (defaults to `https://apis.quran.foundation/content/api/v4`) |

QF credentials are per-environment. The **Prelive** (test) environment has a separate
Client ID/Secret and only seeds some surahs (e.g. chapters 1–2); use the **Production**
tab's credentials for all 114 surahs. For Prelive set:

- `QF_TOKEN_ENDPOINT=https://prelive-oauth2.quran.foundation/oauth2/token`
- `QF_API_BASE=https://apis-prelive.quran.foundation`
- `VITE_QF_API_BASE=https://apis-prelive.quran.foundation/content/api/v4`

For the twelve bundled reciters the audio is hotlinked from the provider URL recorded in
each manifest (mp3quran CDN) and the timing comes from the bundled chapter files under
`public/data/reciters/`: one reciter carries measured word timing, the other eleven render
ayah-level (`docs/reciters.md`). Live QF catalog reciters are fetched at runtime from the
QF v4 `chapter_recitations` endpoint, which returns per-surah audio with verse and word
segments. A range with no timing source at all resolves to `no-word-timing`; the
resolver never invents estimated windows.

## Fonts

Both faces are self-hosted; nothing is fetched from a font CDN at runtime, so the app
renders text with no network and no visitor IP goes to a third party.

- **UI:** IBM Plex Sans Arabic, weights 400/500/600, woff2 subsets (arabic, latin,
  latin-ext) in `public/fonts/ibm-plex-sans-arabic-*.woff2`, declared in
  `src/styles/tokens.css` and preloaded from `index.html`. Licensed under the SIL Open
  Font License 1.1; the licence text is `public/fonts/OFL-IBM-Plex.txt`.
- **Mushaf:** KFGQPC HAFS Uthmanic Script at
  `public/fonts/KFGQPC-Uthmanic-HAFS.otf`, referenced from `src/styles/tokens.css`. The
  renderer falls back to `me_quran` / `Scheherazade New` / serif if it is absent.

## Credits and data licences

- **Quran data provided by Quran Foundation.** The text, the surah and reciter catalog
  and the word segments come from the Quran Foundation APIs
  (<https://quran.foundation>), under their Developer Terms. That sentence is also shown
  in the app, in the landing page footer.
- **Word timings:** derived from `cpfair/quran-align` (Collin Fair), CC-BY-4.0. The
  licence URL, the attribution and the statement of changes are in
  `public/data/reciters/LICENSE-NOTES.md`. One reciter (`muhammad-al-luhaidan`) uses a
  CC0-1.0 dataset instead.
- **Audio:** streamed from the mp3quran CDN; no audio is bundled.
- **Fonts:** IBM Plex Sans Arabic (SIL OFL 1.1, `public/fonts/OFL-IBM-Plex.txt`) and the
  KFGQPC Uthmanic HAFS font, whose licensing status is being confirmed for release
  (`docs/plan-mobile.md`, Phase 7).

## Layout

```
api/            Vercel serverless functions (OAuth token + CORS proxy)
packages/
  core/         pure TypeScript: timeline, time units, project model, styles,
                history, migrations, validation (no DOM, no React)
  platform/     port interfaces + web adapters (audio, file, fonts, haptics,
                http, storage) and the project store
  data/         workspace stub (package.json only, no sources yet)
  render/       workspace stub (package.json only, no sources yet)
  ui/           workspace stub (package.json only, no sources yet)
src/            the Vite SPA
  App.tsx       the studio shell (1779 lines)
  Landing.tsx   the landing page
  data/         bundled local timings, QF catalog client, resolver, timeline builder
  render/       renderFrame, RTL layout, layout index, inspector, overlay canvas,
                annotations, range handles, undo/redo bar
  export/       WebCodecs exporter (webcodecs.ts) + exportClip facade (exporter.ts)
  audio/        audio engine (HTMLAudioElement clock)
  components/   crop modal, studio controls, icons
  lib/          theme (localStorage)
public/data/reciters/  index.json + per-reciter manifests and 114 chapter files each
tools/timing/   ingest, scoring, boundary and audio-duration checks
tests/          vitest fixtures, golden-image harness, Phase 4 style gate, probes
docs/           architecture, audit, plan-mobile, timing, reciters, deploy, ADRs
```

See `docs/architecture.md` for the design, and `docs/plan-mobile.md` plus
`docs/adr/ADR-001-mobile-strategy-capacitor.md` for the mobile route.