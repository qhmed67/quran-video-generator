# The desktop app (Electron)

Status: **shell built; a headless export from a clean profile produces a real video file on Linux; the MP4-with-AAC step is demonstrated with ffmpeg but not yet wired into the app** (see §5, §6).
Labels as in `STATE.md`: **MEASURED** = ran it and read the number · **CHOSEN** = decision · **UNKNOWN** = not established.

## 1. Why a desktop build at all

On the web the app cannot write an MP4 with audio: no browser encodes AAC, so
`muxPlanFor` falls back to WebM, and the platforms people publish to reject WebM.
A desktop shell was proposed as the way to get the file the product actually
needs. The measurement below says how far that is true today.

## 2. What Electron can encode (measured, not read)

Throwaway probe app, Electron **45.8.3**, Chromium **156.0.8078.159**, Node 24.24.0,
Linux x64, no GPU (the sandbox reports `gpuDevice.active: false`), window created
with `show: false` under `xvfb-run`.

| Question | Answer | How |
| --- | --- | --- |
| AAC encode (`AudioEncoder`, `mp4a.40.2`) | **NO** | `AudioEncoder.isConfigSupported` → `supported: false` at 48k/44.1k, stereo/mono; `mp4a.40.5` (HE-AAC) also false. Only Opus came back true (51 chunks, 16 691 B for 1 s) and it encoded for real. `MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2')` → **false**; `'audio/mp4;codecs=…'` without AAC → false. |
| MP3 / FLAC encode | **NO** | same probe, `supported: false` |
| H.264 encode (`avc1.640033`, 1080×1920) | **YES**, software | `isConfigSupported` true; encoded 30 frames in 463 ms (65 fps), 402 240 B, `decoderConfig.description` 39 B. The log shows **OpenH264** (Cisco's software encoder) doing the work. `avc1.4d0028` (Main) also true; `avc1.42001f` (Baseline) false. |
| Hardware acceleration for `avc1` | **Not available in this environment** | `prefer-hardware` → `supported: false`; `prefer-software` and `no-preference` → true and encode. `app.getGPUFeatureStatus().video_encode` = `disabled_software`, `gpuDevice.active: false`: this box has no GPU, so a machine with VAAPI/NVDEC may differ. **UNKNOWN on real hardware**, and it does not change the file, only the speed. |
| Other video codecs | VP9, VP8, AV1 all encode | 47 / 73 / 41 fps at 1080×1920 in the same probe |
| Encode in a hidden window | **YES** | every number above came from a window with `show: false`; no compositor or visible window was needed |
| Encode with no display at all | **NO** | `env -u DISPLAY electron .` → `Missing X server or $DISPLAY` / `The platform failed to initialize. Exiting.` A headless Linux run needs `xvfb-run` (or a Wayland/X session). |
| Weight | **273 MB** unpacked (`node_modules/electron/dist`) for the runtime alone; **36 MB** for the built studio, of which **34 MB** is `data/` (bundled timings) | `du -sh` |
| Linux runtime deps | the usual Chromium set: `libnss3`, `libgbm1`, `libgtk-3-0`, `libatk-bridge2.0-0`, `libasound2`, `libxkbcommon0`, `libcups2`, `libdrm2`, `libxcomposite1`, `libxdamage1`, `libxrandr2`, `libxfixes3`, `libxshmfence1` | `ldconfig -p` on Ubuntu 22.04, all present; no install step was needed here |

**What this means, plainly.** The desktop shell buys H.264 **video** encoding in
software and a real window with a real save dialog. It does **not** buy an AAC
encoder on Linux: Chromium's AAC encoder is provided by the platform's media
stack (MediaFoundation on Windows, AudioToolbox on macOS) and Linux has neither.
So on his Linux Mint laptop the desktop app still writes **WebM (H.264 or VP9 +
Opus)** through the app's existing `muxPlanFor`, exactly like the browser. The MP4
the product needs is one AAC encoder away, and the honest options are (a) bundle
an encoder binary (ffmpeg with libfdk_aac or the native AAC encoder) and let the
main process mux, or (b) ship on Windows/macOS where the platform encoder exists.
Neither is implemented here; both are his call because (a) adds a binary to the
product and (b) changes which OS the product targets. **MEASURED on Linux;
Windows and macOS are UNKNOWN here** (no machine to run them on).

## 3. What the shell is

`apps/desktop/` — one main process file, no fork of the renderer:

- **The same bundle.** It serves `dist-static/` over `http://127.0.0.1:<random>`
  (ES modules and `fetch` behave as on the web; `file://` would break both) and
  opens `#/studio`. Nothing in the page is desktop-specific: it is the studio
  the web build produces.
- **Save dialog.** Every export is a download; `will-download` opens
  `dialog.showSaveDialog` with a default path of `~/Videos/Quran Videos/<name>`,
  and reveals the finished file. GUI mode only.
- **Headless CLI (the agent layer's CLI, ADR-005 §8).** `--recipe R --out F`:
  hidden window, wait for `window.qvg`, `applyRecipe(R)` (rejections are printed
  and exit non-zero), `exportVideo()`, capture the download to `F`, exit 0.
  `--dump-recipe F` writes the current studio state as a recipe. No new render
  path: both go through the studio's own surface, which is the ADR-005 rule.
  On a machine with no display, run it under `xvfb-run`.
- **The secret seam.** `api/proxy` is answered by the **main process**: it
  attaches the Quran Foundation token from `QVG_QF_CLIENT_ID` /
  `QVG_QF_CLIENT_SECRET` or `<userData>/secrets.json`, then forwards to the
  whitelisted hosts. The renderer only ever sees `/api/proxy?url=…`. The secret
  therefore lives in the one process the page cannot read, is outside the app
  bundle (so a package can be handed to someone with no secret in it), and never
  appears in a recipe, a log or a download. **No credential is wired**: with the
  variables unset the proxy forwards to the public API, which is what the static
  build already does.

## 4. Build and run

```
npm run build:static           # dist-static/ (36 MB, 34 MB of it data/)
cd apps/desktop && npm install # electron only
npx electron .                 # window
npx electron . --recipe r.json --out out.webm     # headless; xvfb-run if no display
```

## 5. The headless export, end to end (MEASURED)

Two bugs blocked it, both fixed here:

1. **The in-page surface was installed once, from the first render.**
   `window.qvg`'s methods closed over the first render's `recipeState`, so
   `exportRecipe()` reported `reciterId: ''` while the studio showed
   muhammad-al-luhaidan in its reciter select. The surface now delegates through
   `agentSurfaceRef.current`, so every call reads the current state. Not a
   catalog or MIME problem: the local index fetched fine
   (`data/reciters/index.json`, 200, `application/json`, 26 reciters).
2. **A recipe applied before the studio's first build settles is rejected**
   (`RECIPE_BUILD_FAILED`). The CLI now waits for the reciter select to
   populate before applying.

With both fixed, on a clean profile:

```
electron apps/desktop --recipe recipe.json --out out.webm
{"ok":true,"applied":{"ok":true,"issues":[],"warnings":[],"seconds":22.7},"container":"webm","hasAudio":true}
{"ok":true,"state":"completed","file":"out.webm","bytes":13545158}
26.7 s wall clock, 36:1-5, 1080x1920, word timing
ffprobe: vp9 1080x1920 + opus, 22.72 s
```

That is a real video file from a recipe, with no human clicking. The container
is **webm**, as §2 predicts: the recipe pins `container: "mp4"`, and the app
refuses to substitute, so the CLI run used the documented `"any"` escape hatch
and reported what it actually wrote.

### Exit status is about the file that was asked for (MEASURED)

A caller that requests `.mp4` and gets a `.webm` has not succeeded, so the CLI
exits on the requested container, not on the download:

- success: `--out ok.mp4` → exit **0**, `ok.mp4` 1,428,570 B, and the
  intermediate `ok.mp4.src.webm` is removed.
- failure: `QVG_FFMPEG=/nonexistent/ffmpeg --out bad2.mp4` → exit **1**,
  stderr carries `mux failed: spawnSync /nonexistent/ffmpeg ENOENT`, the
  stdout JSON has `"ok":false` and `mp4.ok:false`, and the webm is left at
  `bad2.mp4.src.webm` (nothing is deleted on failure). No `.mp4` is created.

Both were run with the streams separated (`2>bad2.err`), because `xvfb-run`
merges stderr into stdout and would hide the distinction.

## 6. The MP4 with AAC, demonstrated outside the app

`ffmpeg` on this machine takes that export to the file the platforms want:

```
ffmpeg -i out.webm -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p \
       -c:a aac -b:a 128k out-h264.mp4           # 10.8 s for a 22.7 s clip
ffprobe: h264 (High) 1080x1920 + aac (LC) 48 kHz stereo, 22.719 s, 1,428,570 B
ffmpeg -i out-h264.mp4 -f null -   # zero decode errors
```

**Now wired into the shell (MEASURED).** `--out <name>.mp4` makes the CLI write
the export to a temporary `.webm` and hand it to ffmpeg in the main process
(`QVG_FFMPEG`, else `ffmpeg` on PATH). One command, no human:

```
electron apps/desktop --recipe recipe.json --out final.mp4
{"ok":true,"applied":{"ok":true,"seconds":22.7},"container":"webm","hasAudio":true}
{"ok":true,"state":"completed","mp4":{"ok":true,"file":"final.mp4","bytes":1428570}}
52.6 s wall clock (26.7 s export + 25.9 s convert)
ffprobe: h264 (High) 1080x1920 + aac (LC) 48 kHz stereo, 22.719 s, 1,428,570 B
ffmpeg -i final.mp4 -f null -   # zero decode errors
```

So the missing piece is real and small: an ffmpeg binary plus a main-process
mux step. What is **not** built yet, and the shape it should take:

- The current demonstration **transcodes** (VP9 → H.264), which re-encodes video
  the renderer could have produced directly. The renderer already encodes
  `avc1.640033` in software (65 fps measured), so the better pipeline is: the
  page hands the main process H.264 video chunks and Opus audio, and the main
  process muxes with `-c:v copy -c:a aac`. That needs the export path to expose
  its encoded chunks (or a second export mode), which is app work, not shell
  work.
- Licence and size of the bundled binary are **UNKNOWN**: an ffmpeg build with
  `libx264` is GPL-2.0-or-later (and `--enable-gpl` is required for x264), while
  the native `aac` encoder is LGPL-clean and x264 can be swapped for
  `h264_videotoolbox`/`h264_nvenc`/OpenH264 (BSD) where present. A static build
  is roughly 70-80 MB per platform; that number was not measured here.
### Open decision: where the AAC encoder comes from (waiting on the user)

This branch does not answer it, and nothing in it may proceed until he does.
Both routes end in the same file; they cost different things.

| | **A. Bundle an encoder with the app** | **B. Ship where the platform has one** |
| --- | --- | --- |
| What it is | Ship an ffmpeg binary and mux/encode in the main process (§6 above) | Rely on the OS media stack: MediaFoundation on Windows, AudioToolbox on macOS |
| Works on his Linux Mint laptop | **Yes** | **No**: Linux has no platform AAC encoder (MEASURED, §2) |
| Extra weight | ~70-80 MB per platform (not weighed here: UNKNOWN) | none |
| Licence | GPL-2.0-or-later if built with `libx264`; LGPL-clean if the audio is the native `aac` encoder and the video encoder is OpenH264 (BSD) or a platform encoder | none added |
| Work left | expose the renderer's encoded chunks, mux with `-c:v copy -c:a aac`, then package and sign the binary per platform | build, sign and support two more OS targets; AAC availability is per machine and UNMEASURED here |
| Risk | a GPL binary in the product changes the project's licensing posture; a wrong build silently fails at runtime | the product's headline file depends on which OS the user runs |
| Speed today | transcode path costs 25.9 s CPU per 22.7 s clip; the copy path would remove that | n/a |

Recommendation on the evidence, not as a decision: **A with OpenH264 or the
native `aac` encoder**, because B leaves his own machine unable to produce the
file the product exists to produce. The licence choice inside A is his, since it
is the project's licence, not a technical detail.

## 7. Packaging for Linux (MEASURED)

```
mkdir /tmp/appdir && cp main.cjs package.json /tmp/appdir/ && cp -r ../../dist-static /tmp/appdir/
electron-packager /tmp/appdir "Quran Video Generator" --platform=linux --arch=x64 \
  --out=/tmp/pkg --electron-version=45.8.3 --prune=false     # 2 s
```

- Artifact: an **unpacked Linux x64 app directory**, `Quran Video Generator-linux-x64`,
  **306 MB** (273 MB Electron runtime + 36 MB app, of which 34 MB is the timing
  data). Not an AppImage, .deb or tar: those need `electron-builder` and a
  network fetch of its tooling, which was not run.
- **It launches and works**: the packaged binary, run headlessly with
  `--recipe recipe.json --out out.mp4`, produced the same 22.719 s MP4 with
  h264 + aac in 39.6 s. So the artifact is real, not just a directory.
- The app dir must contain `dist-static/` beside `main.cjs`; `main.cjs` looks
  for it there first and falls back to `<repo>/dist-static` when run from source.
- `--prune=false` keeps the app dir as-is; the app has no runtime npm
  dependencies (Electron supplies Node), so a real package can drop
  `node_modules` entirely.

## 8. What is not proven yet

Signing, auto-update, Windows/macOS builds, hardware-accelerated encoding, and
the GUI save dialog (the code path exists; every run here was headless with
`--out`). No AppImage/.deb was produced. The bundled-ffmpeg licence decision is
still open (§6): today the CLI uses `ffmpeg` from `PATH`, so a user without
ffmpeg gets the webm and a clear error rather than an MP4.

**Correction (2027-01-02, after review).** An earlier draft of this section
said packaging was not done and no artifact was produced. That sentence was
stale: §7 is the truth, and it was reproduced at review time — the packaged
directory existed (`ls -la`, `du -sh` 306M), the packaged binary ran headlessly
and wrote an MP4 whose sha256 (`76080182…4b3fc8`) matched the earlier run byte
for byte. The stale paragraph is replaced by this note rather than deleted
silently, so the record shows what was claimed and when it was corrected.
