# Contributing

Two rules are not negotiable.

1. No local models and no local inference. Timing comes from published data and
   public APIs only. Do not add a model runtime, do not download weights, and do
   not run anything on a machine to guess at timings.
2. The canonical Qur'an text is never edited to match a timing file. If a timing
   file disagrees with the text, the timing file is wrong.

## The stack

React 19 and Vite, a single-page app with no server at runtime. The code is a
workspace of five packages under `packages/` (`core`, `data`, `platform`,
`render`, `ui`) consumed as TypeScript source, so there is no per-package build
step. Export is WebCodecs, in the browser. Node 22 is what CI pins; use 22
locally too.

## Commands

```
npm ci                 # install (CI uses this, not npm install)
npm run dev            # dev server
npm run build          # typecheck + production build to dist/
npm run build:static   # static build for a plain file host, to dist-static/
npm run check          # typecheck, lint, format, unit, golden, gate, build
npm run test:unit      # vitest
npm run test:browser   # golden shots (Playwright, install the browser first)
npm run test:gate      # style-editing gate
npm run timing:verify-audio   # bundled reciters: HTTP 200 and duration match
```

The golden shots and the gate need Chromium: `npx playwright install --with-deps
chromium`. The audio check needs `ffmpeg` and `ffprobe` on the path.

Two scripts are deliberately **not** in CI, and their absence is a decision
rather than an oversight:

- `npm run test:catalog-live` talks to the live Quran Foundation API, so it needs
  credentials, a network and a live service; a red run would say nothing about
  the commit. Run it before a release, by hand.
- `npm run test:export-container` drives a real WebCodecs encode and mux, which
  is minutes of CPU and needs a browser with the codecs. Too slow and too
  machine-dependent for every push; run it when touching `src/export/` or the
  muxer, and before a release.

## Data pipeline

The bundled timings live in `public/data/reciters/`: an `index.json` listing the
reciters and their granularity, then one directory per reciter with one file per
surah under `chapter/`. The tools that produce them are in `tools/timing/`:
ingest a source, derive what has to be derived, then report and score. Every
reciter in the index is in one of three states, and the state is data, not a
comment: measured word timing, derived word timing with its measured error, or
no word timing with the reason recorded.

Changing the data means regenerating those files, not editing them by hand, and
the duration check has to stay honest: a reciter whose timing comes from a
different recording than the audio served is exempt, and the check says so in
its output instead of passing quietly.

## Static hosting

`npm run build:static` produces `dist-static/` for a host that serves files and
nothing else. The flags live in `.env.static`: `VITE_BASE=./` keeps every asset
and data URL relative so the app works from a subpath, and `VITE_PROXY_BASE=`
empty makes the browser call the public APIs directly. `public/_headers` carries
the cache and security headers for Cloudflare Pages. `docs/deploy.md` has the
measured sizes and what the static build does not have.

## Branches

The convention is one branch per change, named for what it does: `fix/<topic>`,
`feat/<topic>`, `docs/<topic>`. One concern per branch, small enough that the
whole diff can be read in one sitting. Older history also uses `feature/`,
`chore/`, `perf/` and `phase3/`; those are not wrong, just older.

This is a convention, not something the repository enforces. Branch protection
is not verifiable from here, so do not rely on the remote to stop a direct push
to `main`: the habit is what protects it.

## Merging

Merge only when the full set is green on the branch: unit tests, typecheck,
build, golden shots, the style gate, audio verification, plus whatever the change
touches. Then fast-forward `main`, delete the branch, and report the commit that
landed. If a branch is abandoned, delete it and say why in one line.

The repository has not always been kept this way: `main` carries 17 merge
commits and several long-merged branches were left behind. Treat the paragraph
above as the intent going forward, not as a description of the history.

## Claims

Every claim in a commit message, a report or a doc needs the command that proves
it and the number it produced. A passing suite is not proof on its own: say what
was run, on which tree, and what came back.
