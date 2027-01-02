# ADR-005, The agent layer: a declarative recipe, validated against the data, with no way to carry text

- **Status:** Proposed. The recipe schema, the bridge and the tests are on `design/agent-layer`; the studio wiring is in the same branch. Nothing is pushed.
- **Date:** 2027-01-02
- **Supersedes nothing.** Follows `docs/plan-mobile.md` (roadmap: after web publishing and scheduling, before community).
- **Related:** `docs/architecture.md` (§2.1 time, §2.2 resolver, §3 the timeline, §4 encoding), ADR-002 (platform-free core), `docs/schemas/caption-timeline.json`.

Labels used below, as in `STATE.md`: **MEASURED** = ran it and read the number · **CHOSEN** = design decision · **UNKNOWN** = not established here.

---

## 1. Context

### 1.1 What the ask is

An external AI agent must be able to produce a video from this app without a human clicking through the studio, and (added during this pass) schedule and publish it to the user's connected accounts.

The hard part is not the automation. It is that a Qur'an video has four things an agent must never be able to touch: the recitation, the letters, the numbers, and the frame. A plausible-but-wrong recipe would produce a video that looks finished and is wrong, and the person who publishes it carries that.

### 1.2 What a "video" is in this app (read from the code, not assumed)

The studio's output is fully determined by two things: **inputs the user chooses**, and **data the app resolves from those choices**.

| Input the user chooses | Where it lives today | Effect on the frames |
| --- | --- | --- |
| reciter | `reciterId` (`src/App.tsx:103`) | which audio file, and which timing source resolves |
| surah + ayah range | `surah`/`from`/`to` | which ayat, the canonical text fetched, the clip's start inside the surah file |
| translation on/off | `translationEnabled` (`:107`), id fixed at 131 (`:79`) | a second caption line |
| aspect | `aspect` (`:108`) → `ASPECTS` | 1080×1920 / 1080×1080 / 1080×1350 |
| background | `bgId` + optional custom image | the drawn backdrop |
| word highlight | `wordHighlightEnabled` (`:147`), `maxWordsPerScreen` (`:174`) | per-word highlight vs ayah-level captions |
| text look | `textColor`, `glowColor`, `textOpacity`, `scrimEnabled` | caption paint |
| per-word style rules | `styleEditing.rules` | per-word paint, resolved by `resolveWordStyle` |
| annotations | `annotations` | **text the user typed, drawn into the frame** |
| output | fixed: 30 fps, 8 Mbps, codec candidates | the container and codec |

| Derived — never a user choice | Where it comes from |
| --- | --- |
| the canonical Uthmani text | `fetchQfUthmani` inside `buildTimeline` (`src/data/timelineBuilder.ts`), **fetched live at build time** |
| the translation text | `fetchQfTranslation`, same call path |
| the audio URL and the clip offset | `resolveTiming` → `TimingResolution.audioUrl`, `clipStartOffsetSeconds` |
| word windows, ayah windows, granularity | the resolver: bundled chapter file → QF `chapter_recitations` → `no-word-timing` |
| rejected ayat | the ingest guard's record, carried into `meta.rejectedAyahs` |
| the timeline itself | `buildTimeline` → `CaptionTimeline` (`docs/schemas/caption-timeline.json`) |

Two consequences drive everything below.

**MEASURED:** the `Project` document (`packages/core/src/project.ts`) is *not* enough to specify a video. It carries reciter/range/aspect/background/rules/annotations and nothing about captions, word highlight, text paint, scrim, or output. A recipe that reused `Project` would silently render different frames from the same document.

**MEASURED:** the canonical text is not pinned anywhere today. Two builds of the same `Project` a month apart fetch whatever `api.quran.com` serves that day. That is fine for a human in a studio who can see the result; it is not fine for an agent that renders unattended and hands over a file.

---

## 2. Decision

1. **The agent interface is a declarative recipe file plus a headless CLI that drives the real app in a real browser.** No ACP server, no HTTP API, in this phase.
2. **The recipe carries no text, no audio, no timestamps and no counts the renderer would use.** It names a reciter and a range, and it *pins* — by digest — the canonical text, the timing data and the font it was authored against. Pins are compared, never consumed.
3. **Validation is two-stage and reject-only.** `parseRecipe` (pure, in `@qvg/core`) rejects a document that carries a locked field or contradicts itself. `verifyRecipe` (`src/data/recipe.ts`) rejects a recipe that disagrees with the data the app just resolved. Nothing is repaired, and the canonical text is never edited.
4. **Publishing is a separate document, not a section of the recipe** (§7).
5. **The first slice ships now:** schema, runtime validation, the studio's export/import round trip, and tests for every rejection (§10).

---

## 3. The recipe

### 3.1 Shape

A recipe is a JSON document with `kind: "qvg.recipe"` and `recipeVersion: 1`. A complete one, exported from the studio:

```jsonc
{
  "kind": "qvg.recipe",
  "recipeVersion": 1,
  "recitation": { "reciterId": "muhammad-al-luhaidan", "surah": 36, "fromAyah": 1, "toAyah": 3 },
  "captions": {
    "uthmani": true,                                   // locked: a literal `true`
    "translation": { "enabled": true, "translationId": 131, "language": "en" }
  },
  "highlight": { "wordHighlight": true, "maxWordsPerScreen": 3 },
  "style": {
    "textColor": { "h": 0, "s": 0, "l": 100 },
    "glowColor": { "h": 38, "s": 100, "l": 70 },
    "textOpacity": 1,
    "scrim": false,
    "rules": [ { "id": "rule-1", "target": { "kind": "word", "ref": { "surah": 36, "ayah": 2, "word": 1 } }, "props": { "color": "#ffcc00" } } ]
  },
  "background": { "preset": "forest" },
  "output": {
    "aspect": "9:16", "width": 1080, "height": 1920,
    "fps": 30, "videoBitrate": 8000000,
    "videoCodec": "avc1.640033", "audioCodec": "mp4a.40.2", "container": "mp4"
  },
  "pins": {
    "canonicalText": { "source": "qf-v4:quran/uthmani", "surah": 36, "verses": [ { "verseKey": "36:1", "tokens": 1 } ], "sha256": "…" },
    "timing": { "sourceChain": ["local:muhammad-al-luhaidan:word"], "reciterId": "…", "granularity": "word", "wordTimingKind": "measured", "clipStartOffsetMs": 2410, "verses": [ { "verseKey": "36:1", "startMs": 0, "endMs": 1150, "words": 1 } ], "rejectedAyahs": [], "sha256": "…" },
    "fonts": { "uthmani": { "family": "KFGQPC HAFS Uthmanic Script", "sha256": "…" } }
  }
}
```

### 3.2 Required, optional, forbidden

| Section | Field | Status |
| --- | --- | --- |
| root | `kind`, `recipeVersion` | **required** (a discriminator, so a `.qvg.json` or a timeline is never read as a recipe) |
| `recitation` | `reciterId`, `surah`, `fromAyah`, `toAyah` | **required** |
| `captions` | `uthmani` | **required, literal `true`**: a Qur'an video without the Qur'anic text is not this product |
| `captions.translation` | whole object | optional, defaults `{ enabled: false, translationId: 131, language: "en" }` |
| `captions.translation.translationId` | | **required to be a served id**; today only 131 (`SUPPORTED_TRANSLATION_IDS`) |
| `highlight` | `wordHighlight` | **required** (the intent must be explicit, see §6) |
| `highlight.maxWordsPerScreen` | | optional, default `0` (Auto) |
| `style` | `textColor`, `glowColor`, `textOpacity`, `scrim`, `rules` | optional; defaults are the studio's (white text, gold glow, opacity 1, no scrim, no rules) |
| `background.preset` | | **required**; a preset id, checked against `GRADIENT_PRESETS` at verify time |
| `output` | `aspect`, `width`, `height`, `videoCodec`, `audioCodec`, `container` | **required** — the output is pinned, not negotiated |
| `output` | `fps` (30), `videoBitrate` (8 000 000) | optional, defaults are the app's current values (`src/export/webcodecs.ts:122-124, 866`) |
| `pins` | `canonicalText`, `timing`, `fonts` | **required**: a recipe without pins is a wish, not a specification |

**Forbidden**, each rejected by name at any depth outside `pins` (`FORBIDDEN_FIELDS` in `packages/core/src/recipe.ts`), with the reason in the error:

| Group | Names | Why |
| --- | --- | --- |
| the letters | `text`, `uthmani`, `verseText`, `translationText`, `words`, `wordText`, `glyphs` | the text comes from the canonical data for the named range |
| the recitation | `audio`, `audioUrl`, `recitationUrl`, `url` | audio comes from the reciter's own served file |
| the numbers | `timestamps`, `segments`, `wordSegments`, `startSeconds`, `endSeconds`, `startMs`, `endMs`, `tokens`, `tokenCount`, `ayahNumber`, `ayahIndex`, `wordIndex` | timing and numbering come from the data |
| the frame | `annotations`, `notes`, `overlayText`, `captionText`, `watermark`, `customImage`, `backgroundImage`, `image`, `fontFamily`, `font` | these draw text or foreign pixels into the frame |
| publishing | `publish`, `publishTo`, `platforms`, `schedule` | a separate `PublishPlan` document (§7) |

Unknown keys anywhere else are rejected too (`z.strictObject`): an agent that misspells `wordHighlight` gets an error, not a video with the default.

---

## 4. The boundary, and what enforces it

The user's words, as relayed: *the agent must not reach the recitation, the letters, or the numbers.* The reachable surface is exactly surah, range, reciter, word styling, background, output format, and publish intent.

| Locked thing | What the agent may say | Mechanism that makes the rest unreachable | Unrepresentable, or validated? |
| --- | --- | --- | --- |
| **The recitation** (audio) | a reciter id | `Recipe` has no audio field, and no field whose value the renderer reads as a URL. `audioUrl` comes from `TimingResolution` only. A document naming one is rejected by `FORBIDDEN_FIELDS` (`audio`, `audioUrl`, `url`, …). | **Both.** Unrepresentable in the type; rejected by name if present. |
| **The letters** (canonical text) | a surah and a range | The text is `fetchQfUthmani`'s answer, carried into `CaptionTimeline.verses[].uthmani`. The recipe's `pins.canonicalText` is compared to it by `verifyRecipe` (token counts per ayah, then a SHA-256 over the text rows). No code path writes to `verse.uthmani`. | **Validated**, by `parseRecipe` (shape) and `verifyRecipe` (content). The type cannot express text, so the only risk left is a *stale* pin, which is a rejection. |
| **The numbers** (ayah numbering, word timing, token counts) | nothing but pins | `renderInputsFromRecipe` — the only thing the renderer consumes — has **no timing, count or numbering field at all**. `verifyRecipe` compares every pinned window and count to the resolved timeline and rejects on any difference. A pin that *matches* the data changes nothing, because the data is what renders. | **Both.** Unrepresentable as render input; pins validated. |
| **The frame** (nothing but the canonical text, the served translation, the preset backdrop) | colours, opacity, scrim, per-word rules, a background preset id | `annotations` and `customImage` are refused at export (`recipeFromStudio` returns `RECIPE_NOT_REPRESENTABLE` rather than dropping them) and rejected at import. Background is a preset id from a closed list. | **Both.** No field carries free text; the preset is validated against `GRADIENT_PRESETS`. |
| **The font** | nothing | `pins.fonts.uthmani.sha256` is compared to the shipped file's digest; the family is a literal in the schema. | **Validated**, by `verifyRecipe`. |
| **Publishing** | nothing, in a recipe | `publish`/`platforms`/`schedule` are rejected by name, with a message pointing at `PublishPlan`. | **Validated**, by `parseRecipe`. |

Two honest limits of this table:

- **Style rules carry word indices** (`{ surah, ayah, word }`). That is the agent's own styling surface, and a ref is a *selector into data that already exists*: `resolveWordStyle` matches by equality, so a rule naming word 9 of an ayah with 5 words matches nothing. A rule cannot create, reorder or retime a word. `parseRecipe` additionally rejects a rule that targets an ayah outside the recipe's range, so a silent no-op becomes an error.
- **`props.entrance` carries a `durationMs`.** It is stored and edited in the Inspector, and **MEASURED** `renderFrame` never reads it (grep: `entrance` appears only in `Inspector.tsx`, `wordStyleProps.ts` and their tests). It cannot move a word's spoken window. If entrance animation is ever implemented, this ADR's rule stands: it may animate *appearance*, and the word's window stays the data's.

---

## 5. Validation: two stages, both reject-only

### Stage 1 — `parseRecipe(input)` in `@qvg/core`

Pure, synchronous, no network. Returns `{ ok: true, recipe }` or `{ ok: false, issues }` where each issue has `path`, `message` and (new, optional) `code`.

Order matters, and it is deliberate: the forbidden-key scan runs **first**, so an agent that put `"text": "..."` in the document is told why that is impossible, instead of getting a generic "unrecognized key".

Checks beyond the schema: the range is non-empty and inside the mushaf; the text pin lists exactly the range's ayat in order; the timing pin belongs to the same reciter and lists one window per ayah; every rejected ayah has zero words; a word highlight is not requested on non-word timing; style rules target ayat inside the range; `output` container and audio codec can actually be muxed together (Opus-in-MP4 is never written); dimensions are even (4:2:0 cannot encode odd ones).

### Stage 2 — `verifyRecipe(recipe, timeline)` in `src/data/recipe.ts`

Runs against the `CaptionTimeline` the app just built — i.e. against the same functions the studio uses, not a second implementation:

| Check | Function it leans on | Rejection code |
| --- | --- | --- |
| the recitation is the one resolved | `resolveTiming`'s result, via `timeline.meta` | `RECIPE_RECITATION_MISMATCH` |
| canonical token counts per ayah | **`canonicalTokenCount`** (`src/data/timelineBuilder.ts`) — the same tokenizer `reconcileWords` uses | `RECIPE_TEXT_TOKEN_MISMATCH` |
| the canonical letters | SHA-256 over `[{verseKey, uthmani, tokens}]` | `RECIPE_TEXT_DIGEST_MISMATCH` |
| the timing source did not change | `timeline.meta.sourceChain`, `granularity`, `wordTimingKind` | `RECIPE_TIMING_SOURCE_MISMATCH` |
| windows and word counts | `timeline.verses[].startSeconds/endSeconds/words` (ms, via `secondsToMs`) | `RECIPE_TIMING_WINDOW_MISMATCH` |
| the same ayat are rejected | `timeline.meta.rejectedAyahs` | `RECIPE_REJECTED_AYAH_MISMATCH` |
| structural defects | **`validateTimeline`** (same module) → surfaced as warnings | (warning) |
| the font | `UTHMANI_FONT_SHA256` in `src/render/fonts.ts` | `RECIPE_FONT_MISMATCH` |
| the preset exists | `GRADIENT_PRESETS` (`src/render/background.ts`) | `RECIPE_BACKGROUND_UNKNOWN` |
| the frame size matches the aspect | `ASPECTS` (`src/render/frameSize.ts`, now the studio's only copy) | `RECIPE_OUTPUT_ASPECT_SIZE` |

**Reuse, not a second validator.** `canonicalTokenCount`, `validateTimeline` and `secondsToMs` are the app's own; the recipe's style rules are validated by the same `styleRuleSchema` the project document uses (exported from `packages/core/src/validate.ts` for that purpose). There is no recipe-only notion of "a valid word count".

**The text is never edited to match a recipe.** There is no write path to `verse.uthmani` in the verifier; it reads, compares, and returns issues. A recipe whose token count disagrees is rejected with the ayah, both counts, and the instruction to re-export against the current data.

---

## 6. Predictable outcomes, not silent fallbacks

Two cases were called out specifically. Both are now defined outcomes with a named code.

| Case | Outcome | Where |
| --- | --- | --- |
| The recipe asks for `wordHighlight: true` and the reciter serves no word timing | **Rejected** (`RECIPE_WORD_TIMING_UNAVAILABLE`), naming the reciter, the range, the granularity and the source chain, and telling the caller to pick a reciter with word timing or set `wordHighlight: false`. It is not downgraded to ayah-level, because the viewer would then see a different video than the caller asked for. | `verifyRecipe`, and `parseRecipe` catches the self-contradictory case where the pin already says `ayah`. |
| The recipe's range contains a rejected ayah | **Accepted, and named.** Those ayat keep their window, lose their word timing, render at ayah level, and the rejection is carried in the pin (`pins.timing.rejectedAyahs`) and in `verifyRecipe`'s warnings with the ingest reason. A recipe that predicts a different set of rejected ayat is **rejected** (`RECIPE_REJECTED_AYAH_MISMATCH`): the recipe and the data must agree about what the viewer sees. | `verifyRecipe`; tested both ways. |
| `wordHighlight: false` on a reciter with word timing | Accepted: ayah-level is what was asked for. | `verifyRecipe` |

This is the same principle the studio already applies per ayah (`buildTimeline` keeps the chapter's granularity and counts rejected ayat), extended to a document that has to survive being handed to someone else.

---

## 7. Publishing: a separate document, and where the secrets live

Publishing was added to the scope during this pass: the agent should also be able to schedule and publish to the user's connected accounts. It is **not built here**. What this ADR fixes is where it sits.

### 7.1 Decision: a `PublishPlan` that references the recipe digest, never a section inside the recipe

```jsonc
// qvg.publish, version 1 — proposed, not implemented
{
  "kind": "qvg.publish",
  "publishVersion": 1,
  "recipe": { "id": "36-1-3", "sha256": "…the recipe's digest…" },   // what to publish
  "targets": [
    { "platform": "youtube", "accountId": "…", "privacy": "public",
      "title": "…", "description": "…", "tags": ["…"] },
    { "platform": "tiktok", "accountId": "…", "caption": "…" }
  ],
  "scheduleAt": "2027-01-05T09:00:00+02:00"
}
```

Why not a `publish` section inside the recipe:

1. **It is the only way to make "a publish intent can never change what is rendered" a structural fact.** The caption, title and tags are free text a person or an agent wrote; if they lived in the recipe, the recipe would contain text that is not the canonical text — exactly the thing §4 forbids — and the safety argument would degrade from "unrepresentable" to "the renderer happens not to read it".
2. **Re-scheduling must not invalidate a verified video.** A recipe digest is the identity of the frames. Changing a schedule changes the publish document, not the recipe, so an already-verified render stays verified.
3. **A recipe is meant to be committable.** It is the thing a person pastes into a repo or a chat to reproduce a video. It must not be the thing that also carries which account to post to.

`parseRecipe` therefore rejects `publish`/`publishTo`/`platforms`/`schedule` by name with a message pointing at the `PublishPlan`.

### 7.2 Where the secrets live, and how that relates to the proxy

Publishing needs, per platform: an app client id + secret (ours), and per user: an OAuth access token plus a refresh token that must survive a restart.

**MEASURED:** this app has no backend except `api/oauth-token.ts` (exchanges the Quran Foundation client credentials, caches the token per warm isolate) and `api/proxy.ts` (host-whitelisted passthrough). `docs/architecture.md` states the constraint as *zero backend, zero cost*.

So publishing is the **first feature that breaks the zero-backend constraint**, and it breaks it in the one place the constraint was already bent: the two functions. The honest shape:

- The **agent layer stays serverless**. A recipe is rendered in a browser; the CLI is local; no secret is involved in rendering.
- **Publishing is a separate service**, and it must hold refresh tokens per user per platform. That is a database and a secret store, not a stateless function. Where it runs is a decision for the publishing ADR, but the constraint to name now is: **a static host cannot do it**. Cloudflare Pages (the current deployment target) cannot store per-user refresh tokens without Workers + KV/D1, and Vercel functions without a database cannot either.
- The **proxy relationship**: `api/proxy.ts` exists because the browser cannot reach upstreams under COEP. Publishing is not a proxying problem; it is an authorisation-and-storage problem. They should not be merged: the proxy is stateless and host-whitelisted, the publish service is stateful and per-user. Merging them would put long-lived refresh tokens behind the same function that fetches public audio.

### 7.3 What each platform actually costs (checked 2027-01-02 against the platform's own docs)

| Platform | API | Gate | What a free public app can do first |
| --- | --- | --- | --- |
| **YouTube** | Data API v3 `videos.insert`, OAuth scope `https://www.googleapis.com/auth/youtube.upload` ([reference](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert), [guide](https://developers.google.com/youtube/data/guides/uploading_a_video)) | Quota, not review: **100 `videos.insert` calls/day** in their own bucket plus 10 000 units/day overall ([quota calculator](https://developers.google.com/youtube/data/determine_quota_cost)). The guide states plainly that uploads from **unverified API projects are not restricted to private**, so no compliance audit is needed to publish public videos. Google's OAuth side does gate a *public* app: an External app in **Testing** is limited to 100 test users and has 7-day refresh tokens; Published-but-Unverified with sensitive scopes shows the danger warning and is capped at 100 users; verification is required for a public app using sensitive scopes ([OAuth app state overview](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)). | **Yes, first.** One upload endpoint, no app review for the upload itself, 100 videos/day is far above one user's need. The work is OAuth + a token store. |
| **TikTok** | Content Posting API, `video.publish` scope ([overview](https://developers.tiktok.com/docs/en/content-posting-api-overview), [Direct Post](https://developers.tiktok.com/docs/en/content-posting-api-get-started)) | App must have the product added and the scope approved, and — quoted from the overview — **"Until your app passes the Content Posting API audit, all content it posts directly is restricted to private viewing."** The [content sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) describe the audit itself. | **Second.** Technically straightforward; the audit is the gate, and until it passes, posting is private-only. |
| **Instagram** | Instagram Platform content publishing, `instagram_content_publish` / `instagram_business_content_publish` ([content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)) | A **professional (business/creator) account connected to a Facebook Page**; the Page may require Page Publishing Authorization before anything can publish; and App Review for **Advanced Access** when the app serves multiple businesses ([app review](https://developers.facebook.com/documentation/instagram-platform/app-review)). Publishing rate: 100 API-published posts per 24 h on one path, 50 on another, per the same page. | **Last.** The account requirements alone exclude most casual users, and App Review is a per-permission submission with a screencast. |
| **Facebook Pages** | Graph API page publishing, `pages_manage_posts` | Same App Review machinery as Instagram, plus a Page. | With Instagram, not before it. |

**Conclusion (CHOSEN):** if publishing is built, build **YouTube first**: it is the only one of the four where the gate is a quota rather than a review, and the only one whose official documentation says an unverified app can publish publicly. TikTok second, gated on its audit. Instagram/Facebook only after that, and only if the user base actually has professional accounts.

**MEASURED:** the cost that decides the shape is not the API, it is the token store: refresh tokens per user per platform, which the current architecture has nowhere to put.

---

## 8. The agent interface: three options, weighed

The question is what an external agent actually talks to. The constraint that decides it: **the renderer is a browser.** `renderFrame` draws on a canvas and the export path is WebCodecs (`src/export/webcodecs.ts`). There is no server-side renderer, no ffmpeg, and no native renderer on web. Anything that "produces a video" must, somewhere, run this page.

| Option | What it is | Cost | Verdict |
| --- | --- | --- | --- |
| **A. Recipe file + headless CLI** | A Node CLI takes `recipe.json`, launches Chromium through **Playwright** (already a devDependency; CI installs Chromium), loads the built app, calls an in-page command surface (`applyRecipe` → the studio's own `buildTimeline`/`renderFrame`/`exportClip`), and writes the file out. | ~200–400 lines of CLI + a small in-page entry point. No server, no secret, no protocol. Two real unknowns: **whether headless Chromium encodes with WebCodecs at all**, and **whether it has an AAC encoder** (without AAC the export is WebM — `muxPlanFor`). Both are testable in an afternoon. | **CHOSEN.** It reuses the renderer instead of reimplementing it, needs no backend, and the recipe is also the human-readable artifact a person can read, diff and commit. |
| **B. ACP server** (so a harness like T3 Code or Zed can drive it) | A long-running process speaking the editor's agent protocol, exposing tools like `setRange`, `export`. | An ACP server is a process plus a protocol implementation plus lifecycle/auth handling, and it *still* has to reach a browser to render. Its real value is interactive studio driving — an agent editing alongside a human — which is a different product from "produce a video unattended". | **Rejected for now.** It is the right shape for live co-editing later, and it would sit *on top of* the same in-page surface option A needs, so building A first does not block it. |
| **C. HTTP API** | `POST /render {recipe}` → job → file URL. | Requires a server that owns a browser (headless Chrome at ~300–500 MB per instance), a queue, storage for outputs, and auth. It breaks *zero backend, zero cost* on day one, and it is the same server-side-browser cost as A without A's "runs on the user's own machine" property. | **Rejected.** This is the right shape only for a hosted product where the user has no machine in the loop, which is not this. |

What makes A honest rather than hand-wavy: the CLI does not need a new renderer, and it must not get one. If the CLI ever grows its own frame loop, the studio and the CLI can drift and a recipe would mean two different things. The in-page surface is therefore the *only* implementation: the CLI calls it, the studio calls it, and `npm run test:browser`'s golden shots keep proving it.

**Open item:** A's two unknowns are unmeasured here (§11). If headless Chromium cannot encode, the fallback is to run the same CLI against a real browser window (`--headed`), which costs a display server but no new code.

---

## 9. Determinism

### 9.1 The target, stated precisely

**Same recipe → same frames.** That is testable with the existing golden harness (`npm run test:browser`, 7 shots, `changed=0`).

**Same recipe → byte-identical file: not promised, and here is why.** The encoder is the platform's. **MEASURED** the export tries `avc1.640033` with `prefer-hardware`, then default, then `prefer-software`, then VP9, then AV1 (`src/export/webcodecs.ts:322-341`), and takes AAC when the browser has it, else Opus. Two machines therefore produce different bytes for the same frames, and hardware encoders are not even deterministic run-to-run on one machine.

### 9.2 What is nondeterministic today, and what the recipe pins

| Source of drift | Today (MEASURED) | What the recipe does |
| --- | --- | --- |
| the canonical text | fetched live by `fetchQfUthmani` at build time | `pins.canonicalText`: per-ayah token counts + SHA-256 over the text rows; mismatch rejects |
| the timing data | bundled chapter file → QF → `no-word-timing`; no version is compared at load | `pins.timing`: `sourceChain`, granularity, kind, clip offset, per-ayah windows, word counts, rejected ayat, and a SHA-256 over all of it including per-word windows |
| the font | `public/fonts/KFGQPC-Uthmanic-HAFS.otf`, 246 428 bytes | `pins.fonts.uthmani.sha256` = `59e20b24…39bb31`, compared; a re-cut font rejects every old recipe |
| the translation text | fetched live by `fetchQfTranslation`; **no digest is pinned** | **Gap, named below.** The id and language are pinned; the served text is not. |
| the translation *font* | `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif` (`src/render/fonts.ts`) | **Gap, named below.** Metrics differ across OSes, so line wrapping can differ. |
| codec / container | chosen by probing the browser | pinned: `videoCodec`, `audioCodec`, `container` are required fields; a browser that cannot encode the pinned combination must fail rather than substitute |
| fps, bitrate, size | fixed in code (30 fps, 8 Mbps, `ASPECTS`) | pinned as fields, so a future change to a default cannot silently re-render old recipes |
| per-word paint | `resolveWordStyle` over the recipe's rules | in the recipe, and covered by the recipe digest |

**The digest covers the frame.** `sha256(canonicalJson(recipe))` changes when any rendering input changes — a colour, a rule, an fps. That is what a `PublishPlan` references, so "publish the video this plan was approved for" is checkable.

### 9.3 The two gaps, stated rather than papered over

1. **Translation text is not pinned.** A QF translation revision would change the frame while every pin still matched. The fix is a `pins.translation.sha256` over `[{verseKey, text}]`, mirroring the canonical-text pin. Left out of this slice because it needs a decision: is a translation revision a rejection (strict) or a re-render with a note (pragmatic)? **Open question for the user.**
2. **The translation face is a system stack.** Even with a perfect pin set, two OSes can wrap a translation line differently. The fix is to ship a bundled Latin face, as the Uthmani face already is. That is a repo change (a font file + `LICENSE-NOTES.md`), not a recipe change, and it belongs to a follow-up.

---

## 10. What was built in this pass

| File | What it is |
| --- | --- |
| `packages/core/src/recipe.ts` | the schema (`recipeSchema`), `parseRecipe`, `FORBIDDEN_FIELDS`, `canonicalJson`, and the recipe constants (kind, version, `SUPPORTED_TRANSLATION_IDS`, the font family/file) |
| `packages/core/src/validate.ts` | `styleRuleSchema` exported so a recipe rule is validated by the project's own schema; `ValidationIssue.code` added (optional, so nothing existing changes) |
| `packages/core/src/index.ts` | the new exports |
| `src/data/recipe.ts` | the bridge: `recipeFromStudio`, `studioFromRecipe`, `verifyRecipe`, `renderInputsFromRecipe`, `textPinFor`/`timingPinFor`/`fontPinFor`, `parseRecipeText`, `recipeFileName`, `sha256Hex` |
| `src/render/frameSize.ts` | `ASPECTS` and `Aspect`, moved out of `App.tsx` so the recipe and the studio share one copy |
| `src/render/fonts.ts` | `UTHMANI_FONT_SHA256` (the shipped file's digest) and the family name taken from `@qvg/core` |
| `src/render/useStyleEditing.ts` | `replaceAll(rules)`: loading a recipe replaces the rule list in one undo step |
| `src/App.tsx` | two header buttons: export the current state as a recipe; load a recipe (which applies the settings, then verifies the result against the timeline it built, and reports the rejection reason if it does not match) |
| `src/components/icons.tsx` | `RecipeIcon`, `RecipeLoadIcon` |
| `packages/core/src/recipe.test.ts` | 27 tests: the accepted shape, defaults, key-order stability, every forbidden name, and each cross-field rejection |
| `src/data/recipe.test.ts` | 23 tests: the round trip, determinism of the export, the digest covering the frame, both refusals (annotations, custom image), every verification rejection, the two predictable outcomes, and the font pin against the real file bytes |

**MEASURED:** 50/50 tests pass.

```
node node_modules/vitest/vitest.mjs run packages/core/src/recipe.test.ts src/data/recipe.test.ts
 Test Files  2 passed (2)
      Tests  50 passed (50)
```

Caveat, stated because it is a gap and not a detail: the full dependency tree (`npm ci`) did not finish installing in this environment, so `vitest` was run from a minimal install with the same config, and **`npm run typecheck`, `npm run lint` and `npm run build` were not run.** The two modules under test are covered; the `App.tsx` wiring is not type-checked here and must be before merge. CI runs all of it.

### The round trip, concretely

1. Studio state + the built `CaptionTimeline` → `recipeFromStudio` → a document, validated with `parseRecipe` **before it is returned** (so an export can never produce something an import rejects).
2. `studioFromRecipe` → the same state (tested field by field, including the rules).
3. `verifyRecipe(recipe, timeline)` → the render inputs, or the rejection reasons.

The import path in the studio does not trust the file: it applies the settings, rebuilds the timeline through the normal `build()` path, and verifies the recipe against *that* result. A recipe whose pins no longer match the data shows a rejection notice instead of a video.

---

## 11. Open questions for the user

1. **Byte-identical output.** Should determinism mean "same frames" (what this design gives, proved by the golden shots) or "same file" (which would require pinning a software encoder, losing hardware speed, and is still not guaranteed across browser versions)? This ADR assumes frames.
2. **Custom background images.** A recipe currently refuses them, because an image can contain any text. If the agent should be able to use one, the safe form is "the image already in the project, referenced by digest", not a URL the agent supplies.
3. **Annotations.** Same question: refused today, because they draw user text. If the agent should be able to add a note, that is text on a Qur'an video and needs an explicit decision.
4. **Translation pinning** (§9.3): reject on a revision, or re-render with a note? And should more than translation 131 be supported?
5. **Codec pinning has a cost.** A recipe that pins `avc1.640033` + `mp4a.40.2` cannot render on a browser without AAC (Android WebViews have been the case in this repo's own Phase 6 work). Fail, or allow a `webm` fallback recipe variant?
6. **Publishing metadata.** Title, description, caption and tags are free text. They belong to `PublishPlan` (§7.1) — but should the agent be able to *write* them, or only propose them for the user's approval?
7. **ACP.** Is live, interactive studio control by a harness wanted at all? If yes, it is a later phase on top of the same in-page surface.
8. **Where the publish service lives**, given §7.2: publishing needs a database and a secret store, which the current static/Vercel deployment does not have.

---

## 12. Alternatives considered and rejected

- **Reuse `Project` as the recipe.** Rejected (MEASURED): it carries none of the caption, highlight, paint or output settings, so the same document would render different frames. It also carries annotations and custom images, which a recipe must not.
- **Let the recipe carry the text, and diff it against the canonical text.** Rejected: a document that *can* carry text is a document an agent will put text in, and every downstream consumer (a log, a UI preview, a "fix it for me" pass) becomes a place where that text can leak into the frame. The field simply does not exist.
- **Let the recipe carry timings, validated against the data.** Rejected: same argument. A timing field that is validated is still a timing field a reader can believe; the renderer's timing comes from the data, and `renderInputsFromRecipe` has no field for it.
- **A second validator for recipes.** Rejected: two validators drift, and the drift would be invisible. `canonicalTokenCount`, `validateTimeline`, `styleRuleSchema` and `secondsToMs` are the existing ones.
- **Repair a mismatched recipe** (pad the text, rescale the timing, fall back to ayah-level). Rejected: every one of those produces a video that looks right and is not what was asked for. The repo already made this choice once, for ingest (`reconcileWords` returns `null` rather than padding), and this ADR follows it.
- **Server-side rendering.** Rejected: there is no server-side renderer, and building one means a second implementation of `renderFrame` — the exact drift this repo has spent phases preventing.

---

## 13. What this ADR does not cover

- The CLI itself, the in-page command surface it calls, and the headless-WebCodecs spike (§8).
- Publishing, its service, its token store, and its ADR (§7).
- Translation pinning and a bundled Latin face (§9.3).
- Scheduling as a product feature (the roadmap item that precedes this one): a `PublishPlan` with a `scheduleAt` needs a scheduler that survives a closed browser tab, which is the same service as §7.2.
