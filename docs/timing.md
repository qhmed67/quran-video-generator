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
`"36:12 rejected: 13 tokens in file, 14 in canonical text"`).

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

| Reciter | Word timing status | Kind | Source & licence | Fetch date | Audio moshaf ID & base (HTTP 200) | Surah 36 delta (timing vs MP3) |
|---|---|---|---|---|---|---|
| Mohammed Al-Lohaidan (`muhammad-al-luhaidan`) | **Yes (`word`)** | `measured` | `its3li/quran-word-timings`, CC0-1.0 | 2026-12-30 | `rid=107`, `moshaf=107` (`cdn.mp3quran.net/audio/muhammad-luhaidan/r1/`) | `857.74 s` vs `861.60 s` (`+3.86 s`, `+0.4%`, known tail after last ayah) |
| Mishari Rashid al-`Afasy (`alafasy`) | **Yes (`word`, derived — NOT verified)** | `derived` | `cpfair/quran-align`, CC-BY-4.0 + `mp3quran` `ayat_timing` (`read=123`) | 2026-12-30 | `rid=123`, `moshaf=123` (`cdn.mp3quran.net/audio/mishary-alafasy/r1/`) | `1058.26 s` vs `1059.81 s` (`+1.55 s`, `+0.15%`, tail after last ayah; was `+51.50 s` / `+5.1%` before derivation) |
| Abdul Basit Abdul Samad (Mujawwad) (`abdul-basit-mujawwad`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=51`, `moshaf=51` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r1/`) | `1683.76 s` vs `2109.29 s` (`+425.53 s`, `+25.3%`) |
| Abdul Basit Abdul Samad (Murattal) (`abdul-basit-murattal`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=51`, `moshaf=53` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/`) | `745.28 s` vs `872.05 s` (`+126.77 s`, `+17.0%`, med scale `1.188`) |
| Abu Bakr al-Shatri (`abu-bakr-al-shaatri`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=4`, `moshaf=4` (`cdn.mp3quran.net/audio/abubakr-shatri/r1/`) | `778.64 s` vs `776.33 s` (`-2.31 s`, `-0.3%` total, **but** per-ayah scale `0.704–1.356` — different recording) |
| Hani ar-Rifai (`hani-ar-rifai`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=89`, `moshaf=89` (`cdn.mp3quran.net/audio/hani-rifai/r1/`) | `788.49 s` vs `864.08 s` (`+75.59 s`, `+9.6%`) |
| Mahmoud Khalil Al-Husary (`husary`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=118`, `moshaf=118` (`cdn.mp3quran.net/audio/mahmoud-husary/r1/`) | `1188.37 s` vs `1430.63 s` (`+242.26 s`, `+20.4%`) |
| Mahmoud Khalil Al-Husary (Muallim) (`husary-muallim`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=118`, `moshaf=332` (`cdn.mp3quran.net/audio/mahmoud-husary/r6/`) | `1107.89 s` vs `1592.50 s` (`+484.61 s`, `+43.7%`) |
| Mohammad al-Tablaway (`mohammad-al-tablaway`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=106`, `moshaf=106` (`cdn.mp3quran.net/audio/muhammad-tablawi/r1/`) | `829.37 s` vs `896.53 s` (`+67.16 s`, `+8.1%`) |
| Muhammad Siddiq al-Minshawi (Mujawwad) (`minshawy-mujawwad`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=112`, `moshaf=113` (`cdn.mp3quran.net/audio/muhammad-minshawi/r2/`) | `1514.45 s` vs `1904.38 s` (`+389.93 s`, `+25.7%`) |
| Muhammad Siddiq al-Minshawi (Murattal) (`minshawy-murattal`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=112`, `moshaf=112` (`cdn.mp3quran.net/audio/muhammad-minshawi/r1/`) | `862.77 s` vs `952.67 s` (`+89.90 s`, `+10.4%`) |
| Saood ash-Shuraym (`saood-ash-shuraym`) | No (`no-word-timing`) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | `rid=31`, `moshaf=31` (`cdn.mp3quran.net/audio/saud-shuraim/r1/`) | `569.97 s` vs `617.20 s` (`+47.23 s`, `+8.3%`) |
| Abdurrahmaan as-Sudais (`cpfair/quran-align`) | No (skipped: crash dump, invalid JSON) | `none` | `cpfair/quran-align`, CC-BY-4.0 | 2026-12-30 | N/A | N/A |
| QF chapter reciters (14 listed live via Route B) | Yes (per-surah via API; not bundled) | API | `api.quran.com/api/v4`, licence UNKNOWN | 2026-12-30 (live) | Served per response | N/A |

### Part 2 choice — Option B (`CHOSEN`), and why not Option A

- **Option A (`everyayah.com` per-ayah MP3s)**: all 11 folders return HTTP 200 on `036001.mp3`, but switching requires refactoring `CaptionTimeline`, `resolveTiming`, `src/audio/engine.ts` (gapless multi-file playback), and `src/export/exporter.ts` (fetching/decoding/concatenating up to 286 MP3s per surah). Per-ayah MP3s still carry `+0.15 s` to `+0.95 s` trailing silence (`MEASURED` on Alafasy `36:1..83`).
- **Option B (`mp3quran` `ayat_timing` derivation, `CHOSEN`)**: all 12/12 reciters exist in `mp3quran.net/api/v3/ayat_timing/reads` (`soar_count=114`, exact `folder_url` match). Zero player/exporter architecture change. Implemented first for **`alafasy`** (`read=123`, `tools/timing/derive-ayat-timing.ts`, 114/114 surahs derived; surah-36 `scale` `0.994–1.077`, median `1.017`; full-Quran `scale` `0.5711–3.6711`, median `1.0188`).
- **Honest cross-check (`MEASURED` on Alafasy surah 36)**:
  - Waveform onsets (`tools/timing/check-boundary.py` on `036.mp3`): `36:1` w1 `+60 ms`, `36:20` w1 `+40 ms`, `36:42` w1 `+30 ms`, `36:65` w1 `+20 ms`, `36:83` w1 `+20 ms` — **zero drift** across 17.6 min. Re-confirmed 2026-12-30 with the shipped derivation: `36:1` `+60 ms`, `36:41` `+40 ms`, `36:42` `+30 ms`, `36:81` `+180 ms` (weakest baseline, `0.0170` — threshold artefact, not drift), `36:83` `+20 ms`; mean `66 ms`, max `180 ms`, still inside the M3 budget (`150 ms` mean / `400 ms` p95). Mid-ayah word boundaries have no pause to detect, so only ayah-initial words are checkable this way.
  - Within-ayah cross-check vs `api.quran.com/api/v4/chapter_recitations/7/36` (724 words): proportional scaling gives **mean `212.0 ms` / p95 `974.0 ms`** (shift-only gives mean `157.8 ms` / p95 `855.0 ms`). Derived timelines are therefore explicitly marked `kind: "derived"`, **never** verified.
- The other 10 mismatched reciters remain honestly marked `no-word-timing` until derived and waveform-checked per reciter.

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
