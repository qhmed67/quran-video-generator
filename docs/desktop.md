# The desktop app (Electron)

Status: **shell built; a headless export from a clean profile produces a real video file on Linux; the app now muxes MP4 with an AAC track itself, using a bundled LGPL-clean ffmpeg, in both the CLI and the windowed save dialog** (see §5, §6).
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

- success: `--out ok.mp4` → exit **0**, `ok.mp4` written by the shipped encoder
  (2,662,056 B, §6), and the intermediate `ok.mp4.src.webm` is removed.
- failure: `QVG_FFMPEG=/nonexistent/ffmpeg --out bad2.mp4` → exit **1**,
  stderr carries `mux failed: spawnSync /nonexistent/ffmpeg ENOENT`, the
  stdout JSON has `"ok":false` and `mp4.ok:false`, and the webm is left at
  `bad2.mp4.src.webm` (nothing is deleted on failure). No `.mp4` is created.

Both were run with the streams separated (`2>bad2.err`), because `xvfb-run`
merges stderr into stdout and would hide the distinction.

## 6. The MP4 with AAC, muxed by the app itself

Before the encoder was bundled, the same step was proven by hand with the
system `ffmpeg` (libx264, CRF 20): 10.8 s for the 22.7 s clip, 1,428,570 B,
h264 High + aac LC, zero decode errors. That run is why the step was worth
building; it is not what ships, and the block below replaces it.

**Wired into the shell (MEASURED).** `--out <name>.mp4` writes the export to a
temporary `.webm` and hands it to the bundled encoder in the main process. The
same path runs for the windowed app: the save dialog offers MP4 first and WebM
second, and the extension the user picks decides whether the mux runs. One
command, no human:

```
electron apps/desktop --recipe recipe.json --out final.mp4
{"ok":true,"applied":{"ok":true,"seconds":22.7},"container":"webm","hasAudio":true}
{"ok":true,"state":"completed","mp4":{"ok":true,"file":"final.mp4","bytes":2662056,
 "encoder":".../vendor/ffmpeg/linux-x64/ffmpeg"}}
48.4 s wall clock, with the shipped encoder and no ffmpeg on PATH
ffprobe: h264 (Constrained Baseline) 1080x1920 + aac (LC) 48 kHz stereo, 22.7195 s, 2,662,056 B
ffmpeg -i final.mp4 -f null -   # zero decode errors
```

The earlier version of this block showed a `libx264` run (1,428,570 B, h264 High).
That was the developer-machine fallback, not what the product ships; the numbers
above are the shipped encoder's, and they are larger because OpenH264 at 8 Mbit/s
is not CRF-20 x264.

### The bundled encoder (MEASURED 2027-01-02)

- **What ships:** BtbN/FFmpeg-Builds `ffmpeg-n9.1-latest-linux64-lgpl-9.1.tar.xz`,
  `ffmpeg version n9.1-71-g6642cd76fc-20270102`, fetched by
  `apps/desktop/scripts/fetch-ffmpeg.mjs` and pinned there by sha256
  (`36d1d5d9…5d35a99`, 59,125,940 B for the tarball).
- **Size, weighed:** the binary is **146,788,016 bytes (140 MB)**. `strip`
  changes nothing (already stripped). That is 60 MB more than the earlier 70-80 MB
  estimate, which was a guess; this is the number. `ffplay` and `ffprobe` are
  not shipped.
- **Licence of exactly what ships:** the archive's `LICENSE.txt` is
  **LGPL-3.0-or-later** (`--enable-version3` in the build configuration), with
  `--disable-libx264`, `--disable-libx265` and no `--enable-gpl` (read from
  `ffmpeg -version`'s configuration line of the downloaded binary, not from the
  project's docs). Encoders used: `libopenh264` (BSD) for video, ffmpeg's native
  `aac` for audio.
- **One caveat that is a legal fact, not a technical one:** OpenH264's
  royalty-free patent grant from Cisco covers the binaries Cisco distributes, not
  a third-party rebuild of libopenh264. A commercial distribution should use
  Cisco's own OpenH264 binary or a platform H.264 encoder. Recorded, not resolved.
- **Obligations, and they are met by the package:** the LGPL text, a notice
  naming the library and version, and a route to relink. For a static build the
  relink route is a **written offer** (`vendor/ffmpeg/SOURCE-OFFER.txt`, issued
  2027-01-02): it names the exact version (`n9.1-71-g6642cd76fc`), the archive and
  its sha256, where the corresponding source is available (ffmpeg git at that
  commit, ffmpeg.org releases, the BtbN build scripts that pin the third-party
  libraries), and how to request the source and the relinkable object files,
  valid for three years. The package's `resources/ffmpeg/` therefore carries four
  files: `ffmpeg`, `LICENSE.txt`, `SOURCE-OFFER.txt`, `README.md`. What a
  recipient actually receives is listed in §7.
- **Not in git:** the binary is fetched per platform
  (`vendor/ffmpeg/<platform>-<arch>/`, gitignored). Only `linux-x64` is pinned;
  Windows and macOS builds are not fetched or measured.

### What the mux does today, and what it should become

- It **transcodes** video (VP9 → H.264 with OpenH264) because the renderer's
  export writes a finished container. Measured: 6.8 s for the 22.7 s clip,
  output 2,662,056 B, `h264 (Constrained Baseline) + aac (LC)`, zero decode
  errors.
- The better pipeline is `-c:v copy`: the renderer already encodes
  `avc1.640033` in software (65 fps measured), so if the export handed the main
  process its H.264 chunks and Opus audio, only the audio would be encoded. That
  needs a second export mode in the page — app work, not shell work, and not
  done.
### Decided: the encoder ships with the app (his call, 2027-01-02)

He chose both routes in the product: MP4 made on the device (bundled encoder,
built LGPL-clean as he asked) and WebM through the browser export, kept as a
choice rather than replaced. The table is kept because it records what the
choice cost.

| | **A. Bundle an encoder with the app** | **B. Ship where the platform has one** |
| --- | --- | --- |
| What it is | Ship an ffmpeg binary and mux/encode in the main process (§6 above) | Rely on the OS media stack: MediaFoundation on Windows, AudioToolbox on macOS |
| Works on his Linux Mint laptop | **Yes** | **No**: Linux has no platform AAC encoder (MEASURED, §2) |
| Extra weight | **140 MB per platform, weighed** (`146,788,016 B` for linux-x64, §6); the earlier 70-80 MB figure was an estimate and was wrong | none |
| Licence | GPL-2.0-or-later if built with `libx264`; LGPL-clean if the audio is the native `aac` encoder and the video encoder is OpenH264 (BSD) or a platform encoder | none added |
| Work left | expose the renderer's encoded chunks, mux with `-c:v copy -c:a aac`, then package and sign the binary per platform | build, sign and support two more OS targets; AAC availability is per machine and UNMEASURED here |
| Risk | a GPL binary in the product changes the project's licensing posture; a wrong build silently fails at runtime | the product's headline file depends on which OS the user runs |
| Speed today | transcode path costs 25.9 s CPU per 22.7 s clip; the copy path would remove that | n/a |

Taken: **A**, with the native `aac` encoder and OpenH264 for video, no libx264,
so no GPL obligation attaches to his code. Built and measured in §6. Route B is
not built and is no longer on the path.

## 7. Packaging for Linux (MEASURED)

```
npm run build:static                                   # dist-static/
node apps/desktop/scripts/fetch-ffmpeg.mjs             # vendor/ffmpeg/<platform>-<arch>/ffmpeg
node apps/desktop/scripts/package-linux.mjs            # 2.3 s -> /tmp/qvg-package
```

The script stages the app (main.cjs, package.json, dist-static) and the encoder
directory (binary, LICENSE.txt, SOURCE-OFFER.txt, README.md), then passes the
encoder as `--extra-resource`, so it lands at `<resources>/ffmpeg` — exactly
where `ffmpegPath()` looks first. Building the package without that step is the
failure the encoder exists to prevent: `ffmpegPath()` would fall through to
PATH.

- Artifact: an **unpacked Linux x64 app directory**, `Quran Video Generator-linux-x64`,
  **446 MB, weighed**: `resources/app.asar` 33 MB (the studio, 34 MB of it the
  bundled timings before compression), `resources/ffmpeg` 141 MB (the encoder and
  its three licence files), and the rest the Electron runtime (its binary alone
  is 235,568,456 B, plus 7.8 MB of locales and the paks). Not an AppImage, .deb
  or tar: those need `electron-builder` and a network fetch of its tooling, not
  run.
- **What a recipient gets**: the app directory above, including
  `resources/ffmpeg/` with `ffmpeg` (146,788,016 B), `LICENSE.txt` (7,651 B,
  LGPL-3.0), `SOURCE-OFFER.txt` (2,812 B) and `README.md`; plus Electron's own
  `LICENSE` and `LICENSES.chromium.html` at the app root.
- **Licence-complete for the bundled encoder**: the package carries the LGPL
  text, a notice naming the library and version, and a written offer of source
  and relinkable object files, all inside `resources/ffmpeg`. Electron's own
  licences travel at the app root, as they did before.
- **Proven end to end (MEASURED)**, from the documented commands: the packaged
  binary run with a fake `ffmpeg` on PATH (a script that writes a marker and
  exits 1) produced a real MP4 and reported
  `"encoder":"/tmp/qvg-package/Quran Video Generator-linux-x64/resources/ffmpeg/ffmpeg"`;
  the marker file was absent, so the PATH binary was never called. ffprobe:
  h264 (Constrained Baseline) + aac (LC), 22.7195 s, 2,662,056 B, exit 0.
- **It launches and works**: the packaged binary, run headlessly with
  `--recipe recipe.json --out out.mp4`, produced the same 22.719 s MP4 with
  h264 + aac in 39.6 s. So the artifact is real, not just a directory.
- The app dir must contain `dist-static/` beside `main.cjs`; `main.cjs` looks
  for it there first and falls back to `<repo>/dist-static` when run from source.
- `--prune=false` keeps the app dir as-is; the app has no runtime npm
  dependencies (Electron supplies Node), so a real package can drop
  `node_modules` entirely.

## 8. What is not proven yet

Signing, auto-update, Windows/macOS builds, and hardware-accelerated encoding.
No AppImage/.deb was produced. The encoder is fetched and pinned for linux-x64
only; other platforms have no pinned build yet. The GUI dialog itself was not clicked by a machine:
the windowed route was driven with `QVG_SAVE_PATH` standing in for the dialog's
return value, and everything after that point — the same mux, the same save
path, the same reveal — is the shipped code. (The env var is `QVG_SAVE_PATH`
throughout: code lines 310, 313 and 362 of `main.cjs`, and this document.) The
package weighed for §7 includes the encoder (446 MB); the earlier 306 MB was the
package without it.

**Correction (2027-01-02, after review).** An earlier draft of this section
said packaging was not done and no artifact was produced. That sentence was
stale: §7 is the truth, and it was reproduced at review time — the packaged
directory existed (`ls -la`, `du -sh` 306M), the packaged binary ran headlessly
and wrote an MP4 whose sha256 (`76080182…4b3fc8`) matched the earlier run byte
for byte. The stale paragraph is replaced by this note rather than deleted
silently, so the record shows what was claimed and when it was corrected.
