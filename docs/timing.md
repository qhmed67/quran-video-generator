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
confirmed **HTTP 200** on surah 1 (and checked on surah 36) before
being written into the manifest. **12/12 bundled reciters have
verified HTTP 200 audio** (`npm run timing:verify-audio`).

| Reciter | Word timing exists? | Source | Licence | Fetch date | Audio moshaf ID & base (HTTP 200) |
|---|---|---|---|---|---|
| Abdul Basit Abdul Samad (Mujawwad) (`abdul-basit-mujawwad`) | Yes (114/114 surahs, 64,685 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=51`, `moshaf=51` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r1/`) |
| Abdul Basit Abdul Samad (Murattal) (`abdul-basit-murattal`) | Yes (114/114 surahs, 76,620 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=51`, `moshaf=53` (`cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/`) |
| Abu Bakr al-Shatri (`abu-bakr-al-shaatri`) | Yes (114/114 surahs, 76,289 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=4`, `moshaf=4` (`cdn.mp3quran.net/audio/abubakr-shatri/r1/`) |
| Hani ar-Rifai (`hani-ar-rifai`) | Yes (114/114 surahs, 76,340 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=89`, `moshaf=89` (`cdn.mp3quran.net/audio/hani-rifai/r1/`) |
| Mahmoud Khalil Al-Husary (`husary`) | Yes (114/114 surahs, 76,763 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=118`, `moshaf=118` (`cdn.mp3quran.net/audio/mahmoud-husary/r1/`) |
| Mahmoud Khalil Al-Husary (Muallim) (`husary-muallim`) | Yes (114/114 surahs, 76,472 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=118`, `moshaf=332` (`cdn.mp3quran.net/audio/mahmoud-husary/r6/`) |
| Mishari Rashid al-`Afasy (`alafasy`) | Yes (114/114 surahs, 76,325 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=123`, `moshaf=123` (`cdn.mp3quran.net/audio/mishary-alafasy/r1/`) |
| Mohammad al-Tablaway (`mohammad-al-tablaway`) | Yes (114/114 surahs, 75,974 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=106`, `moshaf=106` (`cdn.mp3quran.net/audio/muhammad-tablawi/r1/`) |
| Mohammed Al-Lohaidan (`muhammad-al-luhaidan`) | Yes (114/114 surahs, 77,383 words) | `its3li/quran-word-timings` | CC0-1.0 (source dedication) | 2026-12-30 | `rid=107`, `moshaf=107` (`cdn.mp3quran.net/audio/muhammad-luhaidan/r1/`) |
| Muhammad Siddiq al-Minshawi (Mujawwad) (`minshawy-mujawwad`) | Yes (114/114 surahs, 65,203 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=112`, `moshaf=113` (`cdn.mp3quran.net/audio/muhammad-minshawi/r2/`) |
| Muhammad Siddiq al-Minshawi (Murattal) (`minshawy-murattal`) | Yes (114/114 surahs, 76,241 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=112`, `moshaf=112` (`cdn.mp3quran.net/audio/muhammad-minshawi/r1/`) |
| Saood ash-Shuraym (`saood-ash-shuraym`) | Yes (114/114 surahs, 76,395 words) | `cpfair/quran-align` (release-2016-11-24) | CC-BY-4.0 | 2026-12-30 | `rid=31`, `moshaf=31` (`cdn.mp3quran.net/audio/saud-shuraim/r1/`) |
| Abdurrahmaan as-Sudais (`cpfair/quran-align`) | No (skipped: file in 2016-11-24 release is a crash dump, not valid JSON) | `cpfair/quran-align` | CC-BY-4.0 | 2026-12-30 | N/A |
| QF chapter reciters (14 listed live via Route B, e.g. Mishary Rashid Alafasy) | Yes (per-surah via API; not bundled) | `api.quran.com/api/v4` `chapter_recitations` (Route B, no auth) | UNKNOWN — not named in API responses measured | 2026-12-30 (live) | Served per response |
| Reciters with no word segments in API / local data (e.g. Qatami / unaligned reciters) | No (`no-word-timing`) | None | N/A | N/A | N/A |

**Important sync caveat (`MEASURED` on surah 1 via `ffprobe`)**:
Al-Luhaidan's timings match the mp3quran surah MP3 duration directly
(`ch=43.80 s`, `mp3=43.81 s`, diff `+0.01 s`). The 11 `quran-align`
datasets are ayah-relative spans tiled contiguously without surah-level
pauses/silence, so their chapter duration is shorter than the full
mp3quran surah MP3 (e.g. Alafasy `ch=43.01 s` vs `mp3=51.93 s`, diff
`+8.92 s`; Minshawy Mujawwad `ch=94.65 s` vs `mp3=177.43 s`, diff
`+82.78 s`). Audio plays and exports cleanly (`HTTP 200`), and word
sync accuracy against the mp3quran surah files is **UNKNOWN** (no M3
reference yet).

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
