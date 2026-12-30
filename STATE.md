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

MEASURED: `CHROME_PATH=/usr/bin/google-chrome npm run check` →
typecheck OK, lint warnings only (oxlint exit 0; includes one new
preserve-caught-error warning in `src/data/sources.ts`), format OK,
unit 29 files / 190 tests passed, golden 7/7, gate passed, build OK.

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
  duration loaded). Pre-existing, outside the listed items, not fixed.
- Line-balance ratio < 1.35: proven on samples only, not all 6,236 verses.
- Font subsetting experiment: not done (outside this task list).
- Golden `UPDATE_LOG.md` starts with this pass; the Phases 0–2 rewrite
  predates the log (documented retroactively in `baselines/README.md`).
