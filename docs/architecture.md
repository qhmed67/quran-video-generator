# Quranic Video Generator — Technical Architecture

> **Status:** Reference document for the shipped web app. Plan phases 1–4 are done, phase 6
> exists as an Android Capacitor shell whose APK has never been run on a device, and phases
> 5 and 7 are not started (`docs/plan-mobile.md`); the mobile route is the Capacitor shell
> recorded in `docs/adr/ADR-001-mobile-strategy-capacitor.md` and
> `docs/adr/ADR-003-mobile-shell.md`.
> **Stack:** Vite + React + TypeScript SPA · `@qvg/core` + `@qvg/platform` workspace
> packages · WebCodecs export (`mp4-muxer` / `webm-muxer`) · Vercel (static SPA + two
> serverless functions), or any static host via `npm run build:static`.
> **Constraints enforced:** zero backend, zero cost, no ASR/STT, memory-safe export, correct
> Unicode for Quranic text, no local model or local alignment, no FFmpeg on web or mobile.

---

## 1. Corrected End-to-End Architecture

```
┌────────────────────────────────── BROWSER (Vite + React SPA) ────────────────────────────────────┐
│                                                                                                  │
│  User input: reciter · surah · verse range · background (image/loop video) · captions ·          │
│              translation (on/off + language)                                                     │
│                                                                                                  │
│  ┌─ data-fetching / alignment engine ─────────────────────────────────────────────────────┐      │
│  │  reciter catalog: bundled index.json first, then the QF catalog (cached per session)   │      │
│  │  resolver.ts: bundled chapter file ─▶ QF chapter_recitations ─▶ no-word-timing         │      │
│  │  (per reciter, per surah; nothing is estimated)                                        │      │
│  │  timelineBuilder.ts ─▶ CaptionTimeline  units: SECONDS (float), one source of truth    │      │
│  └────────────────────────────────────────────────────────────────────────────────────────┘      │
│        │ CaptionTimeline (JSON, seconds)                                                         │
│  ┌─ render / canvas engine ───────────────────────────────────────────────────────────────┐      │
│  │  ONE renderCanvas @ export resolution (CSS-scaled for preview)                         │      │
│  │  renderFrame(ctx, tSeconds) = RTL per-word draw + highlight + ayah marker U+06DD       │      │
│  │  Preview: RAF loop, clock = audioEl.currentTime − clipStartOffset (seconds)            │      │
│  └────────────────────────────────────────────────────────────────────────────────────────┘      │
│        │ same canvas, same renderFrame (no libass/ass renderer anywhere)                         │
│  ┌─ export engine ────────────────────────────────────────────────────────────────────────┐      │
│  │  deterministic frame loop: renderFrame(ctx, i/fps) → VideoEncoder(avc1/vp9/av1)        │      │
│  │  + AudioEncoder(AAC or Opus) → mp4-muxer (MP4) or webm-muxer (WebM) → single Blob      │      │
│  └────────────────────────────────────────────────────────────────────────────────────────┘      │
│                                                                                                  │
│  All outbound data through Vercel only:  POST /api/oauth-token   ·   GET /api/proxy?url=…        │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
          ▲  OAuth (client_secret stays in env)
          │                                                      ▼  (COEP-safe: same-origin)
   ┌──────────────  VERCEL  ──────────────┐         ┌────────────────────────────────────────┐
   │  headers: COOP same-origin,          │         │  QF API v4 (api.quran.com, no auth)    │
   │  COEP require-corp, CORP same-origin │         │  mp3quran CDN (audio)                  │
   └──────────────────────────────────────┘         │  bundled timings + fonts (same-origin) │
                                                    └────────────────────────────────────────┘
```

### Corrections vs. the naive plan (each is a flagged deviation)

| # | Naive assumption | Corrected design | Why |
|---|---|---|---|
| C1 | Browser calls QF/mp3quran directly | All outbound traffic through `/api/proxy` (whitelist); OAuth exchange through `/api/oauth-token` | COEP `require-corp` blocks non-CORS cross-origin subresources; binary media needs CORS for playback and for the export's audio fetch; `client_secret` must never reach the browser |
| C2 | Stream raw canvas frames into an encoder buffer | `renderFrame(ctx, i/fps)` → `VideoEncoder` → muxer, one frame and one encoded chunk at a time | Raw 1080×1920 RGBA is 8.3 MB per frame (124 GB for a 60 s/30 fps clip), so nothing may hold raw frames. The encoder emits compressed chunks straight into the muxer and `encodeQueueSize` caps the backlog at 5 |
| C3 | Separate subtitle burn-in for export | Export reuses the identical `renderFrame` on the identical canvas | Constraint 8; guarantees preview == export |
| C4 | Word timing from any reciter | Word data only from same-reciter sources (a bundled chapter file or the QF segments for that reciter); a reciter with neither ships `no-word-timing` and renders ayah-level | Cross-reciter proportional rescale is a known reliability hazard (the eleven derived reciters were withdrawn on 2026-12-31 for missing the error bars); the fallback is an explicit state, not an afterthought |
| C5 | WebCodecs assumed available everywhere | `VideoEncoder` / `AudioEncoder` are probed with `isConfigSupported` at export time; a browser without them gets an explicit "WebCodecs VideoEncoder is not supported in this browser" error | Codec and container support differs by browser and build; the probe picks the first supported combination instead of failing mid-export |
| C6 | Uthmani font loaded from quran.com CDN | Font self-hosted in `public/fonts/` | Under COEP, cross-origin font loads require CORP/CORS the CDN may not send; self-hosting eliminates it |

---

## 2. Module Specifications

### 2.1 `packages/core/src/time.ts` — the ONLY unit-conversion surface (constraint 1)

Every API timestamp (milliseconds) and every `currentTime` (seconds) boundary passes through this module. No inline `/1000` anywhere else.

```ts
const S_PER_MS = 0.001;

/** Milliseconds (API/alignment inputs) → seconds (canonical timeline unit). */
export function msToSeconds(ms: number): number {
  return ms * S_PER_MS;          // e.g. 3520 ms → 3.52
}

/** Seconds → milliseconds. Used only when feeding ms-only sinks (never the render loop). */
export function secondsToMs(s: number): number {
  return s * 1000;
}

/**
 * Canonical comparison helper for the render loop.
 * tSeconds is timeline time; positionSeconds is mediaEl.currentTime (seconds, float).
 * Returns 0 when media position falls inside [start,end), -1 before, +1 after.
 */
export function compareToWindow(
  positionSeconds: number, startSeconds: number, endSeconds: number,
): -1 | 0 | 1;

/** Sanity clamp for auto-fixed overlaps/negatives. */
export function clampSeconds(v: number): number;
```

**Interface boundaries and their units:**

| Boundary | Unit | Conversion |
|---|---|---|
| QF v4 / mp3quran / quran-align raw payloads | ms (integers) |, |
| alignment engine → `CaptionTimeline` | **seconds (float)** | via `msToSeconds`, once, at assembly |
| `CaptionTimeline` (schema) | seconds (float) |, |
| render loop `tSeconds` (from `currentTime`) | seconds (float) | direct compare, **no conversion** |
| export frame loop | seconds (float) | frame `i` is rendered at `i / fps`; `VideoFrame` timestamps are µs |
| Native media position (future Capacitor export plugin) | ms | reuse `msToSeconds`; the timeline stays seconds |

### 2.2 Data-fetching / alignment engine (`src/data/`)

```ts
// ---------------------------------------------------------------- sources (sources.ts)
function proxiedUrl(targetUrl: string): string;   // '/api/proxy?url=…' when VITE_PROXY_BASE is set
async function fetchQfChapterReciters(language?: string): Promise<QfChapterReciter[]>;
async function fetchQfChapterAudio(reciterId: number, chapter: number, withSegments?: boolean):
  Promise<QfChapterAudioFile | null>;              // audio_url + ms timestamps, or null
async function fetchQfUthmani(range: VerseRange): Promise<{ verseKey: string; textUthmani: string }[]>;
async function fetchQfTranslation(range: VerseRange, translationId: number): Promise<{ verseKey: string; text: string }[]>;
function dedupeWordSegments(segments: [number, number, number][]): [number, number, number][];

// ---------------------------------------------------------------- bundled timings (localTimings.ts)
function fetchLocalReciterIndex(): Promise<ReciterOption[]>;                 // public/data/reciters/index.json
function fetchLocalChapter(slug: string, surah: number): Promise<LocalChapterFile | null>;

// ---------------------------------------------------------------- resolver (resolver.ts)
async function fetchReciterCatalog(): Promise<{ options: ReciterOption[]; remoteError: string | null }>;
async function resolveTiming(req: { reciterId: string; surah: number; verses: [number, number] }): Promise<TimingResolution>;
async function probeWordTiming(reciterId: string, surah: number): Promise<WordTimingEvidence>;
```

`TimingResolution` (`src/data/types.ts`) carries `granularity`, `wordTimingKind`, `sourceChain`,
`perVerse`, `wordSegments`, `audioUrl`, `clipStartOffsetSeconds`, `warnings` and optional
`rejectedAyahs`. The timeline is seconds; API payloads are milliseconds and pass through
`msToSeconds` once, at assembly. `clipStartOffsetSeconds` is the selected range's start inside
the audio file (`inRange[0].timestamp_from`), so verse windows are re-based on it.

**Resolution chain (per reciter, per request):**

1. **Bundled reciter** (`localSlug` set), read `public/data/reciters/<slug>/chapter/<surah>.json`.
   Word segments present → `granularity='word'`, chain `local:<slug>:word`, with
   `wordTimingKind` taken from the file's own provenance block. Verses whose segments the
   ingest guard rejected keep their window and render ayah-level. A file marked
   `no-word-timing`, or one with no segments → `no-word-timing`, with the file's
   `wordTiming.reason` as the warning.
2. **QF reciter** (`qfReciterId` set), `chapter_recitations` for the surah. Segments present
   → `qf-v4:chapter:word`; verse windows only → `qf-v4:chapter:ayah`; no timestamps →
   `no-word-timing`, and `markNoWordTiming` records that evidence on the cached catalog entry.
3. **Nothing**, `noWordTimingResolution()`: `granularity='no-word-timing'`,
   `wordTimingKind='none'`, empty `perVerse`, `audioUrl=''`, a warning. Nothing is estimated.

Basmala and ta'awwudh lead-ins need no runtime comparison: the bundled chapter files carry
per-verse windows measured against the audio that the file itself names, and the QF path
uses the API's own absolute timestamps.

```ts
// ---------------------------------------------------------------- timeline (timelineBuilder.ts)
function reconcileWords(verseTextUthmani: string, segmentsMs: [number, number, number, number][]):
  { words: string[]; segments: WordSegmentSeconds[] } | null;   // null on any count/index defect
function canonicalTokenCount(verseText: string): number;
function tokenCountRejectionReason(verseKey: string, fileTokens: number, canonicalTokens: number): string | null;
function validateTimeline(t: CaptionTimeline): ValidationIssue[];
function timelineWarnings(t: CaptionTimeline): string[];
async function buildTimeline(req: TimelineRequest, res: TimingResolution): Promise<CaptionTimeline>;
```

### 2.3 Render / canvas engine (`src/render/`)

```ts
interface FrameRenderOptions {
  tSeconds: number;                       // SECONDS, relative to clip start
  timeline: CaptionTimeline;
  frameWidth?: number;                    // logical (authored) size; omitted = canvas size
  frameHeight?: number;
  captionsOn: { uthmani: boolean; translation: boolean };
  fonts: FontSet;
  textAlignX?: HorizontalAlign;
  bounds?: TextBounds;
  showSafeAreaGuides?: boolean;
  scrimEnabled?: boolean;
  wordHighlightEnabled?: boolean;
  maxWordsPerScreen?: number;             // 0 = no cap
  textColor?: HslColor;                   // legacy flat controls, used when `rules` is absent
  glowColor?: HslColor;
  textOpacity?: number;
  drawBackground?: (ctx: Canvas2DContext, tSeconds: number) => void;
  rules?: StyleRule[];                    // per-word style rules (phase 3)
  annotations?: Annotation[];             // user notes anchored to this recitation
}

/** THE shared draw routine. Preview and export both call this, on the same canvas code. */
function renderFrame(canvas: CanvasLike, opts: FrameRenderOptions): void;
```

- One canvas at export resolution (e.g. 1080×1920). The preview passes a smaller backing store plus `frameWidth`/`frameHeight`, so it is the same drawing code at a different scale (constraint 8).
- RTL caption layout: words drawn **one per `fillText`** from the right edge (avoids bidi shaping; the standard approach for word-level highlight). Words are split across rows and `fontSize` shrinks to fit; `maxWordsPerScreen` caps a screen when set. The active word gets a highlight rect at full opacity, the rest sit at `IDLE_OPACITY = 0.35`.
- Fades come from the timeline: `timeline.fade.inSeconds` / `outSeconds` (0.25 s each).
- Ayah-end marker: renderer appends `\u06DD` + **Arabic-Indic digits** of the ayah number to the last word/verse (constraint 5). It also strips any `\uFD3E`/`\uFD3F` present in source text.
- `@font-face` (self-hosted; same-origin is what the renderer needs, no COEP):

```
font-family: 'KFGQPC HAFS Uthmanic Script';
src: url('/fonts/KFGQPC-Uthmanic-HAFS.otf') format('opentype');
/* fallback stack: 'KFGQPC HAFS Uthmanic Script', 'me_quran', 'Scheherazade New', serif */
```

### 2.4 Audio engine (`src/audio/`)

```ts
interface ClipPlayer {
  element: HTMLAudioElement;
  play: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  timeSeconds: () => number;   // seconds since the clip start
  seek: (offsetSeconds: number) => void;   // offset from the clip start, not the file start
}

async function playClip(audioUrl: string, clipStartOffsetSeconds: number, clipEndSeconds?: number): Promise<ClipPlayer>;
function seekTo(player: ClipPlayer, offsetSeconds: number): void;
```

`playClip` creates an `HTMLAudioElement`, waits for the seek target to be seekable (with a
timeout), seeks to `clipStartOffsetSeconds`, and exposes the clip-relative clock the preview
RAF loop reads. The element is the clock: there is no separate timer.

### 2.5 Export engine (`src/export/`)

```ts
// src/export/webcodecs.ts, the entire export path, in the page
async function encodeVideoToMp4(opts: EncodeVideoOptions): Promise<EncodeResult>;
//  video candidates, first supported wins:
//    avc1.640033 with hardwareAcceleration 'prefer-hardware', then the default, then
//    'prefer-software'; then vp09.00.10.08; then av01.0.05M.08
//  audio: mp4a.40.2 (AAC) when the browser can encode it, else opus
//  muxer: mp4-muxer when the audio is AAC, webm-muxer when it is Opus (Opus-in-MP4 never)
//  video bitrate 8 Mbps, audio 128 kbps, 30 fps unless the caller passes another value

// src/export/exporter.ts, the facade the app calls
async function exportClip(opts: ExportOptions): Promise<ExportResult>;
//  { blob, container: 'mp4' | 'webm', hasAudio, wordHighlighted }
```

Export is **not real-time**: the loop renders frame `i` at `t = i / fps` into an
`OffscreenCanvas`, encodes it, and moves on. No audio element drives the clock, and a
backgrounded tab cannot drop frames. `encodeQueueSize` is capped at 5, so at most a handful
of frames is ever in flight, and each encoded chunk goes straight into the muxer, memory
holds the compressed output, not raw frames. The audio track is decoded from the source MP3
in byte slices (`preflightAudio` refuses a range that would need more decoded audio than a
tab can hold, before a single frame is rendered) and encoded concurrently with the video.

The container follows the audio codec, which is why `probeExportContainer()` runs once on
mount: the download button must name the container the export will really write.
`ExportResult.wordHighlighted` reports whether the frames actually carried word highlighting
or fell back to ayah-level captions for the selected range.

---

## 3. Caption Timeline — Single Source of Truth (JSON Schema)

File: `docs/schemas/caption-timeline.json` (mirrored by the TypeScript types in `packages/core/src/timeline.ts`). All times in **seconds (float)**. This schema doubles as the documented ".ass-like" **data contract** for caption timing, not a subtitle-filter pipeline (constraint 10).

```jsonc
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "caption-timeline.json",
  "title": "QuranicVideo CaptionTimeline",
  "description": "Single source of truth driving the web canvas renderer, and the same contract any other consumer of these types must follow. Time units: SECONDS (float), relative to clip start (0 = first frame of the clip).",
  "type": "object",
  "required": ["version", "units", "meta", "verses"],
  "properties": {
    "version": { "const": 1 },
    "units": {
      "type": "object",
      "required": ["time"],
      "properties": { "time": { "const": "seconds" } }
    },
    "meta": {
      "type": "object",
      "required": [
        "granularity",
        "sourceChain",
        "surah",
        "versesFrom",
        "versesTo",
        "reciterId",
        "audioUrl",
        "clipStartOffsetSeconds",
        "captions"
      ],
      "properties": {
        "granularity": { "enum": ["word", "ayah", "estimated", "no-word-timing"] },
        "sourceChain": { "type": "array", "items": { "type": "string" } },
        "reciterId": { "type": "string" },
        "surah": { "type": "integer", "minimum": 1, "maximum": 114 },
        "versesFrom": { "type": "integer" },
        "versesTo": { "type": "integer" },
        "audioUrl": { "type": "string", "format": "uri" },
        "clipStartOffsetSeconds": { "type": "number", "minimum": 0 },
        "captions": {
          "type": "object",
          "required": ["uthmani", "translation"],
          "properties": {
            "uthmani": { "type": "boolean" },
            "translation": {
              "type": "object",
              "required": ["enabled", "translationId", "language"],
              "properties": {
                "enabled": { "type": "boolean" },
                "translationId": { "type": "integer" },
                "language": { "type": "string" }
              }
            }
          }
        },
        "rejectedAyahs": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["verseKey", "reason"],
            "properties": {
              "verseKey": { "type": "string", "pattern": "^\\d+:\\d+$" },
              "reason": { "type": "string" }
            }
          }
        },
        "warnings": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Non-fatal observations (e.g. long inter-ayah pauses above VERSE_GAP_TOLERANCE_MS). Never changes granularity."
        }
      }
    },
    "verses": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "verseKey",
          "ayahNumber",
          "startSeconds",
          "endSeconds",
          "uthmani",
          "translation"
        ],
        "properties": {
          "verseKey": { "type": "string", "pattern": "^\\d+:\\d+$" },
          "ayahNumber": { "type": "integer" },
          "startSeconds": { "type": "number", "minimum": 0 },
          "endSeconds": { "type": "number", "minimum": 0 },
          "uthmani": {
            "type": "string",
            "description": "Raw verse text; renderer appends U+06DD + Arabic-Indic digits; FD3E/FD3F stripped if present"
          },
          "translation": { "type": "string" },
          "words": {
            "type": ["array", "null"],
            "description": "null/omitted when granularity is 'ayah', 'estimated', or 'no-word-timing'. Each word text is the U+0020-split token of `uthmani`, so word indices align with the text.",
            "items": {
              "type": "object",
              "required": ["index", "text", "startSeconds", "endSeconds"],
              "properties": {
                "index": { "type": "integer", "minimum": 0 },
                "text": { "type": "string" },
                "startSeconds": { "type": "number" },
                "endSeconds": { "type": "number" }
              }
            }
          }
        },
        "rejectedAyahs": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["verseKey", "reason"],
            "properties": {
              "verseKey": { "type": "string", "pattern": "^\\d+:\\d+$" },
              "reason": { "type": "string" }
            }
          }
        }
      }
    },
    "fade": {
      "type": "object",
      "required": ["inSeconds", "outSeconds"],
      "properties": {
        "inSeconds": { "type": "number", "default": 0.25 },
        "outSeconds": { "type": "number", "default": 0.25 }
      }
    }
  }
}
```

### Validation invariants (`validateTimeline`)

`validateTimeline` (`src/data/timelineBuilder.ts`) enforces:

- every verse window is positive: `endSeconds > startSeconds`;
- verse windows may not overlap by more than 1 ms. Gaps are allowed (an inter-ayah pause is
  a property of the recording); a gap above 2 s is reported by `timelineWarnings`, never as
  an issue, and never downgrades granularity;
- a word segment may lead its verse start by up to 1500 ms and trail its end by up to 500 ms
  (`LEAD_TOLERANCE_MS` / `TAIL_TOLERANCE_MS` in `packages/core/src/time.ts`); further out is
  "word outside verse window";
- `granularity='word'` requires at least one verse that actually carries words.

At render time every verse ends with the ayah marker.

### Example instance (granularity `word`)

```json
{
  "version": 1,
  "units": { "time": "seconds" },
  "meta": {
    "granularity": "word",
    "sourceChain": ["local:muhammad-al-luhaidan:word"],
    "reciterId": "muhammad-al-luhaidan",
    "surah": 36, "versesFrom": 1, "versesTo": 5,
    "audioUrl": "/api/proxy?url=https%3A%2F%2Fserver.mp3quran.net%2Fafasy%2F036.mp3",
    "clipStartOffsetSeconds": 2.41,
    "captions": { "uthmani": true, "translation": { "enabled": true, "translationId": 131, "language": "en" } }
  },
  "verses": [
    {
      "verseKey": "36:1", "ayahNumber": 1,
      "startSeconds": 0.0, "endSeconds": 1.15,
      "uthmani": "يسٓ",
      "translation": "Yā, Sīn.",
      "words": [ { "index": 0, "text": "يسٓ", "startSeconds": 0.0, "endSeconds": 1.15 } ]
    },
    {
      "verseKey": "36:2", "ayahNumber": 2,
      "startSeconds": 1.15, "endSeconds": 2.6,
      "uthmani": "وَٱلْقُرْءَانِ ٱلْحَكِيمِ",
      "translation": "By the wise Qur’ān,",
      "words": [
        { "index": 0, "text": "وَٱلْقُرْءَانِ", "startSeconds": 1.15, "endSeconds": 2.05 },
        { "index": 1, "text": "ٱلْحَكِيمِ",   "startSeconds": 2.05, "endSeconds": 2.6 }
      ]
    }
  ],
  "fade": { "inSeconds": 0.25, "outSeconds": 0.25 }
}
```

---

## 4. Encoding Parameters (browser, WebCodecs)

`VideoEncoder` is configured with a bitrate, not a CRF. The table below is what
`src/export/webcodecs.ts` sets: `VIDEO_BITRATE` 8 Mbps, `AUDIO_BITRATE` 128 kbps, 30 fps
unless the caller passes another value.

| Aspect | Resolution | fps | Video codec candidates (first supported wins) | Video bitrate | Audio | Container |
|---|---|---|---|---|---|---|
| 9:16 | 1080×1920 | 30 | `avc1.640033` (hardware → default → software) → `vp09.00.10.08` → `av01.0.05M.08` | 8 Mbps | AAC `mp4a.40.2` 128 kbps, else Opus | MP4 when AAC is supported, else WebM |
| 1:1 | 1080×1080 | 30 | same | 8 Mbps | same | same |
| 4:5 | 1080×1350 | 30 | same | 8 Mbps | same | same |

### Justification

- **One encode, no transcoding generation.** Frames go from the canvas into the encoder that
  the browser exposes (hardware when it has one), so there is no second lossy pass.
- **The container follows the audio codec.** AAC pairs with MP4, Opus pairs with WebM, and
  Opus-in-MP4 is never written.
- **8 Mbps at 1080 wide is a working value, not a measured optimum.** The target platforms
  recompress to roughly 2.5–4 Mbps, so a higher bitrate buys nothing visible after upload.
- **A keyframe every 2 s** (`i % (fps * 2) === 0`) keeps seeking responsive without
  inflating the file.

---

## 5. Vercel Configuration

### `vercel.json`

```json
{
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "Cross-Origin-Opener-Policy", "value": "same-origin" },
        { "key": "Cross-Origin-Embedder-Policy", "value": "require-corp" },
        { "key": "Cross-Origin-Resource-Policy", "value": "same-origin" },
        { "key": "Permissions-Policy", "value": "cross-origin-isolated=(self)" }
      ]
    }
  ],
  "functions": {
    "api/oauth-token.ts": { "maxDuration": 10 },
    "api/proxy.ts": { "maxDuration": 30 }
  }
}
```

These headers set `self.crossOriginIsolated === true`. Nothing in the app uses
`SharedArrayBuffer` today; the export path is WebCodecs, which needs no cross-origin
isolation, so on Vercel they mainly keep every cross-origin subresource CORS-enabled or
proxied (we proxy them). The static build deliberately omits COEP (`public/_headers`,
`docs/deploy.md`) because it would block the cross-origin audio and font responses.

**There is no wasm core and no ffmpeg in the app.** `src/export/webcodecs.ts` is the whole
export path: it probes codecs, renders frames into an `OffscreenCanvas`, feeds
`VideoEncoder`/`AudioEncoder`, and muxes with `mp4-muxer` or `webm-muxer`. Nothing is
self-hosted under `public/` for export, and no binary encoder ships.

### Function 1 — `api/oauth-token.ts` (OAuth proxy)

- `POST` only (405 otherwise). Reads `QF_CLIENT_ID` / `QF_CLIENT_SECRET` / `QF_TOKEN_ENDPOINT` from Vercel env. Exchanges `client_credentials` + `scope=content` (form-encoded, HTTP Basic) at the QF token endpoint.
- Returns `{ access_token }`; **the secret never leaves the server**.
- `api/lib/token.ts` caches the token in module scope (per warm isolate) until 60 s before `expires_in`, and the response carries `Cache-Control: s-maxage=300, stale-while-revalidate=120` so the Vercel CDN serves it between cold starts.
- A failed exchange returns 500 with the reason; there is no silent retry.

### Function 2 — `api/proxy.ts` (CORS fallback proxy)

- `GET`, param `url`, **strict host whitelist** (SSRF guard), https only: `apis.quran.foundation`, `apis-prelive.quran.foundation`, `api.quran.com`, `download.quranicaudio.com`, `audio.qurancdn.com`, `cdn.qurancdn.com`, `verses.quran.com`, plus any host ending `.quranicaudio.com`, `.qurancdn.com` or `.mp3quran.net`. Anything else → 403; a missing or unparsable `url` → 400.
- If the target host is `apis.quran.foundation` or `apis-prelive.quran.foundation`: attaches `x-client-id` from env and `x-auth-token` from `getQfToken()`, **the browser never holds QF credentials**.
- Streams the upstream body through (binary audio included), forwards `Range` upstream and `Content-Range` / `Accept-Ranges` / `Content-Length` / `Cache-Control` back, and adds `Access-Control-Allow-Origin: *` plus `Cross-Origin-Resource-Policy: cross-origin`. A non-2xx upstream is logged with its body and passed through with its status.
- `VITE_PROXY_BASE` decides the route at build time. The default (`/api/proxy`) sends every upstream call through the function; an empty value makes the app call the upstream hosts directly, which is what the static build uses, because both upstreams answer `access-control-allow-origin: *` (measured 2027-01-01 on `api.quran.com` and `cdn.mp3quran.net`).

---

## 6. Mobile (Capacitor, per ADR-001)

The Kotlin/Android migration this section used to describe is superseded by
`docs/adr/ADR-001-mobile-strategy-capacitor.md`: the apps are a Capacitor WebView shell
around this same SPA, so the renderer, timeline, styles and interaction keep exactly one
implementation.

**Status: partly built, Android only.** Phase 6 exists as a Capacitor shell:
`apps/mobile/capacitor.config.ts`, the generated `apps/mobile/android/` project, Capacitor as
a dependency of `apps/mobile/package.json`, and native adapters in
`packages/platform/src/native/` behind the existing ports. A debug APK builds
(`./gradlew assembleDebug`) but has never been installed or run, so the phase gate is open.
Phase 5 (the native export plugin) and Phase 7 (release readiness) are not started: the app
still exports through `src/export/webcodecs.ts`, and there is no iOS project. See
`docs/adr/ADR-003-mobile-shell.md`.

| Layer | Web (shipped) | Mobile (shell built, export still the web path) |
|---|---|---|
| Caption timeline | `packages/core/src/timeline.ts`, seconds (float) | the same TS types, inside the WebView |
| Resolver | `src/data/resolver.ts` (bundled timings, then QF) | unchanged, with `API_BASE_URL` per environment |
| Text rendering | `src/render/renderFrame.ts`, canvas 2D per-word RTL | unchanged, the same canvas in the WebView |
| Audio playback | `src/audio/engine.ts` (`HTMLAudioElement` clock) | unchanged |
| Video encode | `src/export/webcodecs.ts` (WebCodecs + muxers) | a native `QvgExport` plugin behind `packages/platform/src/ports/ExportEngine.ts` |
| Delivery | Blob download | filesystem / share / gallery plugins |

No FFmpegKit, and no hand-written Kotlin or Swift renderer. The export decision in
`docs/plan-mobile.md` still has no ADR file of its own under `docs/adr/`; it puts the only
native code in an encoder plugin that receives rendered frame files, never pixels over the
bridge. `docs/adr/ADR-003-mobile-shell.md` records the shell itself (numbering note: the
plan labels the export decision ADR-003 as well).

---

## 7. Risk / Trade-off Appendix (deviations from the naive plan)

| # | Risk | Naive expectation | Mitigation / fallback |
|---|---|---|---|
| R1 | Raw-frame accumulation | "Stream frames to an encoder buffer" | One frame is rendered, encoded and released before the next; `encodeQueueSize` is capped at 5 and encoded chunks go straight to the muxer, so memory holds the output, not raw frames. |
| R2 | A browser without WebCodecs or without any candidate codec | "Export works everywhere" | `VideoEncoder` and `isConfigSupported` are probed before rendering; the export fails with a named error ("no supported video codec in this browser") instead of writing a broken file. |
| R3 | Quality loss | "CRF 18 = near lossless" | There is no second generation: frames are encoded once, straight into the output codec, at 8 Mbps for 1080-wide frames. Nothing in the UI is labelled "lossless". |
| R4 | Cross-reciter word timing | "Rescale Afasy segments to any reciter" | Rejected: tempo/pause variance makes it unreliable. Word data only from same-reciter sources; a reciter with none ships as `no-word-timing` and renders ayah-level with a UI badge. |
| R5 | No timing source at all | "Guess by word count" | The resolver returns `no-word-timing` with a warning; `granularity='estimated'` exists in the type but is never produced. Nothing is invented to fill the gap. |
| R6 | COEP breaks popups/embeds/analytics | Assume everything works | client-credentials only (no popup OAuth); analytics are fetch-based (fine); `Permissions-Policy` cross-origin-isolated declared. |
| R7 | Cross-origin media under COEP (audio/images/fonts) | "Just fetch from mp3quran/quran.com" | Everything routed via whitelisted `/api/proxy` (CORS + CORP added) or served same-origin (fonts, bundled timings under `public/data/`). A direct-CORS runtime probe avoids unnecessary proxying. |
| R8 | mp3quran whole-surah audio basmala lead-in | "Verse 1 starts at 0 s" | Anchor-window duration comparison (>1.6×) → lead-in offset; `clipStartOffsetSeconds` set; align to end of window. |
| R9 | Word-index mismatch between text and timing (different tokenizations) | Assume alignment | `reconcileWords` splits `text_uthmani` on U+0020 and checks against segment indices; mismatch → per-verse ayah fallback, never mis-highlighted words. |
| R10 | Background-tab throttling corrupts export | "RAF keeps running" | Real-time export + `visibilitychange` guard that pauses/warns; frames captured live so dropped RAF ticks drop frames, not corrupt the container. |
| R11 | Long-verse line wrapping / shaping | DOM text auto-layout | Per-word `fillText` with even row split, auto font-shrink, max 2 rows; RTL handled by drawing right→left. (Trade-off of canvas vs DOM, accepted for word-level highlighting.) |
| R12 | Vercel free-tier bandwidth via proxying | Proxy everything | CORS probe first → direct fetch when possible; audio cached with short TTL; functions are thin (no business logic). |
| R13 | Uthmani marker wrongness | U+FD3E/FD3F or Western digits | Renderer appends `U+06DD` + Arabic-Indic digits only; strips stray `U+FD3E`/`U+FD3F` from source text; schema invariant enforces it in validation. |
| R14 | FFmpegKit assumed for Android | "Use FFmpegKit" | Rejected (retired). Native MediaCodec+MediaMuxer chosen (constraint 9), NDK FFmpeg documented as contingency only. |
