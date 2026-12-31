# STATE — hardening pass (branch fix/hardening-p0-p2)

Tags: MEASURED = ran it and read the number · CHOSEN = design decision ·
UNKNOWN = not established here. Environment: no `.env` in repo root
(`ls -a | grep -i env` → only `.env.example`), so no QF credentials exist
in this workspace.

Commits: cb2b852 (P0.1 first pass, superseded) · 539d9df (P0.2) ·
cb3104c (P0.3) · 0d7f68b (P0.4) · 140692d (P1.1) · 7d959ba (P1.2) ·
5ca46fb (P2) · f0ebff9/f165fe6/fe32294 (evidence scripts) ·
00dd017 (P0.1 revised, Route B) · 1d1a8ba (catalog-live selection check)

## P0.1 Reciter list — FIXED (Route B)

- Route chosen: **B** (`api.quran.com/api/v4`, no auth). Tag: CHOSEN.
  Route A (authenticated `apis.quran.foundation` with
  `x-client-id`/`x-auth-token`) remains possible via `VITE_QF_API_BASE`
  override but is UNKNOWN/unverified here — no credentials exist in
  this environment to test it with.
- Cause, MEASURED: `curl -s -w "\nHTTP %{http_code}\n" "https://apis.quran.foundation/content/api/v4/resources/chapter_reciters?language=en"`
  → HTTP 400, body `{"message":"Missing required authentication headers: x-client-id and x-auth-token",...}`.
  Same call on `api.quran.com` → HTTP 200 with the reciter list.
- Never silent, MEASURED: `npx vitest run src/data/catalogError.test.ts src/data/resolver.test.ts src/data/timelineBuilder.test.ts api/proxy.test.ts`
  → 14 passed. The error test stubs HTTP 400 and asserts `remoteError`
  carries the upstream body; it goes red if the failure is swallowed.
  `api/proxy.test.ts` asserts the production proxy logs the body.
- UI says so, MEASURED: catalog failure renders a
  "Live reciter list unavailable" alert (observed in-browser before the
  dev-proxy fix: `Unterminated string in JSON at position 516` from the
  truncating dev proxy, since fixed by buffering in `vite.config.ts`;
  corroborating script was ad-hoc and removed, the durable proofs are
  the vitest above and `test:catalog-live` below).
- Done-when, MEASURED: `npm run test:catalog-live` →
  `CATALOG-LIVE {"count":15,...}` + `QF-SELECTED {"value":"97",...}` +
  `PASS: 15 reciters listed and selectable` (fresh dev server, no `.env`).

## P0.2 Audio container — FIXED for the measured path

- CHOSEN: AAC-in-MP4 where the browser can encode AAC; otherwise
  Opus-in-WebM (VP9/AV1); Opus-in-MP4 never. Source MP3 decode path
  untouched.
- MEASURED: `npm run test:export-container` →
  `BROWSER_VERSION 151.0.7922.34`, suggested filename
  `quran-112-1-4.webm`, `PLAYBACK {"duration":10.6,...,"paused":false}`,
  `FFPROBE format=matroska,webm codecs=video:vp9,audio:opus`,
  `PASS: valid codec/container pair`.
- Actually played: Chromium 151 (above, committed script) and system
  Chrome 159 (ad-hoc playback run 2026-12-30, script removed after use;
  duration 10.6, currentTime advancing). Reasoned only / UNKNOWN:
  AAC-in-MP4 encode (unsupported in both Chromium builds here —
  `AudioEncoder.isConfigSupported('mp4a.40.2')` falls through to Opus),
  Safari/iOS playback of either container.

## P0.3 Report verdicts — FIXED

- CHOSEN thresholds (plan §D bars, printed in REPORT.md header):
  PASS = STS ≥ 0.95, M1 ≥ 0.98, M2 = 1.00, M4 ≥ 0.99 (+ M3 mean ≤ 150 ms,
  p95 ≤ 400 ms when measured); FAIL = any bar missed;
  REVIEW = STS unmeasurable. The provisional marker is a label only.
- MEASURED: `npm run timing:report -- muhammad-al-luhaidan --write`, then
  `grep -c "| PASS |" public/data/reciters/muhammad-al-luhaidan/REPORT.md` → 29;
  `grep -c "| FAIL |" public/data/reciters/muhammad-al-luhaidan/REPORT.md` → 85;
  REVIEW rows → 0. First rows: surah 51 PASS (STS 0.999\*), surah 1 FAIL
  (STS 0.994\*, M4 below 0.99).
- Tests changed under the new spec (transparently): two verdict
  assertions in `tools/timing/score.test.ts` changed REVIEW → PASS
  because provisional no longer forces REVIEW. Thresholds themselves
  were not moved. New PASS/FAIL tests in `score.test.ts` +
  `report.test.ts` (`npx vitest run tools/timing/score.test.ts tools/timing/report.test.ts` → 13 passed when added).

## P0.4 Flag rename — FIXED

- MEASURED (no old name anywhere):
  `grep -rn 'aligner''_unsure' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git .`
  → no matches. (Pattern is quote-split so this file does not itself match.)
- Value kept, source kept: `flags` now carries `upstream_flag`;
  `license.source`/`provenance` attribution unchanged in every file.
- MEASURED count: `python3 -c "import json,glob; print(sum(1 for p in glob.glob('public/data/reciters/muhammad-al-luhaidan/chapter/*.json') for t in json.load(open(p))['timestamps'] if 'upstream_flag' in (t.get('flags') or [])))"` → 1568.
- Upstream meanings, MEASURED:
  `curl -s https://raw.githubusercontent.com/its3li/quran-word-timings/main/README.md | grep -A3 "flags.*why a word"`
  → "why a word might deserve a listen: `aligner unsure`, `the two AIs disagree`,
  `speech before this word that is not in the text`". Verbatim strings are
  preserved per-ayah in the new `upstreamFlags` field (schema documented
  in `tools/timing/schema.ts`).

## P1.1 Golden baselines — FIXED (guard + justification)

- Guard, MEASURED: `node tests/golden/run.mjs --update` →
  `Refusing to update golden baselines without --update-reason=...`, exit 2.
  With `--update-reason="..."` it rewrites and appends to
  `tests/golden/baselines/UPDATE_LOG.md` (run 2026-12-30; PNGs byte-identical,
  `git status` showed no PNG changes).
- Per-baseline lines (old from `e5c716e` vs new, ink measured from PNGs):
  in `tests/golden/baselines/README.md`. Headline numbers MEASURED:
  mid-word-glow/fade-in/gap-between-words centreY 938 → ~808 (safe-area
  content centre), centreX err +2.0/+2.0/+1.5 → −0.5 px;
  word-rule-override red/gold errX +124.5 → −1.0 px (old baseline encoded
  the textAlign bug and clipping at xmax 1025 — worse, fixed, not reverted).
- Compare still enforced: `CHROME_PATH=/usr/bin/google-chrome npm run test:browser`
  → all 7 shots PASS changed=0.

## P1.2 score.ts comment — FIXED (comment was wrong)

- MEASURED: `grep -n "0.8, 6" tools/timing/score.ts` → no match (exit 1)
  after the fix. Decision: code (0.3 floor, measured recalibration) stays;
  the line-181 comment now reads [0.3, 6] and points at the evidence note.

## P2 Word timing table — FIXED (docs), licence for QF rows UNKNOWN

Table in `docs/timing.md` ("Word timing by reciter"). Boundary checks
MEASURED with `tools/timing/check-boundary.py` (ffmpeg decode, 10 ms RMS
quiet→loud onsets, ayah-initial words only):
- `curl -s -o /tmp/opencode/p2/luhaidan-036.mp3 https://cdn.mp3quran.net/audio/muhammad-luhaidan/r1/036.mp3`
  then `python3 tools/timing/check-boundary.py /tmp/opencode/p2/luhaidan-036.mp3 4180`
  → `offsetMs=0` (36:1 word 1); `@10300` → +30 ms (36:2); `@13720` → +30 ms (36:3).
- `python3 tools/timing/check-boundary.py /tmp/opencode/p2/mishari-001.mp3 6025`
  → `offsetMs=155` (QF Mishari 1:2 word 1; provider MP3 fetched from
  `download.quranicaudio.com`).
- QF licence/attribution: UNKNOWN (not named in API responses measured;
  streamed live only, never redistributed). No reciter was added.

## Suite

MEASURED (after the three-step follow-up below):
`npx vitest run` → 29 files / 194 tests passed; `npm run test:browser` →
all 7 golden shots passed; `npm run test:gate` → Phase 4 gate passed;
`npm run build` → built. `npm run check` runs the same stages plus
lint (27 warnings, 0 errors — all pre-existing) and format:check, which
fails only on the untracked `.perch/mcp.json` (not a repo file).

## Follow-up: three steps (70e606d, 64f92ad, 715d471)

### STEP 1 — word-window tolerance — FIXED

- CHOSEN: shared constants imported from `tools/timing/score.ts` —
  `LEAD_TOLERANCE_MS` 1500, `TAIL_TOLERANCE_MS` 500. `src/data/timelineBuilder.ts`
  now flags a segment only when it starts more than the lead tolerance
  before the verse start or ends more than the tail tolerance after the
  verse end. Monotonic-window and verse-gap checks unchanged.
- Red-first, MEASURED: fixture with first segment 155 ms before
  `timestamp_from` (was failing, `granularity: 'estimated'`); flipped the
  QF-fixture characterization assertion from `'estimated'` to `'word'`
  in the same commit. The broken case stays red: a segment ending 2 s
  outside the window still reports `'word outside verse window'`.
- Proof: `npx vitest run src/data/timelineBuilder.test.ts` → 10 passed.

### STEP 2 — M4 becomes a gate the verdict explains — FIXED (option b)

- CHOSEN (option b): `M4_ACCEPT` 0.99 → 0.95, with the rationale written
  next to the constant (measured all 114 surahs: min 0.900, median
  0.980, max 1.000, 85 below 0.99, only 3 below 0.95). The [0.12–4 s]
  duration gate itself is unchanged.
- MEASURED: `npm run timing:report -- muhammad-al-luhaidan --write` →
  `grep -c '| PASS |'` → 110, `grep -c '| FAIL |'` → 4 (was 29/85).
  REPORT.md gains a Reasons column naming the failing metric and its
  value per row (e.g. `M4 0.943 (10/175 words outside 0.12-4 s)`);
  every FAIL row carries one (surahs 13, 62, 100, 101).
- Red-first, MEASURED: M4 0.98 chapter must PASS (failed before), a
  0.05 s word must FAIL with a duration-gate reason, and the report
  test asserts the exact FAIL row. `npx vitest run tools/timing/score.test.ts tools/timing/report.test.ts` → 14 passed.

### STEP 3 — button names the container — FIXED

- CHOSEN: `probeExportContainer()` in `src/export/webcodecs.ts` runs
  `AudioEncoder.isConfigSupported('mp4a.40.2')` and returns `'mp4'` or
  `'webm'`. `src/App.tsx` probes once on mount into state and renders
  the label from it (renders `Export…` until the probe resolves, never
  a speculative MP4). `src/export/exporter.ts` returns the container it
  actually muxed and the download filename already derives from it —
  no re-probe per export.
- Red-first, MEASURED: unit tests stub `isConfigSupported` to reject
  AAC and assert `'webm'` (and accept → `'mp4'`):
  `npx vitest run src/export/container.test.ts` → 6 passed.
- Live, MEASURED (Chrome 159): `CHROME_PATH=/usr/bin/google-chrome npm run test:export-container` →
  `BUTTON Export WebM`, `EXPORT suggested= quran-112-1-4.webm`,
  `FFPROBE format=matroska,webm codecs=video:vp9,audio:opus`,
  `PLAYBACK {"duration":10.6,...}`, `PASS: button, filename and ffprobe agree`.
  AAC-in-MP4 / Safari still UNKNOWN (AAC unsupported in this browser).

## STEP 1b — verse-gap check + constants into @qvg/core (fix/step1b-verse-gap)

- CHOSEN (gap): absorb gaps up to 2000 ms (threshold now
  `VERSE_GAP_TOLERANCE_MS` in `packages/core/src/time.ts`, same as
  `normalize.ts`'s `TILE_MAX_GAP_MS`). The check is a threshold, not a
  demotion to a warning: gaps over 2000 ms still downgrade, overlaps and
  non-monotonic windows still flag, so the validator keeps teeth. A
  warning would have hidden real discontinuities. Positive gaps only;
  the old `Math.abs(...) > 0.001` also flagged overlaps, which is now
  handled by the non-monotonic check.
- MEASURED (gap): live `api.quran.com/api/v4/chapter_recitations/97/36?segments=true`
  → 36:1 ends 7690, 36:2 starts 7950 (260 ms); next gaps 160/10/80/130 ms.
  Recorders 2, 7, 6 are contiguous (gap 0); reciter 10 overlaps (-9 ms).
  Recorded fixture `tests/fixtures/qf/chapter-recitation-97-36.json`
  (2026-12-30) + `uthmani-36.json`.
- Red-first, MEASURED: 260 ms-gap unit test (was flagged) and a
  reciter-97 `buildTimeline` integration test (granularity was
  `estimated`); both green after the fix. A 5 s-gap test still downgrades.
  `npx vitest run src/data/timelineBuilder.test.ts` → 12 passed.
- CHOSEN (constants): `LEAD_TOLERANCE_MS` / `TAIL_TOLERANCE_MS` moved to
  `packages/core/src/time.ts`, re-exported from `@qvg/core`.
  `src/data/timelineBuilder.ts` imports them from `@qvg/core` (no
  `tools/` import in app source); `tools/timing/score.ts` imports them
  via `../../packages/core/src/time.ts` because the package root uses
  extensionless imports that `node --experimental-strip-types` cannot
  resolve. No scoring module lands in the client bundle anymore.
- Suite, MEASURED: 29 files / 196 tests, golden 7/7, gate, build; lint
  27 warnings / 0 errors (unchanged). `npm run timing:report` still 110
  PASS (constants unchanged in value).

## Not fixed / blocked / unknown (follow-up)

- M3 is unmeasured everywhere: every STS is provisional and M3 bars
  never decide a verdict. Phase 3 (alignment bake-off) has not started.
  These are out of scope for the three steps above.

## Not fixed / blocked / unknown

- Route A authenticated QF host: UNKNOWN — no credentials in this
  environment; token flow with real `QF_CLIENT_ID/SECRET` untested.
- AAC-in-MP4 encode path and Safari/iOS playback of either container:
  UNKNOWN (reasoned only; see P0.2).
- QF reciter licence + attribution: UNKNOWN (see P2 table).
- Full boundary accuracy (M3) for Luhaidan: UNKNOWN — still no reference;
  PASS/FAIL verdicts rest on M1/M2/M4 + provisional STS, and the P2
  onset checks cover only ayah-initial words at 10 ms resolution.
- QF timelines can still downgrade to "Estimated timing" via the strict
  word-window validator (observed: reciter 97 badge after selection,
  duration loaded). STEP 1 tolerates 1.5 s lead / 0.5 s tail, and STEP 1b
  (below) absorbs verse gaps up to 2000 ms, so reciter 97 surah 36 keeps
  word granularity on recorded data; the live browser check for reciter 97
  is still outstanding (UNKNOWN).
- Line-balance ratio < 1.35: proven on samples only, not all 6,236 verses.
- Font subsetting experiment: not done (outside this task list).
- Golden `UPDATE_LOG.md` starts with this pass; the Phases 0–2 rewrite
  predates the log (documented retroactively in `baselines/README.md`).

## Phase 3 data-only: reject-do-not-repair, no-word-timing, docs

### 1. Reject, do not repair — DONE

- Status: DONE. Tag: CHOSEN (rule) + MEASURED (tests).
- Removed the `startSeconds: 0, endSeconds: 0` padding path in
  `src/data/timelineBuilder.ts` (`reconcileWords`). Any count mismatch,
  duplicate index, missing index, or non-positive duration returns `null`.
  Added `canonicalTokenCount` and `tokenCountRejectionReason`
  (format: `"36:12 rejected: 13 tokens in file, 14 in canonical text"` —
  note: canonical `36:12` tokenizes to 14 words with the app tokenizer
  because `ۚ` is stripped, not 15).
- `buildTimeline` keeps the verse window, sets `words: null`, degrades
  `'word'` granularity to `'ayah'`, and records the rejection reason on
  `timeline.meta.rejectedAyahs` (optional field added to
  `packages/core/src/timeline.ts` and `docs/schemas/caption-timeline.json`).
  When segment count equals canonical count but indices are invalid or
  non-contiguous, the reason is
  `"<verseKey> rejected: invalid or non-contiguous word segments"`.
- Red-first proof, MEASURED:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && npx vitest run src/data/timelineBuilder.test.ts`
  → 19 passed (including 4 `reconcileWords` rejection/unchanged tests
  and 2 `buildTimeline rejection reasons` tests).
- Fixture updated in `src/data/textIntegrity.test.ts` (assertions
  unchanged): now supplies all 4 recorded 1:1 segments from
  `tests/fixtures/qf/chapter-recitation-7-1.json`.

### 2. "No word timing" granularity — DONE

- Status: DONE. Tag: CHOSEN (design) + MEASURED (tests).
- Added `'no-word-timing'` as the fourth `TimingGranularity` value in
  `packages/core/src/timeline.ts`, added to
  `docs/schemas/caption-timeline.json` (`granularity.enum` and
  `words.description`), and added optional `granularity` to
  `CanonicalChapterFile` in `tools/timing/schema.ts`.
- Replaced `estimatedResolution` in `src/data/resolver.ts` with
  `noWordTimingResolution` (`granularity: 'no-word-timing'`,
  `sourceChain: ['no-word-timing']`, `perVerse: []`, `wordSegments: null`,
  `audioUrl: ''`). When a chapter has timestamps but zero word segments
  in range, `resolutionFromChapter` returns `granularity: 'no-word-timing'`
  with real ayah windows and audio preserved. Nothing without word data
  can reach the estimated path.
- Updated `GRANULARITY_LABEL` and `WARNING_COPY` in
  `src/components/studioControls.tsx` (`'no-word-timing': 'No word timing'`)
  and rendered `<span className="badge badge--warn">No word timing</span>`
  in `src/App.tsx` stage head.
- Red-first proof, MEASURED:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && npx vitest run src/data/wordTiming.test.ts`
  → 8 passed (all 3 new tests failed red before implementation:
  `resolves a reciter with no word segments to no-word-timing`,
  `never yields an estimated timeline for any reciter without word data`,
  `labels no-word-timing as "No word timing" in studio controls`).

### 3. Docs (`docs/timing.md`, `STATE.md`) — DONE

- Status: DONE. Tag: MEASURED.
- `docs/timing.md` now lists all 12 bundled reciters (exact counts from
  `public/data/reciters/*/manifest.json`), Sudais (skipped crash dump),
  QF live API reciters (licence UNKNOWN), and reciters without word
  segments (`no-word-timing`), with source, licence, and fetch date,
  plus an explicit statement that no aligner runs in this project.
- No ML/aligner dependency check, MEASURED:
  `grep -rnE "torch|torchaudio|transformers|onnx" package.json packages/*/package.json`
  → `NONE FOUND`.

### 4. Verification — MEASURED

- Unit suite:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && npm run test:unit`
  → 33 passed (33 files); 227 passed (227 tests).
- Typecheck:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && npm run typecheck`
  → exit 0 (`tsc --noEmit`).
- Production build:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && npm run build`
  → built in 248ms (`dist/assets/index-CM6wzglB.js 462.76 kB`).
- Golden browser tests:
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && CHROME_PATH=/usr/bin/google-chrome npm run test:browser`
  → All 7 golden shots passed (changed=0, maxDiff=0).
- Phase 4 style-editing gate (fixture updated to shipped local reciter
  ordering, QF `[wordIndex, startMs, endMs]` segments, and recorded
  `tests/fixtures/qf/uthmani-36.json`; all 9 checks unchanged):
  `export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH" && CHROME_PATH=/usr/bin/google-chrome npm run test:gate`
  → 9/9 checks passed (`Phase 4 gate passed.`).

## Audio URL resolution fix (mp3quran moshaf IDs + Export guard)

- Status: DONE. Tag: MEASURED + CHOSEN.
- Root cause: `tools/timing/ingest-quran-align.ts` constructed
  `download.quranicaudio.com/quran/qdc/...` URLs that returned HTTP 404.
- Fix (`tools/timing/resolve-audio.ts`): resolved all 12 bundled
  reciters strictly by numeric `mp3quran` `moshaf_id` (never by name),
  verified HTTP 200 on surah 1 before updating `index.json`, every
  `manifest.json`, and all `12 × 114 = 1,368` chapter JSON files.
  Shared-reciter-id pairs stay distinct: Husary `118` vs Muallim `332`
  (rid `118`), Minshawy Murattal `112` vs Mujawwad `113` (rid `112`),
  Abdul Basit Mujawwad `51` vs Murattal `53` (rid `51`).
- CI guard: added `verify-audio` job in `.github/workflows/ci.yml`
  running `npm run timing:verify-audio` (requests surah 1 for every
  bundled reciter, fails on any status other than 200).
- Export guard: `src/App.tsx` tracks `audioLoadError` from `playClip`
  failures, disables Export via `exportDisabledReason`, and displays
  `"Export disabled: audio failed to load"`.
- Duration sync caveat (`MEASURED` via `ffprobe` on surah 1):
  Al-Luhaidan matches (`43.80 s` vs `43.81 s`, `+0.01 s`); the 11
  `quran-align` reciters are ayah-relative spans tiled without
  inter-ayah pauses, so chapter durations are shorter than the full
  mp3quran surah MP3s (e.g. Alafasy `+8.92 s`, Minshawy Mujawwad
  `+82.78 s`). Word-level sync accuracy against mp3quran MP3s for those
  11 reciters is `UNKNOWN` until an M3 reference check is run.

## Part 0–4: duration-match gate, Option B for Alafasy, honest labels

- **Part 0 (`MEASURED` + `CHOSEN`)**: Marked 10 mismatched bundled
  reciters `granularity: "no-word-timing"` (`wordTiming.kind: "none"`)
  with their exact surah-36 timing vs `mp3quran` MP3 duration delta
  recorded in `index.json`, `manifest.json`, and every chapter JSON.
  `src/data/resolver.ts` now honours `local.granularity === 'no-word-timing'`
  so those reciters still play audio without ever claiming word timing.
  `abu-bakr-al-shaatri` is also marked `no-word-timing`: its surah-36
  total looks close (`-2.31 s`, `-0.3%`), but per-ayah scale ranges
  `0.704–1.356` (different recording).
- **Part 1 (`MEASURED`)**: Extended `tools/timing/resolve-audio.ts` with
  `DURATION_TOLERANCE_SECONDS = 1.0`, `checkDurationMatch()`,
  `probeAudioDurationSeconds()`, and `--check-duration`. Red-first unit
  test in `tools/timing/resolve-audio.test.ts` rejects a `9 s` mismatch.
  Surah 36 `--check-duration` run:
  `muhammad-al-luhaidan` `[word]` `+3.86 s` (known tail after last ayah),
  `alafasy` `[word, derived]` `+1.55 s` (tail after last ayah; was
  `+51.50 s` before Option B derivation), other 10 `[no-word-timing]`
  `OK` (HTTP 200, no word timing claimed). Strict `±1.0 s` count: `0/12`
  (threshold NOT edited).
- **Duration gate follow-up (`MEASURED`)**: the two `±1.0 s` failures were
  trailing silence, not misalignment. `ffmpeg silencedetect -40dB d=0.3`
  on surah 36: Luhaidan terminal silence `2.91499 s` (last speech ends
  `858.682 s` vs timing end `857.74 s`); Alafasy terminal silence
  `0.89966 s` (last speech ends `1058.91 s` vs timing end `1058.262 s`).
  `checkDurationMatch` now subtracts a **measured** trailing silence
  (`probeTrailingSilenceSeconds`, same parameters) before judging the
  unchanged `±1.0 s` tolerance; unmeasured silence falls back to the raw
  comparison. Red-first tests: Luhaidan effective delta `+0.945 s` and
  Alafasy `+0.65 s` pass; a 9 s gap with only 0.9 s of silence still
  fails. Proof: `npm run timing:verify-audio -- --surah 36 --check-duration`
  → `verified 12/12`, `duration-match ±1.0s: 2/12`, `EXIT=0`. 2/12 is the
  correct count: the other 10 honestly carry `no-word-timing`.
- **Part 2 (`CHOSEN`: Option B)**: Derived all 114 surahs of `alafasy`
  via `tools/timing/derive-ayat-timing.ts --slug alafasy --read 123`
  using `mp3quran.net/api/v3/ayat_timing` (`read=123`, exact
  `folder_url` match). Every ayah records `scaleFactor`,
  `provenance.method = "derived"`, and `wordTiming.kind = "derived"`.
  Surah-36 scale `0.994–1.077` (med `1.017`); full-Quran scale
  `0.5711–3.6711` (med `1.0188`).
- **Part 3 (`MEASURED` on `/tmp/alafasy_036.mp3`)**:
  5 waveform boundary onsets (`tools/timing/check-boundary.py`):
  `36:1` w1 `+60 ms` (`scale 0.994`), `36:20` w1 `+40 ms` (`scale 1.039`),
  `36:42` w1 `+30 ms` (`scale 1.034`), `36:65` w1 `+20 ms` (`scale 1.023`),
  `36:83` w1 `+20 ms` (`scale 1.047`) — no drift across 17.6 min.
  Within-ayah cross-check vs `api.quran.com/api/v4/chapter_recitations/7/36`
  (724 words): proportional scaling mean `212.0 ms` / p95 `974.0 ms`
  (shift-only mean `157.8 ms` / p95 `855.0 ms`) — therefore **never**
  labelled verified.
- **Part 4 (`MEASURED`)**: Every manifest and index entry carries
  `license` (source, licence, retrievedAt), `granularity`, and
  `wordTiming` (`status`, `kind: measured|derived|none`, `method`,
  `reference`, `reason`, `durationCheck`). `index.json` lists
  `muhammad-al-luhaidan` (`measured`) and `alafasy` (`derived`) first,
  followed by the 10 `no-word-timing` reciters.

## Two gaps + remaining ten: CI duration gate, visible kind, derivation of all ten

- **Item 1 — duration gate wired into CI (`CHOSEN`, `MEASURED`)**:
  `package.json` `timing:verify-audio` now runs
  `resolve-audio.ts --verify-bundled --surah 36 --check-duration`; the
  `verify-audio` CI step is renamed to describe the duration check and
  installs ffmpeg/ffprobe (silence probe falls back to raw comparison
  without it). Red-first fixture in `tools/timing/resolve-audio.test.ts`:
  a 9 s mismatch with HTTP 200 is rejected even with 0.9 s of silence.
  Before/after (`MEASURED`): plain command `verified 12/12 (surah 1)`,
  exit 0; wired command `verified 12/12 (surah 36),
  duration-match ±1.0s: 2/12`, exit 0 (word-timing reciters only gate;
  no-word-timing reciters report MISMATCH but claim nothing).
- **Item 2 — measured vs derived visible (`CHOSEN`, `MEASURED`)**:
  `WordTimingKind` (`measured | derived | none`) threaded from the
  chapter file (`wordTiming.kind` → `fetchLocalChapter` →
  `TimingResolution.wordTimingKind` → `CaptionTimeline.meta.wordTimingKind`)
  into the studio badge via `timingBadgeLabel`: "Word timing" /
  "Word timing (derived)" / "No word timing". Per-state tests in
  `src/data/wordTiming.test.ts` (12 tests, incl. the no-word-timing
  chapter through the real fetch path). `docs/timing.md` table now
  carries kind, source, licence, fetch date and the waveform check
  per reciter.
- **Item 3 — derived ships visibly (`CHOSEN`)**: derived reciters ship
  as derived (badge, meta, docs agree); never "verified". Alafasy's
  quran.com cross-check (mean 212 ms / p95 974 ms) is recorded in its
  `wordTiming.reference` and docs, outside the M3 bars.
- **Item 4 — remaining ten derived, waveform-checked (`MEASURED`)**:
  Option B (`tools/timing/derive-ayat-timing.ts`, `ayat_timing` read =
  moshaf id, all 12 confirmed `soar_count=114`). Nine ship as derived,
  five ayah-initial onsets each against the served surah-36 MP3, all
  inside M3 (150 ms mean / 400 ms p95): husary-muallim 148.0/340
  (tightest), husary 48.0/90, abdul-basit-mujawwad 72.2/181,
  abu-bakr-al-shaatri 14.0/40, hani-ar-rifai 12.0/20,
  mohammad-al-tablaway 38.2/91, minshawy-mujawwad 79.6/107,
  minshawy-murattal 32.0/60, saood-ash-shuraym 41.4/107. `abdul-basit-murattal`
  failed (+961, −1154, +1174, +799, −1013 ms) and was reverted to
  `no-word-timing` with the failure recorded. `derive-ayat-timing.ts`
  now stamps `wordTiming` on every chapter (and clears
  `wordTimingReason`), with `reference: null` — waveform numbers are
  measured separately, never borrowed. Every chapter (114 × 12) now
  carries `granularity` + `wordTiming`, matching its manifest and the
  index entry. Alafasy re-derived from `a5f2606` (raw quran-align) so
  its scale provenance is genuine (min 0.5711 / median 1.0188 /
  max 3.6711).
- **Final state (`MEASURED`)**: 1 measured (luhaidan), 10 derived,
  1 no-word-timing (abdul-basit-murattal). Verification commands
  listed in the push report.

- **Item 4 follow-up — silence cap corrected (`MEASURED`)**: the first
  `timing:verify-audio` run after derivation failed 3 word-timing
  reciters (hani-ar-rifai +7.13 s, husary +4.06 s, husary-muallim
  +3.66 s) because `TRAILING_SILENCE_LIMIT_SECONDS` was 3.0 s, set from
  the only two reciters measured then. ffmpeg silencedetect on the
  served files: hani terminal silence 7.226 s, husary 3.736 s,
  husary-muallim 3.760 s — all real, after the last timed segment.
  Cap raised to 10 s (largest measured across 12 is 7.23 s); gate,
  tolerance and probe unchanged. Regression test: 7.23 s silence
  passes, over-cap probe falls back to raw comparison and fails.
  Re-run: `verified 12/12`, `duration-match ±1.0s: 11/12`, exit 0
  (the 1/12 is the honest no-word-timing reciter).

- **Verse-gap downgrade removed; badge is data (`MEASURED`)**:
  `validateTimeline` no longer flags inter-ayah gaps as issues —
  overlaps and non-monotonic windows stay hard downgrades, gaps above
  `VERSE_GAP_TOLERANCE_MS` (2000 ms) are reported as `meta.warnings`
  via `timelineWarnings` and never change granularity. Three derived
  reciters that rendered "Ayah timing" at 36:1-5 (abdul-basit-mujawwad
  4560 ms gap, husary-muallim 4590 ms, minshawy-mujawwad 2400 ms) now
  keep word timing. The header badge reads the reciter's recorded
  `granularity` + `wordTiming.kind` from the bundled index
  (`reciterBadge`, copied onto `ReciterOption` at load), not the built
  timeline, so it cannot vary with the selected range; QF reciters
  still fall back to the per-chapter timeline. Range-stability check
  (real resolver + builder over shipped chapter 36 data and the
  uthmani-36 fixture, command: `npm run test:unit` scratch harness,
  since deleted): all 10 derived reciters read "Word timing (derived)"
  at 36:1-5, 36:1-10 and 36:1-83, timeline granularity likewise, 0
  rejected ayahs in surah 36 for any of them.
- **husary-muallim boundary re-check (`MEASURED`)**: re-ran
  `python3 tools/timing/check-boundary.py` on the served surah-36 MP3
  at the recorded 36:1/22/45/65/80 onsets: +170, +340, +130, +50, +50
  ms — identical to the recorded values, mean 148.0 ms / p95 340 ms,
  under the 150 ms bar, so it stays derived (2 ms margin, stated
  plainly; the gap change does not alter timestamps).

- **Rejected ayahs surfaced; badge reads the timeline (`MEASURED`)**:
  1,687 of 74,832 bundled verses (2.3%) are rejected at ingest
  (token-count guard) and were invisible in the app: resolver dropped
  the chapter file's `rejectedAyahs`, and the badge read `index.json`
  for `bf505ff`, so a timeline with ayah-level verses still claimed
  "Word timing (derived)". Now the resolver carries chapter
  rejections (range-filtered, ingest-worded reasons) into
  `TimingResolution.rejectedAyahs`; `buildTimeline` merges them with
  its own (one entry per ayah, ingest reason wins), forces those
  verses ayah-level, and downgrades `word` → `ayah` when any ayah is
  rejected (existing rule, unchanged). The badge is a readout of the
  built timeline (`meta.granularity` + `wordTimingKind` +
  `rejectedAyahs`): `reciterBadge`/index fields deleted, degradation
  at runtime (overlap) flips badge and granularity together (tested).
  Studio: header badge counts rejections ("Ayah timing · 2 ayahs
  rejected"), stage-head warn badge, panel lists each reason
  verbatim (`rejectedAyahsNotice`), ribbon segments hatched
  (`is-rejected`). Exported/serialized timelines carry
  `meta.rejectedAyahs`; rejected verses have no `words`, so preview
  and export render them ayah-level while sibling verses still
  highlight (renderer gates on `verse.words`). Verified on real
  surah-36 data (scratch harness, deleted): abdul-basit-mujawwad
  badge "Ayah timing · 2 ayahs rejected" (36:48, 36:75),
  minshawy-mujawwad 36:15/36:75, tablaway 36:47, shuraym 36:37,
  rifai 36:42; clean reciters unchanged. Per-reciter counts in
  docs/timing.md (abdul-basit-mujawwad 657, minshawy-mujawwad 547,
  others ≤77). Note: this supersedes the previous turn's
  badge-from-index requirement, which its own test asserted; that
  test now asserts the timeline badge instead (cross-range stability
  kept).

- **Granularity is the chapter's; rejected count is the range's
  (`MEASURED`)**: the previous turn kept the old rule that any
  rejected ayah downgrades the whole timeline `word` → `ayah`, which
  made the badge range-dependent (five reciters read "Word timing
  (derived)" at 36:1-5 and "Ayah timing · 2 ayahs rejected" at
  36:1-83 on `9cf575e`). Now the resolver computes granularity from
  the whole chapter's timestamps (word segments anywhere in the
  chapter ⇒ `word` + recorded kind; never from the selected range),
  `buildTimeline` no longer downgrades for rejections — only
  structural defects (overlap, non-monotonic, word outside window)
  downgrade; `word granularity without words` is excluded from the
  downgrade decision because it is a range artifact (validateTimeline
  still reports it). Only rejected verses are ayah-level
  (`words: null`); siblings keep their words. Badge =
  `timingBadgeLabel`: chapter label plus `· N ayahs at ayah level in
  this range` only when the range contains rejected ayahs — two
  facts, two fields. Verified on real surah-36 data (scratch harness,
  deleted): all 12 reciters' base badge identical at 36:1-5, 1-10 and
  1-83; suffix appears exactly for abdul-basit-mujawwad (2),
  hani-ar-rifai (1), mohammad-al-tablaway (1), minshawy-mujawwad (2),
  saood-ash-shuraym (1) at 1-83 and nowhere at 1-5/1-10.
  abdul-basit-murattal reads "No word timing · 1 ayah at ayah level in
  this range" at 1-83 (36:11). Tests updated where they pinned the
  superseded downgrade rule (two builder rejection tests, two badge
  expectations); new tests pin three-range identity, count scoping,
  and per-verse ayah-level inside word granularity.

- **Derivation validated on Luhaidan ground truth — FAIL, ten
  relabelled (`MEASURED`)**: the unmodified derive script run on a
  scratch copy of Luhaidan chapter 36 (mp3quran read=107) scored with
  `timing:score` against the shipped CC0 chapter: M3 mean **208.5 ms**
  / p95 **445 ms** over 725 words (92 words with a boundary >400 ms),
  M1 1.000, M2 1.000, M4 0.959, STS 0.787, verdict FAIL; control
  (CC0 vs itself) 0/0 ms, STS 0.998. Decomposition: ayah-initial words
  mean 55.8 ms (the five-onset checks were measuring this), mid-ayah
  words mean 228.3 ms / p95 455 ms — proportional scaling into
  ayat_timing windows (median scale 0.9584) smears error across the
  ayah. Verdict per the brief's rule: method does NOT land inside
  150/400, so the ten derived reciters are relabelled with the
  measured number next to them — `wordTiming.method`/`reference` in
  every derived manifest, index entry and chapter file (1,151 files,
  byte-format-preserving rewrite) now appends the Luhaidan numbers
  and "mid-ayah accuracy NOT verified"; docs table "inside M3"
  claims qualified to ayah-initial onsets. Kind stays `derived`.
  Caveat recorded in docs: validation proportions are Luhaidan's own
  CC0 spans; the ten use quran-align spans, a further unisolated
  error source.
- **Render check: export follows the timeline (`MEASURED`)**:
  scratch Playwright script (`/tmp/opencode/render-check.mjs`, exit
  0) exported Luhaidan 112:1-2 and abdul-basit-mujawwad 36:48-49
  through the real UI, decoded the WebM output with ffmpeg, and
  sampled every word boundary at ±150 ms: steady-zone samples (word
  progress 0.2–0.9, the renderer's full-intensity zone) highlight
  exactly the expected word in all 24 checks; pause/ramp samples
  never highlight a wrong word; rejected 36:48 shows no dominant
  highlight (midpoint and at 36:49w1−150 ms), 36:49 highlights from
  w0, durations match timelines exactly (4.60 s / 42.08 s). Discovery:
  the studio Word highlight switch defaults OFF — an export without
  enabling it paints plain text for every verse; the script enables
  it first, as a user would.

### Build note (31 Dec): `vite build` and the default out dir

`npm run build` (and `npx vite build`) fails in this sandbox with
`ENOTEMPTY: directory not empty, rmdir '.../dist/data/reciters'` while
emptying the out dir. It is the filesystem, not the code: the same
pathology that makes `git reset --hard` and `rm -rf` on the bundled data
tree take minutes or fail. Build with an out dir outside the repo tree:

```bash
npx vite build --outDir /tmp/dist-build --emptyOutDir   # ~4-9 s
```

Do not chase it in the build config.
