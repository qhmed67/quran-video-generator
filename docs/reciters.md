# Reciters — word-timing sources, licence, guard

Phase 3 (data-only replacement): the app ships word timing only where it
already exists as data or comes from an API. No local model is run, no
alignment is estimated. A reciter with no word-level source is marked
**"no word timing"**, never given an estimated timeline.

## Sources shipped (2026-12-30; word timing withdrawn 2026-12-31)

Twelve reciters are bundled: `public/data/reciters/index.json`, plus one directory per
reciter holding a `manifest.json` and 114 chapter files. **Exactly one of them ships word
timing.** The other eleven ship `wordTiming.kind: "none"` with `granularity:
"no-word-timing"` and render ayah-level captions in the app.

| Reciter | Slug | Source | Licence | Fetch date | Word timing served |
|---|---|---|---|---|---|
| Muhammad Al-Luhaidan | `muhammad-al-luhaidan` | its3li/quran-word-timings (CC0 dedication, upstream forced alignment) | CC0-1.0 | 2026-12-30 | **`word` / `measured`** |
| Abdul Basit (Mujawwad) | `abdul-basit-mujawwad` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, derivation withdrawn 2026-12-31 |
| Abdul Basit (Murattal) | `abdul-basit-murattal` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, derivation reverted (waveform check failed) |
| Abu Bakr al-Shaatri | `abu-bakr-al-shaatri` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Mishary Rashid al-Afasy | `alafasy` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Hani ar-Rifai | `hani-ar-rifai` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Mahmoud Khalil Al-Husary | `husary` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Mahmoud Khalil Al-Husary (Muallim) | `husary-muallim` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Muhammad Siddiq al-Minshawi (Mujawwad) | `minshawy-mujawwad` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Muhammad Siddiq al-Minshawi (Murattal) | `minshawy-murattal` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Mohammad al-Tablaway | `mohammad-al-tablaway` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |
| Sa`ud ash-Shuraym | `saood-ash-shuraym` | quran-align, release-2016-11-24 | CC-BY-4.0 | 2026-12-30 | `no-word-timing` / `none`, withdrawn 2026-12-31 |

Measured at `8668b07`: `muhammad-al-luhaidan` has 114 chapter files with
`granularity: "word"`; each of the other eleven has 0 and 114 with
`granularity: "no-word-timing"`.

### Why the eleven are no longer word-level

Their timing was never measured against their own recording. It was derived: quran-align
word spans scaled into the `mp3quran` `ayat_timing` windows. That derivation was scored
against Luhaidan's CC0 ground truth and missed the M3 bars on every surah tested:
208.5 ms mean / 445 ms p95 on surah 36 (725 words, 92 above 400 ms), 271.0 / 799 on surah
112, 314.3 / 1203 on surah 1. On 2026-12-31 the derived timings were withdrawn: the
reciters stay available with ayah-level captions, the raw segments stay on disk, and
nothing derived is served as word timing. `abdul-basit-murattal` took a different route: its
derivation was reverted after a waveform check showed ayah-initial onsets off by
+961, −1154, +1174, +799 and −1013 ms.

`docs/timing.md` carries the same state in its per-reciter table (the "Word timing
served" column, `no-word-timing` rows marked "withdrawn 2026-12-31"). The two documents
must not disagree again: the manifests under `public/data/reciters/*/manifest.json` are
the source of truth, and a doc change that contradicts them is a bug.

Every shipped chapter file records source, licence and fetch date in its
`license` block (`id`, `attribution`, `source`, `retrievedAt`). The
quran-align zip SHA-256 is verified at ingest
(`5eeb045d8a7895208c94d2d7ec243567f8f550728835411527c4ffa1e789c9b7`).
Attribution required: CC-BY-4.0, Collin Fair, see each file's
`license.attribution`.

### QF API reciters (live, not bundled)

`api.quran.com/api/v4` (Route B, no auth) serves chapter audio with word
segments for the reciters in the live catalog. Probed 2026-12-30: all 14
catalog reciters returned word segments for chapters 1 and 36 (e.g.
reciter 97: 83/83 ayahs with segments). Their licence/attribution is
**UNKNOWN**, not stated in the API responses measured, so nothing is
redistributed; the audio and segments are streamed at runtime only. QF
reciters whose chapter comes back with no timestamps or no word segments
are marked "no word timing" by the resolver from the actual fetch
(`src/data/resolver.ts`: `probeWordTiming`), not from a static list.

### Not shipped

- **Abdurrahmaan as-Sudais** (quran-align `Abdurrahmaan_As-Sudais_192kbps.json`):
  the file in the 2016-11-24 release is not valid JSON (it starts with a
  crash dump, "Crashed Co…"), so the ingest skips it with a log line.
- **Maher al-Muaiqly / Khalifah Al Tunaiji / others not in any of the
  sources above**: no word-level source was found in the API or the
  ingested datasets.

## Qatami — out of scope

**Maher al-Muaiqly (Qatami) is out of scope.** He is not in the QF
chapter-reciter catalog probed 2026-12-30, has no word timings in the
CC0 Luhaidan dataset or quran-align, and no API publishes his word
segments. Do not work around this with estimates or locally generated
alignments. If an API starts publishing his word segments, ingest them
like the other QF reciters and record the source, licence and fetch
date in the timing file.

## The guard (M1 exact + M2 = 1.0)

`tools/timing/guard.ts` runs on the normalised chapter before scoring,
in both ingests:

1. **M1 exact**: the deduped segment count of each ayah must equal the
   canonical Uthmani token count for that ayah (the app's own
   tokenizer). The verdict bar `M1 ≥ 0.98` is for scoring quality; the
   guard is exact.
2. **M2 = 1.0**: every structural gate must pass.

A violating ayah is **rejected outright**: it keeps its window but its
word segments are dropped and it is flagged `needs_review` +
`guard-rejected`, and listed in the chapter file's `rejectedAyahs`.
The guard never edits text and never re-times segments. The text in a
shipped file is only ever the canonical Uthmani text fetched from the
API. 1,687 ayahs were rejected this way across the 12 reciters on
2026-12-30 (all token-count: quran-align spans sometimes cover several
words with one timing, so there is no per-word boundary to ship).

## quran-align reconstruction note

quran-align segments are relative to the ayah, not absolute to the
surah audio. The ingest tiles them contiguously (each ayah's window
starts at the previous ayah's end, segments shifted by the same delta)
so per-word offsets are preserved exactly. Multi-word spans become a
single segment at the span's first word; the guard then rejects those
ayahs, as above. Nothing is invented to fill the gap.

## Commands

- CC0 Luhaidan: `npm run timing:ingest` (preserves other reciters in `index.json`)
- quran-align: `node --experimental-strip-types tools/timing/ingest-quran-align.ts --keep-zip /tmp/p3`
- Guard + ingest tests: `npx vitest run tools/timing/ src/data/wordTiming.test.ts`
