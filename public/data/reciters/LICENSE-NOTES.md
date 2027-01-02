# Licence notes for the bundled timing data

This file records the licence and the changes for the word-timing data shipped
under `public/data/reciters/`. The chapter files and manifests carry the same
attribution in their `license` object; this file adds the licence URL and the
statement of changes that CC-BY-4.0 requires.

## CC-BY-4.0 data (quran-align)

Applies to every reciter directory except `muhammad-al-luhaidan`:

`abdul-basit-mujawwad`, `abdul-basit-murattal`, `abu-bakr-al-shaatri`, `alafasy`,
`hani-ar-rifai`, `husary`, `husary-muallim`, `minshawy-mujawwad`,
`minshawy-murattal`, `mohammad-al-tablaway`, `saood-ash-shuraym`.

- **Source:** `cpfair/quran-align` (Collin Fair), word-level timings.
- **Licence:** Creative Commons Attribution 4.0 International (CC-BY-4.0),
  <https://creativecommons.org/licenses/by/4.0/>.
- **Attribution:** "Word timings by Collin Fair (quran-align), CC-BY-4.0", as
  recorded in every chapter file's `license.attribution`.

### Statement of changes

The upstream quran-align output is not shipped as-is. For each surah:

1. **Normalised** into this repo's `qvg.timing.v1` schema: word text is taken
   from the Quran Foundation text for the same ayah, and the upstream segment
   boundaries are attached to those words in order.
2. **Re-anchored to the served audio.** quran-align times are relative to its own
   reference recording; the shipped files carry times for the mp3quran MP3 named
   in `audio.url`. Each ayah's word spans are placed inside that ayah's real
   `[start_time, end_time]` window from `mp3quran.net/api/v3/ayat_timing`,
   scaled proportionally. Every such ayah records its `scaleFactor` and every
   affected chapter records `provenance.method = "derived"` and
   `wordTiming.kind = "derived"`. Derived timings are never presented as
   measured.
3. **Filtered.** Ayahs whose segments and words do not reconcile are dropped and
   listed in the chapter's `rejectedAyahs`; a chapter with no usable word timing
   falls back to ayah-level and says so in `wordTimingReason`.
4. **No audio is bundled or altered.** Files carry the provider URL only.

## CC0 data

`muhammad-al-luhaidan` comes from `its3li/quran-word-timings`, released under
CC0-1.0 (no attribution required; recorded anyway in its `license` object). It is
normalised into the same schema, with no other change.

## Regenerating

`tools/timing/ingest.ts`, `tools/timing/derive-ayat-timing.ts` and
`tools/timing/score-cli.ts` produce these files; see `docs/timing.md`.
