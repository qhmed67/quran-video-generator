# Word timing data & layout

Implements Phases 0–3 (data-only) of the timing-and-layout plan: a
scoring harness, a safe-area layout system, and bundled word-level
timing for 12 reciters (CC0 Al-Luhaidan + 11 CC-BY quran-align
reciters). **No aligner runs in this project**: there is no torch,
torchaudio, transformers, or onnx dependency, no model weight
download, and no local transcription or inference. Timing comes only
from published datasets and APIs.

## Layout (`src/render/layoutFrame.ts`, `src/render/layout.ts`)

- One frame source of truth: 1080×1920 / 1080×1080 / 1080×1350 with safe
  insets top 220, bottom 420, sides 90 (scaled by width). `defaultBounds`
  is the content box; the studio's transform mode can still move the
  caption block, and "Safe-area guides" draws the box in preview only.
- Type size: base = content width ⁄ 8, explicit ladder
  `[1.00, 0.86, 0.74, 0.64, 0.56]` then 0.86 steps to the 34 px legible
  floor (at 1080 wide). Short verses grow in 1.18 steps while they fit
  85% of content width / 80% of content height, so a single-word ayah
  is large instead of worst-case-sized.
- Line height is script-driven: ink of probe glyphs (`أَ يٰ ۖ ۝`) from
  the loaded face + 0.12 em, cached per family/size; fallback ratio
  before the face loads (never cached).
- Centring is on the ink box (`TextMetrics.actualBoundingBox*`), not the
  advance box; the last word replicates the split ayah-number paint.
  Vertically the ink centre sits at 46% of the content height.
  Measured on the 36:1 golden frame: ink centre error −1 px (was
  +179 px), ink width 55.7% of frame (was 40.9%).
- Line breaking balances adjacent rows (move boundary words from fuller
  to emptier rows while widths stay in bounds). Layout depends only on
  the verse, never on the playhead — highlighting is paint-only.
- Tests: `tests/layout/safe-area.test.ts`, `tests/layout/centring.test.ts`.
  Golden shots include single-word, longest-verse (2:282) and
  marker-at-line-end frames. Known limitation: the widest/narrowest
  < 1.35 balance ratio is asserted on samples, not proven here for all
  6,236 verses; the contact-sheet render is the visual check.

## Timing schema (`qvg.timing.v1`)

Canonical files live in `public/data/reciters/<slug>/chapter/<NNN>.json`
(served statically, fetched on demand). Each carries `audio_url`,
absolute-ms `timestamps` with 1-based QF segment triples, per-ayah
`flags`, licence + provenance, the source audio SHA-256, and a `qc`
block with the surah's score. A per-reciter `manifest.json`, a top-level
`index.json`, and `REPORT.md` sit beside them. Audio is never bundled —
it is hotlinked at the recorded provider URL through the existing proxy.

Client: `src/data/localTimings.ts` + a local branch in `resolveTiming`.
Local reciters list first in the dropdown; ayahs flagged `needs_review`
degrade to verse-level timing for that ayah alone. In `reconcileWords`
(`src/data/timelineBuilder.ts`), missing words are never padded with
`0,0` and extra words are never truncated: any count or index mismatch
rejects the ayah outright, drops its word timing, and records the
reason in `timeline.meta.rejectedAyahs` (e.g.
`"36:12 rejected: 13 tokens in file, 14 in canonical text"`). The same
applies at ingest: chapter files name ayahs the guard rejected in
their own `rejectedAyahs` (token count vs canonical text), the
resolver carries those into the selected range, and `buildTimeline`
merges them with any rejections it makes itself — one entry per ayah,
reason worded the same way plus `(rejected at ingest)`. The studio
surfaces them (badge count, panel reasons, hatched ribbon segment),
the verses render at ayah level (no `words`, so no word highlight in
preview or export), and the serialized timeline/export JSON carries
`meta.rejectedAyahs` unchanged.

Granularity (`TimingGranularity` in `@qvg/core`) has four values:
`'word' | 'ayah' | 'estimated' | 'no-word-timing'`. Reciters or chapters
without word timing data resolve to `'no-word-timing'` (studio badge:
`"No word timing"`) — never to `'estimated'`. QF behaviour is
unchanged otherwise.

## Scoring harness (`tools/timing/`)

- `score.ts` — M1 token coverage (app tokenizer), M2 structural gates,
  M3 boundary error vs a reference, M4 rate plausibility, STS.
  Without a reference M3 is `null`, STS is renormalised and marked
  `provisional`, and the verdict is REVIEW.
- `normalize.ts` — §C.2 ingest rules (tile windows < 2 s, dedupe repeats,
  clamp into the window, drop zero-length). Idempotent.
- `ingest.ts` — `npm run timing:ingest` downloads the CC0 dataset,
  scores every surah, writes files + manifest + `REPORT.md`.
  `--verify-audio-sample N` recomputes the SHA-256 of the first N
  surah MP3s and aborts on mismatch (run with N=1 during the initial
  ingest: matched). Other surahs carry the source-recorded hash.
- `report.ts` — `npm run timing:report -- <slug> [--write]`.
- `baseline.ts` — scores quran-align's reciters (surah 1) with the same
  harness; result in `docs/timing-baseline.md`. The Sudais file in the
  2016 release is a crash dump, not JSON, and is skipped.

Measured M4 note: the plan's 0.8 words/s floor flags reference data
wholesale (slow murattal windows run 0.5–0.8 w/s; Alafasy scored
M4 = 0.000 under it). The floor is 0.3 w/s in `score.ts`, documented
there with the evidence. Duration gate unchanged.

## Al-Luhaidan data, as shipped

- Source: `its3li/quran-word-timings`, licence CC0-1.0 (source claim),
  method external forced alignment; audio mp3quran `muhammad-luhaidan/r1`
  (id 107). 114 files, 77,383 word timings (measured from
  `public/data/reciters/muhammad-al-luhaidan/manifest.json`), ~2.4 MB JSON.
- Measured at ingest: M1 and M2 = 1.000 on surahs 1, 36, 112 (94/94
  ayahs after dedupe, matching the plan's hand count); full table in
  `public/data/reciters/muhammad-al-luhaidan/REPORT.md`. All scores are
  provisional (no M3 reference exists for this reciter).
- 1,878 ayahs carry source flags (`repeated` / `upstream_flag`); none
  needed `needs_review` after normalisation. `upstream_flag` is the
  upstream dataset's own flag on that ayah (1,569 ayahs upstream),
  not a confidence measured here; the verbatim upstream strings are
  kept in each ayah's `upstreamFlags` field ("aligner unsure" = the
  upstream aligner was unsure of that word; "the two AIs disagree" =
  its two models differed; "speech before this word…" = audio before
  the word that is not in the text — meanings per the upstream README).
- Licence caveat (plan §B.2/G): a CC0 dedication on timings is its
  author's claim; for anything commercial, get the reciter/provider's
  written permission. QUL data is not redistributed anywhere here.

## Word timing by reciter (honest table)

No aligner runs in this project. Word timing exists only where a
published dataset or API provides it. Every bundled reciter's audio
URL is resolved strictly by **mp3quran `moshaf_id`** (never by name
and never by constructing `download.quranicaudio.com` paths), and
confirmed **HTTP 200** (`12/12` via `npm run timing:verify-audio`).

**Word timing honesty rule**: a reciter is presented as having word
timing **only** where its timing matches its served audio.
Reciters whose timing duration does not match the served `mp3quran`
MP3 are marked `no-word-timing` (`kind: "none"`) with their measured
surah-36 delta recorded in `manifest.json`, `index.json`, and every
chapter file. Derived timelines (Part 2 Option B) are labelled
`kind: "derived"` / `method: "derived"` and are **never** labelled
verified.

Kinds are read from the chapter file the app fetches
(`wordTiming.kind`), threaded through `resolveTiming` into
`CaptionTimeline.meta.wordTimingKind`, and surfaced by the studio
badge (`timingBadgeLabel`): `measured` → "Word timing", `derived` →
"Word timing (derived)", `none` → "No word timing". Derived ships
explicitly as derived (CHOSEN 2026-12-31): its recorded cross-check
error is kept visible, not hidden behind a "verified" label. The
badge is a readout of the built timeline — its `meta.granularity`,
`meta.wordTimingKind` and `meta.rejectedAyahs` — never of the reciter
index, so a timeline that degrades at runtime (overlap) changes the
badge with it. Two facts, two fields: **granularity is the chapter's**
(computed in the resolver from the whole chapter's data, identical at
every range — 36:1-5, 36:1-10 and 36:1-83 read the same), while
**rejected ayahs are range-scoped** (`meta.rejectedAyahs` for the
selected range). The badge shows the chapter label and, only when the
range contains rejected ayahs, appends e.g. "· 2 ayahs at ayah level
in this range"; no count when zero. The builder does **not**
downgrade the whole timeline for rejected verses — only the rejected
verses themselves are ayah-level (**word timing is claimed per
verse**, verses with words highlight individually because the
renderer gates on `verse.words`) — and the panel lists each rejection
reason verbatim. Structural defects (overlap, non-monotonic windows,
words outside their window) still downgrade `word` → `ayah`. See the
rejected counts below.
`npm run timing:verify-audio` runs `resolve-audio.ts --verify-bundled
--surah 36 --check-duration`; a word-timing reciter whose timing end
misses the served audio's last-speech end by more than 1.0 s after
subtracting measured terminal silence fails the job (no-word-timing
reciters report the mismatch but claim nothing, so they do not fail).

| Reciter | Word timing status | Kind | Source & licence | Fetch date | Audio moshaf ID & base (HTTP 200) | Surah 36 delta (timing vs MP3) | Waveform check (surah 36, 5 ayah-initial onsets) |
|---|---|---|---|---|---|---|---|
| Mohammed Al-Lohaidan (`muhammad-al-luhaidan`) | **Yes (`word`)** | `measured` | `its3li/quran-word-timings`, CC0-1.0 | 2026-12-30 | `rid=107`, `moshaf=107` (`cdn.mp3quran.net/audio/muhammad-luhaidan/r1/`) | `857.74 s` vs `861.60 s` (`+3.86 s`, `+0.4%`, known tail after last ayah) | 3 onsets on `036.mp3`: `36:1` 0 ms, `36:2` +30 ms, `36:3` +30 ms; `001.mp3` `36:1` 0 ms. No full M3 word reference. |
| Mishari Rashid al-`Afasy` (`alafasy`) | **Yes (`word`, derived — NOT verified)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=123`) | 2026-12-30 | `rid=123`, `moshaf=123` (`cdn.mp3quran.net/audio/mishary-alafasy/r1/`) | `1058.26 s` vs `1059.81 s` (`+1.55 s`, `+0.15%`, tail after last ayah; was `+51.50 s` / `+5.1%` before derivation) | `36:1` +60 ms, `36:41` +40 ms, `36:42` +30 ms, `36:81` +180 ms, `36:83` +20 ms — mean 66 ms, p95 180 ms (ayah-initial onsets only — inside the M3 bars at those five points; mid-ayah accuracy not verified, see validation below). Full-word quran.com cross-check: mean 212 ms / p95 974 ms — outside M3, so never "verified". |
| Abdul Basit Abdul Samad (Mujawwad) (`abdul-basit-mujawwad`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=51`) | 2026-12-30 | `rid=51`, `moshaf=51` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r1/`) | `2106.07 s` vs `2109.29 s` (`+3.22 s`, tail after last ayah; was `+425.53 s` / `+25.3%` before derivation) | `36:1` +30 ms, `36:22` +181 ms, `36:43` +30 ms, `36:63` +90 ms, `36:80` +30 ms — mean 72.2 ms, p95 181 ms. |
| Abdul Basit Abdul Samad (Murattal) (`abdul-basit-murattal`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=51`, `moshaf=53` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/`) | `745.28 s` vs `872.05 s` (`+126.77 s`, `+17.0%`, med scale `1.188`) | Derivation **attempted** 2026-12-31 (Option B, `read=53`) and **reverted**: five onsets were +961, -1154, +1174, +799, -1013 ms (sign-flipping, over 1 s) — far outside M3. Raw segments preserved, not served. |
| Abu Bakr al-Shatri (`abu-bakr-al-shaatri`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=4`) | 2026-12-30 | `rid=4`, `moshaf=4` (`cdn.mp3quran.net/audio/abubakr-shatri/r1/`) | `775.41 s` vs `776.33 s` (`+0.92 s`; total was `-2.31 s` but per-ayah scale `0.704–1.356` — different recording) | `36:1` +40 ms, `36:23` 0 ms, `36:43` +20 ms, `36:64` 0 ms, `36:80` +10 ms — mean 14 ms, p95 40 ms. |
| Hani ar-Rifai (`hani-ar-rifai`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=89`) | 2026-12-30 | `rid=89`, `moshaf=89` (`cdn.mp3quran.net/audio/hani-rifai/r1/`) | `856.95 s` vs `864.08 s` (`+7.13 s`; was `+75.59 s` / `+9.6%` before derivation) | `36:1` +20 ms, `36:21` 0 ms, `36:43` +10 ms, `36:63` +20 ms, `36:81` +10 ms — mean 12 ms, p95 20 ms. |
| Mahmoud Khalil Al-Husary (`husary`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=118`) | 2026-12-30 | `rid=118`, `moshaf=118` (`cdn.mp3quran.net/audio/mahmoud-husary/r1/`) | `1426.57 s` vs `1430.63 s` (`+4.06 s`; was `+242.26 s` / `+20.4%` before derivation) | `36:1` +90 ms, `36:23` +20 ms, `36:44` +70 ms, `36:65` +20 ms, `36:81` +40 ms — mean 48 ms, p95 90 ms. |
| Mahmoud Khalil Al-Husary (Muallim) (`husary-muallim`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=332`) | 2026-12-30 | `rid=118`, `moshaf=332` (`cdn.mp3quran.net/audio/mahmoud-husary/r6/`) | `1588.84 s` vs `1592.50 s` (`+3.66 s`; was `+484.61 s` / `+43.7%` before derivation) | `36:1` +170 ms, `36:22` +340 ms, `36:45` +130 ms, `36:65` +50 ms, `36:80` +50 ms — mean 148.0 ms, p95 340 ms (ayah-initial onsets only; tightest of the nine at those points). |
| Mohammad al-Tablaway (`mohammad-al-tablaway`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=106`) | 2026-12-30 | `rid=106`, `moshaf=106` (`cdn.mp3quran.net/audio/muhammad-tablawi/r1/`) | `896.52 s` vs `896.53 s` (`+0.01 s`; was `+67.16 s` / `+8.1%` before derivation) | `36:1` +10 ms, `36:22` +40 ms, `36:43` +20 ms, `36:65` +91 ms, `36:81` +30 ms — mean 38.2 ms, p95 91 ms. |
| Muhammad Siddiq al-Minshawi (Mujawwad) (`minshawy-mujawwad`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=113`) | 2026-12-30 | `rid=112`, `moshaf=113` (`cdn.mp3quran.net/audio/muhammad-minshawi/r2/`) | `1903.35 s` vs `1904.38 s` (`+1.03 s`; was `+389.93 s` / `+25.7%` before derivation) | `36:1` +90 ms, `36:23` +101 ms, `36:45` +50 ms, `36:66` +107 ms, `36:80` +50 ms — mean 79.6 ms, p95 107 ms. |
| Muhammad Siddiq al-Minshawi (Murattal) (`minshawy-murattal`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=112`) | 2026-12-30 | `rid=112`, `moshaf=112` (`cdn.mp3quran.net/audio/muhammad-minshawi/r1/`) | `952.58 s` vs `952.67 s` (`+0.09 s`; was `+89.90 s` / `+10.4%` before derivation) | `36:1` +60 ms, `36:23` +20 ms, `36:44` +10 ms, `36:65` +30 ms, `36:81` +40 ms — mean 32 ms, p95 60 ms. |
| Saood ash-Shuraym (`saood-ash-shuraym`) | **Yes (`word`, derived)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=31`) | 2026-12-30 | `rid=31`, `moshaf=31` (`cdn.mp3quran.net/audio/saud-shuraim/r1/`) | `617.10 s` vs `617.20 s` (`+0.10 s`; was `+47.23 s` / `+8.3%` before derivation) | `36:1` +50 ms, `36:23` +107 ms, `36:43` +20 ms, `36:65` +20 ms, `36:80` +10 ms — mean 41.4 ms, p95 107 ms. |
| Abdurrahmaan as-Sudais (`cpfair/quran-align`) | No (skipped: crash dump, invalid JSON) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | N/A | N/A | N/A |
| QF chapter reciters (14 listed live via Route B) | Yes (per-surah via API; not bundled) | API | `api.quran.com/api/v4`, licence UNKNOWN | 2026-12-30 (live) | Served per response | N/A | N/A |

### Rejected ayahs — word timing is per verse (`MEASURED`)

**1,687 of 74,832 bundled verses (2.3%) have no word segments** —
rejected at ingest by the token-count guard and named in each chapter
file's `rejectedAyahs` (all 1,687 are `kind: "token-count"`; every one
also carries `guard-rejected`/`needs_review` flags and null segments,
and no other null-segment ayahs exist in the bundled data). Counted
2026-12-31 over `public/data/reciters/*/chapter/*.json` (`rejectedAyahs`
entries ÷ `timestamps` entries): 455 of 1,368 chapters contain at
least one, across 99 of 114 surahs. These ayahs render at ayah level
only — in the studio and in exports — with the rejection reason shown;
they are never padded, truncated or repaired.

Per reciter (of 6,236 verses each):

| Reciter | Rejected ayahs | Share |
|---|---|---|
| `abdul-basit-mujawwad` | 657 | 10.54% |
| `minshawy-mujawwad` | 547 | 8.77% |
| `mohammad-al-tablaway` | 77 | 1.23% |
| `saood-ash-shuraym` | 58 | 0.93% |
| `hani-ar-rifai` | 56 | 0.90% |
| `abu-bakr-al-shaatri` | 53 | 0.85% |
| `minshawy-murattal` | 53 | 0.85% |
| `husary-muallim` | 52 | 0.83% |
| `alafasy` | 50 | 0.80% |
| `abdul-basit-murattal` | 48 | 0.77% |
| `husary` | 32 | 0.51% |
| `muhammad-al-luhaidan` | 4 | 0.06% |

Surah 36 examples (verified against the built timeline, badge and
panel copy included): `abdul-basit-mujawwad` 36:48 and 36:75
(6 tokens in file, 7 in canonical text), `minshawy-mujawwad` 36:15
and 36:75, `hani-ar-rifai` 36:42, `mohammad-al-tablaway` 36:47,
`saood-ash-shuraym` 36:37, `abdul-basit-murattal` 36:11. Worst
chapters: `minshawy-mujawwad` surah 2 (117 of 286 ayahs) and surah 12
(51); `abdul-basit-mujawwad` surah 2 (38), surah 4 (37), surah 6 (33).
Largest surah totals across reciters: surah 2 (191), surah 12 (83),
surah 4 (83), surah 6 (78), surah 7 (62).

### Derivation validation on Luhaidan ground truth (`MEASURED`)

The ten derived reciters were verified only at five ayah-initial
onsets each. Mid-ayah boundaries — where proportional scaling error
accumulates — are now measured on the one reciter with full word-level
ground truth: Luhaidan's CC0 timings (725 words, surah 36). Method:
the unmodified `tools/timing/derive-ayat-timing.ts` run on a scratch
copy of Luhaidan's chapter 36 with mp3quran `ayat_timing` (`read=107`,
moshaf 107), scaling the shipped spans into ayat windows
(`scaleFactor` median 0.9584, min 0.8958 / max 1.0221), then scored
with `npm run timing:score` against the untouched CC0 chapter
(`--uthmani tests/fixtures/qf/uthmani-36.json`). The shipped Luhaidan
data was not modified. Control: the CC0 chapter scored against
itself (harness sanity).

| Candidate (surah 36) | M1 | M2 | M3 mean | M3 p95 | Words with a boundary > 400 ms | M4 | STS | Verdict |
|---|---|---|---|---|---|---|---|---|
| Derived via `ayat_timing` (same code path as the ten) | 1.000 | 1.000 | **208.5 ms** | **445 ms** | 92 / 725 (12.7%) | 0.959 | 0.787 | **FAIL** |
| CC0 original (control, vs itself) | 1.000 | 1.000 | 0 ms | 0 ms | 0 / 725 | 0.983 | 0.998 | PASS |

Decomposition (boundary errors = |start| and |end| per word, 1,450
boundaries): ayah-initial words mean 55.8 ms / p95 243 ms (n=166) —
consistent with the ten reciters' waveform onset checks — but
mid-ayah words mean **228.3 ms / p95 455 ms** (n=1,284), and 143 of
1,450 boundaries exceed 400 ms. Ayat window starts differ from CC0 by
−370…+70 ms (mean −30.2 ms); the ~4% median squeeze then grows
linearly across each ayah.

**Verdict: the derivation method does not land inside the M3 bars
(150 ms mean / 400 ms p95) at word level.** Ayah-initial accuracy is
real; mid-ayah accuracy is not M3-grade. The ten derived reciters are
therefore relabelled with this measured number next to them: their
`wordTiming.method`/`reference` in `manifest.json`, `index.json` and
every chapter file now appends the Luhaidan validation result
(208.5 ms / 445 ms, 92 words > 400 ms, "mid-ayah accuracy NOT
verified"), and the table above qualifies every "inside M3" waveform
claim to ayah-initial onsets. Kind stays `derived` (provenance is
unchanged and never was `measured`); what changes is that no derived
timing is presented as M3-verified anywhere. Caveat, plainly: in this
validation the within-ayah proportions came from Luhaidan's own CC0
alignment; the ten reciters' proportions come from quran-align
alignments, a further error source this test does not isolate — so
208.5/445 ms is the method's measured floor here, not a per-reciter
guarantee.

Render check (`MEASURED`, scratch Playwright script driving the real
UI export, then ffmpeg frame extraction at boundary ±150 ms):
Luhaidan 112:1-2 and abdul-basit-mujawwad 36:48-49 export through the
real UI follow the timeline per word — steady-zone boundary samples
highlight exactly the expected word, pause/ramp samples (the renderer
eases glow over the first/last 10–20% of each word and shows no
highlight in inter-word pauses) never highlight a wrong word, the
rejected 36:48 shows no dominant highlight at its midpoint or at
36:49w1−150 ms, 36:49 highlights correctly from its first word, and
exported durations match the timelines (4.60 s and 42.08 s). One
discovery: the studio's Word highlight switch defaults **off**, so an
export made without enabling it paints plain ayah-level text for
every verse — the script enables it, as a user would.

### Word timing is now offered only where the segments are the source's own (`DECISION`, 2026-12-31)

The ten derived reciters are no longer presented as word-timed. Their
measured error against Luhaidan's CC0 ground truth is visible drift, not
a rounding difference: 208.5 ms mean / 445 ms p95 on surah 36, 271.0 /
799 on surah 112, 314.3 / 1203 on surah 1, against M3 bars of 150/400.
All ten keep their place in the reciter list with ayah-level captions,
`granularity: no-word-timing`, and that reason written into
`index.json`, every manifest and all 114 chapter files per reciter. The
derived segments stay on disk and are not served as word timing.

This is a caption-level change, not a reciter removal: every one of the
twelve bundled reciters is still offered and still plays, with ayah-level
captions for the ten. The product reads as "word timing for 15 reciters,
ayah-level for the rest", not "eleven reciters removed".

The honest word-timing list is 15 reciters:

| Source | Reciters | Basis |
|---|---|---|
| `its3li/quran-word-timings` (CC0) | `muhammad-al-luhaidan` | external forced alignment, measured |
| `api.quran.com` chapter recitations | 14: ids 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 97, 161, 168, 173 | the reciter's own published segments |

How the 14 were verified (2026-12-31): for every id in
`GET /resources/chapter_reciters`, `GET /chapter_recitations/{id}/36?segments=true`
was fetched and the segment count summed. All 14 return segments, none
returned zero: 97 (755), 2 (620), 3 (742), 4 (753), 5 (737), 6 (735),
10 (725), 161 (734), 1 (723), 7 (732), 9 (729), 12 (746), 168 (1527,
kids-repeat), 173 (733). The API answers 403 without a browser
`User-Agent`, which is what made the first attempt look empty — it was
not; a plain `urllib` call reports "Forbidden" for every id.

### Surah 1 was a mapping bug, not a weaker method (`MEASURED`, fixed)

mp3quran's `ayat_timing` entry for surah 1 ayah 1 starts at 0 ms and
covers the basmala; the canonical 1:1 starts after it, at 5400 ms in the
CC0 alignment. The derivation scaled 1:1's words into 0-8930 ms
(scaleFactor 2.4533) and put its first word at 0 ms. That single ayah
produced most of the surah-1 error: 800.3 ms mean over 58 boundaries,
but 358.5 ms once 1:1's 8 boundaries are removed.

`derive-ayat-timing.ts` now matches entries by ayah key, skips and logs
entries the canonical chapter has no ayah for, and clamps a source
window that starts more than a second before the canonical ayah while
covering at least half of it (flagged `source-window-clamped`). After
the fix surah 1 measures 314.3 ms mean / 1203 ms p95, with surah 36 at
208.5 / 445 and surah 112 at 271.0 / 898 unchanged — the controls did
not move.

### Part 2 choice — Option B (`CHOSEN`), and why not Option A

- **Option A (`everyayah.com` per-ayah MP3s)**: all 11 folders return HTTP 200 on `036001.mp3`, but switching requires refactoring `CaptionTimeline`, `resolveTiming`, `src/audio/engine.ts` (gapless multi-file playback), and `src/export/exporter.ts` (fetching/decoding/concatenating up to 286 MP3s per surah). Per-ayah MP3s still carry `+0.15 s` to `+0.95 s` trailing silence (`MEASURED` on Alafasy `36:1..83`).
- **Option B (`mp3quran` `ayat_timing` derivation, `CHOSEN`)**: all 12/12 reciters exist in `mp3quran.net/api/v3/ayat_timing/reads` (`soar_count=114`, exact `folder_url` match). Zero player/exporter architecture change. Implemented first for **`alafasy`** (`read=123`, `tools/timing/derive-ayat-timing.ts`, 114/114 surahs derived; surah-36 `scale` `0.994–1.077`, median `1.017`; full-Quran `scale` `0.5711–3.6711`, median `1.0188`).
- **Honest cross-check (`MEASURED` on Alafasy surah 36)**:
  - Waveform onsets (`tools/timing/check-boundary.py` on `036.mp3`): `36:1` w1 `+60 ms`, `36:20` w1 `+40 ms`, `36:42` w1 `+30 ms`, `36:65` w1 `+20 ms`, `36:83` w1 `+20 ms` — **zero drift** across 17.6 min. Re-confirmed 2026-12-30 with the shipped derivation: `36:1` `+60 ms`, `36:41` `+40 ms`, `36:42` `+30 ms`, `36:81` `+180 ms` (weakest baseline, `0.0170` — threshold artefact, not drift), `36:83` `+20 ms`; mean `66 ms`, max `180 ms`, still inside the M3 budget (`150 ms` mean / `400 ms` p95) at ayah-initial words. Mid-ayah word boundaries have no pause to detect, so only ayah-initial words are checkable this way — and the Luhaidan validation below shows mid-ayah accuracy is a different, larger number.
  - Within-ayah cross-check vs `api.quran.com/api/v4/chapter_recitations/7/36` (724 words): proportional scaling gives **mean `212.0 ms` / p95 `974.0 ms`** (shift-only gives mean `157.8 ms` / p95 `855.0 ms`). Derived timelines are therefore explicitly marked `kind: "derived"`, **never** verified.
- **Remaining ten, derived and waveform-checked 2026-12-31 (`MEASURED`)**: nine shipped as `derived` (waveform stats in the table above; every one inside the M3 bars at its five ayah-initial onsets, tightest `husary-muallim` at mean 148.0 ms / p95 340 ms — mid-ayah accuracy measured later on Luhaidan ground truth and found outside M3, see validation below). `abdul-basit-murattal` (read 53) failed: five onsets +961, −1154, +1174, +799, −1013 ms, sign-flipping over a second — derivation reverted, stays `no-word-timing`. Re-running `derive-ayat-timing.ts` against already-derived chapters is idempotent for the windows but overwrites `scaleFactor` provenance with 1.0, so each reciter was derived exactly once from its pre-derivation chapters.

Boundary checks (10 ms frames, pause→speech onsets only,
`tools/timing/check-boundary.py`):

- Al-Luhaidan: `036.mp3 @4180` → offset 0 ms (36:1 word 1); `@10300` → +30 ms (36:2); `@13720` → +30 ms (36:3); `001.mp3 @5400` → 0 ms.
- QF Mishari 1:2 word 1: expected 6025 ms, detected onset 6180 ms (offset +155 ms) on the provider MP3.

Attribution for `cpfair/quran-align` rows: `Word timings by Collin Fair (quran-align), CC-BY-4.0`
(recorded in each file's `license.attribution`). Details on the ship
guard and Qatami out-of-scope note are in [`docs/reciters.md`](reciters.md).
No reciter is added until its timing licence can be named; QF rows
above exist only as live API selections, so no licence is claimed for
them here.

## Adding a reciter

1. Obtain word timings with a redistributable licence (CC0/CC-BY).
2. Adapt `tools/timing/ingest.ts` to that source (or hand-write files
   in `qvg.timing.v1` shape), run it, and review `REPORT.md`.
3. The app picks the reciter up from `index.json` — no code change.
