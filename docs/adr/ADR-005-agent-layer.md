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
    "fonts": { "uthmani": { "family": "KFGQPC HAFS Uthmanic Script", "sha256": "…" } },
    // present exactly when captions.translation.enabled is true:
    "translation": { "translationId": 131, "language": "en", "verses": [ { "verseKey": "36:1", "sha256": "…" } ], "sha256": "…" }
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
| `pins.translation` | | **required exactly when `captions.translation.enabled` is true**: a translation that renders must be pinned, per ayah, so a revision upstream rejects the recipe and names the ayah |
| `output.container` | | `mp4` or `webm` fail rather than substitute; `any` is the explicit escape hatch (a WebView without AAC writes WebM), and the produced container is reported in the output metadata |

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
| **The translation** (the only non-canonical text on screen) | on/off, and a served id | The id must be in `SUPPORTED_TRANSLATION_IDS`, and the served text is pinned per ayah (`pins.translation`). The agent cannot supply, edit or reword it. | **Validated**, by `parseRecipe` and `verifyRecipe`. |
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
  "scheduleAt": "2027-01-05T09:00:00+02:00",
  "approval": { "proposedBy": "agent", "approvedBy": "user", "approvedAt": "2027-01-04T18:12:00+02:00" }
}
```

**The agent proposes the metadata; a person approves it.** Title, description, caption and tags are free text published under the user's name, so they follow the same rule as any message sent as him: the agent may draft them, and nothing is posted until he has approved the exact words. The `approval` block records who approved and when; the publisher refuses a target whose text has no approval. That is the conservative reading of "the agent controls the dashboard": it may prepare the whole plan, and a human presses the last button.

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
- **Where it runs is undecided, and it is the user's call** because it needs his account. So the design constraint is: the publisher is a thin, replaceable component behind one interface — `publish(plan, artifact) → { platform, postId } | { platform, error }` plus `accounts()` — so the choice between a Cloudflare Pages Function with KV/D1, the existing Vercel functions with a database, or anything else stays outside the app. Nothing in the studio or the recipe may depend on which one it is.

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

**Deterministic means the same frames, not the same file** (decided in review, 2027-01-02). The existing golden harness proves it: `npm run test:browser`, 7 shots, `changed=0 (0.000%)`.

**The file is reproducible in content, not byte-identical, and that is the accepted target.** The encoder is the platform's. The encoder is the platform's. **MEASURED** the export tries `avc1.640033` with `prefer-hardware`, then default, then `prefer-software`, then VP9, then AV1 (`src/export/webcodecs.ts:322-341`), and takes AAC when the browser has it, else Opus. Two machines therefore produce different bytes for the same frames, and hardware encoders are not even deterministic run-to-run on one machine. Pinning a software encoder would buy that guarantee only on one browser build, at the cost of the hardware speed the export path exists for, and it still would not hold across versions — so it is not worth having. What is promised instead: the same frames, the same codec and container, the same parameters, and a recipe digest that identifies them.

### 9.2 What is nondeterministic today, and what the recipe pins

| Source of drift | Today (MEASURED) | What the recipe does |
| --- | --- | --- |
| the canonical text | fetched live by `fetchQfUthmani` at build time | `pins.canonicalText`: per-ayah token counts + SHA-256 over the text rows; mismatch rejects |
| the timing data | bundled chapter file → QF → `no-word-timing`; no version is compared at load | `pins.timing`: `sourceChain`, granularity, kind, clip offset, per-ayah windows, word counts, rejected ayat, and a SHA-256 over all of it including per-word windows |
| the font | `public/fonts/KFGQPC-Uthmanic-HAFS.otf`, 246 428 bytes | `pins.fonts.uthmani.sha256` = `59e20b24…39bb31`, compared; a re-cut font rejects every old recipe |
| the translation text | fetched live by `fetchQfTranslation` | `pins.translation`: a per-ayah digest plus one over the whole range, required whenever the recipe draws a translation. A revision upstream rejects the recipe and names the ayah whose wording moved. |
| the translation *font* | `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif` (`src/render/fonts.ts`) | **Gap, named below.** Metrics differ across OSes, so line wrapping can differ. |
| codec / container | chosen by probing the browser | pinned: `videoCodec`, `audioCodec`, `container` are required fields; a browser that cannot encode the pinned combination must fail rather than substitute |
| fps, bitrate, size | fixed in code (30 fps, 8 Mbps, `ASPECTS`) | pinned as fields, so a future change to a default cannot silently re-render old recipes |
| per-word paint | `resolveWordStyle` over the recipe's rules | in the recipe, and covered by the recipe digest |

**The digest covers the frame.** `sha256(canonicalJson(recipe))` changes when any rendering input changes — a colour, a rule, an fps. That is what a `PublishPlan` references, so "publish the video this plan was approved for" is checkable.

### 9.3 The one gap left, stated rather than papered over

**The translation face is a system stack** (`system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`). Even with a perfect pin set, two OSes can wrap a translation line differently, so "same frames" holds on a given platform but not necessarily across platforms. The fix is to ship a bundled Latin face, as the Uthmani face already is: a repo change (a font file plus `LICENSE-NOTES.md`), not a recipe change, and it belongs to a follow-up. Until then, a recipe rendered on two machines can differ in translation line breaks — a real limit, and the only one left in this table.

Translation text is no longer a gap: it is pinned (§9.2) and rejected on a revision, because a silent visual change is exactly what the pins exist to prevent.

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
| `packages/core/src/recipe.test.ts` | 30 tests: the accepted shape, defaults, key-order stability, every forbidden name, the translation-pin requirement, the `any` container, and each cross-field rejection |
| `src/data/recipe.test.ts` | 26 tests: the round trip, determinism of the export, the digest covering the frame, both refusals (annotations, custom image), every verification rejection including a revised translation, the two predictable outcomes, and the font pin against the real file bytes |
| `src/agent/surface.ts` | the in-page command surface's contract (`window.qvg`): `applyRecipe`, `exportRecipe`, `exportVideo`, types only so it costs nothing in the bundle |
| `packages/core/src/fonts.ts` | `UTHMANI_FONT_FAMILY`/`UTHMANI_FONT_FILE` moved beside `FontSet`, so the studio can name the face without importing the recipe module |
| `packages/core/package.json`, `vite.config.ts`, `tsconfig.json` | a `@qvg/core/recipe` subpath export, so the recipe schema is reachable without the barrel that the app imports at first paint |
| `.gitignore` | the agent/planning block is now root-anchored (`/core/`, `/agent/`, `/AGENTS.md`, `/.opencode/`, `/.plan/`, and the design folder): a bare pattern matches at any depth, so `core/` was ignoring `packages/core/` and `agent` would have ignored `src/agent/`. Probed with `git check-ignore` on `src/agent/__probe.ts` |

### Every rejection carries a code

A caller that branches on `code` cannot branch on `undefined`, so `parseRecipe` now gives every issue one: the hand-written checks carry theirs (zod keeps it in `params`, so the code sits next to the check it belongs to), and the shape errors the schema produces itself get `RECIPE_UNKNOWN_FIELD` for an unknown key, `RECIPE_FRAME_SIZE` for an odd dimension, `RECIPE_TRANSLATION_ID` for an unsupported translation, and `RECIPE_SCHEMA` otherwise. `codeOf` in `packages/core/src/recipe.ts` is the whole mapping, and a test walks fifteen malformed documents asserting that every issue that comes back has a non-empty `code` and a `path`.

**MEASURED**, run in this environment against the repo's own config:

```
node node_modules/vitest/vitest.mjs run packages/core/src/recipe.test.ts src/data/recipe.test.ts
 Test Files  2 passed (2)
      Tests  56 passed (56)

node node_modules/typescript/bin/tsc --noEmit
 0 errors (whole repo: src, packages, api, tests, tools)

node node_modules/vite/bin/vite.js build
 ✓ built in 16.39s

node node_modules/oxlint/bin/oxlint .
 1 error, 45 warnings — the error is pre-existing (tools/timing/derive-ayat-timing.ts:177,
 unused `clamped`); no diagnostic in any file this ADR adds or changes
```

### Bundle cost, and why the recipe is a lazy chunk

The recipe layer is only needed when someone exports or loads a recipe, so it must not be in the first-paint bundle. Two things were needed to get it out:

1. **The dynamic import.** `src/App.tsx` loads `./data/recipe` inside the two header handlers and inside `build`'s verification step, so nothing about the schema is in the entry.
2. **The subpath export.** That alone was not enough: `packages/core/src/index.ts` re-exported the recipe module, and the app imports that barrel, so rolldown kept the schema (its `z.strictObject(...)` calls are not provably side-effect-free) in the entry. The recipe is now `@qvg/core/recipe` and is no longer on the barrel. **MEASURED** that this mattered: with the dynamic import alone the entry was 595.59 kB (gzip 181.21 kB); with the subpath too it is 585.30 kB (gzip 178.31 kB).

**MEASURED**, same dependency set, `publicDir` off so the measurement is the JavaScript:

| Build | entry JS | entry gzip | lazy chunk |
| --- | --- | --- | --- |
| `main` 3e3d847 | 577.59 kB | 175.76 kB | — |
| this branch | 585.30 kB | 178.31 kB | `recipe-*.js` 21.44 kB (gzip 6.35 kB) |
| delta | +7.71 kB | **+2.55 kB** | +6.35 kB, loaded on demand |

The entry delta is the App wiring (two buttons, the import glue, the surface's three callbacks and their messages).

**The budget definition changed with this branch**, because the old one summed every `assets/*.js` and therefore charged a lazily loaded chunk to first paint. The JS budget is now two: **first-paint JS at 175,000 B** (scripts that cross before `loadEventEnd`) and **total JS at 185,000 B** (every chunk, so code cannot hide in a lazy one). Both are recorded in `docs/performance.md` with the reason and the measurements, which are worth repeating here because they are not flattering:

| Tree, same dependencies | first-paint JS | total JS | Result |
| --- | --- | --- | --- |
| `main` 3e3d847 | 173,842 B | 173,842 B | 6/6 PASS |
| this branch | 176,323 B | 182,830 B | first paint FAIL by 1,323 B |

The branch fails the first-paint budget **in the environment this was written in**, where `main` itself measures 173,842 B against the 167,001 B CI recorded with the locked tree — a 6.8 kB difference in the dependency set. The branch adds 2,481 B over `main` here, which puts it near 169,500 B against CI's figure: inside the budget by arithmetic, not by measurement. That arithmetic is the reviewer's to confirm, and it is the reason this ADR does not claim the branch is green.

### What has not been run here

Named plainly so nobody assumes coverage that does not exist. Run: `tsc --noEmit` (0 errors), the two recipe test files (57/57), `vite build` (ok), `oxlint` (below), and the performance-budget gate (`test:gate:budgets`, 6 checks, numbers above — the branch fails one of them here). **Not run:** the golden shots (`npm run test:browser`), the other five gates (`test:gate`, `rejected-ayah`, `render-boundary`, `badge-range`, `css-parity`, `a11y-keyboard`), and the catalog/export-container live checks. The reviewer's run is the first time those see this branch.

**Lint, with the repo's own locked oxlint (1.94.0), not the newer one an ad-hoc install pulls in:**

| Tree | Result |
| --- | --- |
| `main` 3e3d847 | 35 warnings, 0 errors |
| this branch | 37 warnings, 0 errors |

The two extra warnings are in `packages/core/src/style.ts:153` and `packages/core/src/text.ts:18`, **files this branch does not touch** (each warns when linted directly; the full-tree scan on `main` happened to skip them). No warning and no error in any file this branch adds or changes.

How the checks were made to run, stated because the first attempt failed: `npm ci` did not finish here (the full tree is large and slow in this environment), so the packages `tsc`, `vite` and the tests need were installed into a scratch prefix at the versions in `package-lock.json` and linked into `node_modules/`. `npm run check` was therefore not run end to end; the four commands above are the ones it wraps, and they pass.

### The round trip, concretely

1. Studio state + the built `CaptionTimeline` → `recipeFromStudio` → a document, validated with `parseRecipe` **before it is returned** (so an export can never produce something an import rejects).
2. `studioFromRecipe` → the same state (tested field by field, including the rules).
3. `verifyRecipe(recipe, timeline)` → the render inputs, or the rejection reasons.

The import path in the studio does not trust the file: it applies the settings, rebuilds the timeline through the normal `build()` path, and verifies the recipe against *that* result. A recipe whose pins no longer match the data shows a rejection notice instead of a video.

---

## 11. Questions closed in review (2027-01-02)

The eight questions this ADR first left open were answered in review. Each answer is now part of the design above; they are recorded here so the reasoning is not lost.

| Question | Answer | Where it landed |
| --- | --- | --- |
| Does deterministic mean the same frames or the same file? | **Same frames.** A pinned software encoder would cost the hardware speed for a guarantee no browser can give across versions. The file is reproducible in content, not byte-identical, with the reason stated. | §9.1 |
| Custom background images? | **Refused, keep it.** An image can carry text and the boundary is absolute. | §3.2, §4 |
| Annotations? | **Refused for the agent.** It draws the user's own text on a Qur'an video, and the user stated the boundary himself. | §3.2, §4 |
| Translation pinning? | **Pin the digest and reject on a revision, naming the ayah.** No re-render with a note: a silent visual change is what the pins exist to prevent. More translation ids is separate work. | §9.2, §9.3, and implemented |
| A pinned codec that the platform cannot produce? | **Fail with a named reason, never substitute.** An explicit `container: "any"` escape hatch is allowed, and the produced container is recorded in the output metadata. The Android WebView case is real, so the hatch is worth having — but it is chosen, not fallen back to. | §3.2, §8 |
| Publishing metadata? | **The agent proposes title, description, caption and tags; a human approves before anything is posted.** Same rule as anything that goes out under his name. | §7.1 |
| ACP now? | **Not now.** The recipe plus CLI surface is the foundation; ACP would sit on top of it later. | §8 |
| Where does the publish service live? | **Undecided, and it is his call** because it needs his account. Design it as a thin, replaceable component behind an interface so the choice does not leak into the app. | §7.2 |

Two things remain genuinely open, and neither blocks review:

1. **The translation face** (§9.3): ship a bundled Latin face so translation line breaks are identical across platforms. Repo work, not recipe work.
2. **The publish service's home** (§7.2), which waits on the user's account.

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
- A bundled Latin face for the translation (§9.3). The translation *text* is pinned; its *face* is still a system stack.
- Scheduling as a product feature (the roadmap item that precedes this one): a `PublishPlan` with a `scheduleAt` needs a scheduler that survives a closed browser tab, which is the same service as §7.2.
