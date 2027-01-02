# The desktop app (Electron)

Status: **shell built and measured on Linux; the studio-side export is not yet proven end to end** (see §5).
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

## 5. What is not proven yet

**MEASURED:** the studio loads in the Electron window (landing and `#/studio`
both render), `window.qvg` installs, and the codec answers above are real
encodes.

**Blocked, and it is an app bug, not a shell bug:** on a *fresh* studio
`window.qvg.exportRecipe()` refuses with
`RECIPE_SCHEMA recitation.reciterId … expected string to have >=1 characters`
plus `RECIPE_TIMING_PIN_RECITER … the timing pin is for reciter
muhammad-al-luhaidan but the recipe names ''`. The studio builds a timeline for
a default reciter while its `reciterId` state is still `''`
(`App.tsx:432` only sets it when the catalog fetch returns options, and that
fetch did not return any in the Electron window), so the export path has a
timeline whose pin names a reciter the recipe does not. Picking a reciter in the
dropdown clears it. Two candidate fixes, both small: set `reciterId` from the
resolved timeline before exporting, or refuse with a message that says "choose a
reciter" instead of a schema error. Until that is fixed the headless CLI cannot
produce a video from a fresh profile, so **the end-to-end export through the
desktop shell is UNVERIFIED**.

**Not done:** packaging (no artifact was produced; `electron-builder` /
`@electron/packager` were not run), signing, auto-update, Windows/macOS builds,
and the catalog-fetch failure that leaves the reciter list empty in the shell.
