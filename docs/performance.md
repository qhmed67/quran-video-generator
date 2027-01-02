# Performance: measurements, budgets, enforcement

Phase 7 of `plan-mobile.md`. Every number here was measured on the machine that
ran the branch, with the command shown next to it, and every budget says whether
it is **MEASURED** (a number we have), **CHOSEN** (a limit we picked from the
measurement, with the headroom stated) or **UNKNOWN** (nobody has measured it
yet, so nothing enforces it).

Machine: Linux container, Chromium 159.0.8154.58 (`/usr/bin/google-chrome`), no
GPU, no device throttling except where stated. Numbers from a phone or a laptop
will differ; that is why the device budgets are UNKNOWN and unenforced.

## 1. Cold load of the built static app

```
npm run build:static
node tests/perf/serve.mjs dist-static 4173 &        # gzip on, no-store
node tests/perf/cold-load.mjs http://localhost:4173
```

Bytes are CDP `encodedDataLength` (what crossed the wire, gzip included), split
by whether the request started before the `load` event.

| Route | First paint | Breakdown | On demand (after load) |
| --- | --- | --- | --- |
| Landing `/` | **239,666 B** | JS 167,556 · fonts 62,366 · CSS 8,703 · HTML 1,041 | **796,958 B**: logo 4×113,278 · fonts 333,411 · data 10,435 |
| Studio `/#/studio` | **239,666 B** | same four files | **524,537 B**: logo 2×113,278 · fonts 287,546 · data 10,435 |

Time to interactive, defined as *from navigation start until the route's primary
control exists and a synthetic click on it is handled synchronously*:

| Route | Unthrottled | Slow 4G + 4× CPU (150 ms RTT, 1.6/0.75 Mbit/s) |
| --- | --- | --- |
| Landing | **332 ms** (load event 210 ms) | **1,855 ms** (load event 1,687 ms) |
| Studio | **440 ms** (load event 230 ms) | **2,379 ms** (load event 1,668 ms) |

### Data: how much of the 34 MB loads

`dist-static` is 34,166,251 B, of which **32,541,696 B is `data/`** (the bundled
word timings). Nothing from `data/` is fetched before first paint. On first use
the app fetches:

- `/data/reciters/index.json` — 2,830 B gzipped (23,153 B on disk);
- one chapter file for the default view — `/data/reciters/muhammad-al-luhaidan/chapter/036.json`,
  7,605 B gzipped.

**10,435 B of 32.5 MB, about 0.03%**, and the rest only when a reciter or surah
that needs it is selected. That is the property worth protecting: the timings
are a CDN payload, not part of the app.

## 2. Export throughput

```
npx vite --port 5173 &
node tests/perf/export-throughput.mjs 112 1 4      # short
node tests/perf/export-throughput.mjs 36 1 8       # longer
```

Real UI, real WebCodecs encode and mux, headless Chromium, measured from the
Export click to the finished download. Frames are the encoded duration × 30 fps.
Peak heap is sampled from `Performance.getMetrics` every 200 ms.

| Clip | Duration | Frames | Wall time | Throughput | File | Peak JS heap |
| --- | --- | --- | --- | --- | --- | --- |
| 112:1–4 | 10.6 s | 318 | 14,027 ms | **22.7 fps** | 6.03 MB webm | 13.3 MB |
| 36:1–3 | 13.6 s | 408 | 21,000 ms | **19.4 fps** | 7.83 MB webm | 15.8 MB |
| 36:1–8 | 53.3 s | 1,598 | 65,178 ms | **24.5 fps** | 32.7 MB webm | 11.7 MB |

Longer clips are slightly faster per frame: the encoder warm-up and the audio
slice cost amortise. The export runs at 0.65–0.82× real time here, so a 60-second
reel takes about 75 seconds to write.

## 3. Frame render cost

```
npx vite --port 5199 &
node tests/bench.mjs http://localhost:5199/tests/bench.html
```

`renderFrame` alone, 400 frames per case, 1080×1920 backing store at scale 0.5
(the export resolution) and 540×960 (the preview):

| Case | mean | p95 |
| --- | --- | --- |
| 1080×1920 plain | **8.45 ms** | 12.31 ms |
| 1080×1920 + word highlight | **11.72 ms** | 17.84 ms |
| 1080×1920 + highlight + translation + scrim | **12.52 ms** | 20.37 ms |
| 540×960 plain | **2.38 ms** | 4.49 ms |
| 540×960 + word highlight | **4.44 ms** | 9.47 ms |
| 540×960 + highlight + translation + scrim | **4.75 ms** | 10.21 ms |

A 30 fps frame has 33 ms; the heaviest export case uses about a third of it, and
the preview case under a sixth.

## 4. Budgets

| Budget | Value | Basis | Enforced by |
| --- | --- | --- | --- |
| JS at first paint, gzipped | ≤ **175,000 B** | MEASURED 167,001 B, CHOSEN limit with 4.6% headroom | `tests/gate/perf-budgets.mjs` in CI |
| JS total, gzipped (every chunk) | ≤ **185,000 B** | MEASURED 167,001 B on `main`, CHOSEN ceiling ~10.8% above it | same |
| CSS, gzipped | ≤ **12,000 B** | MEASURED 8,450 B, CHOSEN limit (42% headroom) | same |
| First paint, all bytes | ≤ **300,000 B** | MEASURED 239,036 B (Resource Timing `transferSize`), CHOSEN limit with 25% headroom | same |
| First paint, `/data/` | ≤ **16,384 B** | MEASURED 0 B, CHOSEN limit that leaves room for one small manifest | same |
| Third-party hosts at first paint | **0** | MEASURED 0, kept as a hard rule after the Google Fonts removal | same |
| Export throughput | ≥ **15 fps** | MEASURED 19.4–24.5 fps, CHOSEN floor with ~25% headroom | manual: `tests/perf/export-throughput.mjs` |
| Render, export frame | ≤ **16 ms mean** | MEASURED 12.52 ms worst case, CHOSEN ceiling | manual: `tests/bench.mjs` |
| Cold start on a mid-range Android | ≤ **4 s** to interactive, ≥ **10 fps** export | **UNKNOWN** | nothing: needs the phone, Phase 6 gate |

The gzip numbers in the gate are `gzip -9` of the built file; the browser numbers
in section 1 are what a gzip-capable server actually sent. They differ by a few
hundred bytes of header and gzip level, which is why the budgets are set well
above both.

### Why there are two JS budgets (changed 2027-01-02, ADR-005)

The JS budget used to be one number: every `assets/*.js` gzipped and summed. The
agent layer added a lazily loaded `recipe-*.js` chunk, and that definition
counted it, so a chunk nobody pays for before the page is usable consumed the
first-paint budget. Raising the single budget to fit the feature would have been
the wrong fix, and trimming bytes to sneak under it would have been worse: the
budget would stop meaning "what a visitor pays".

So the definition changed, deliberately, in two parts:

- **JS at first paint** keeps the 175,000 B limit and now measures only the
  scripts that cross before `loadEventEnd` — measured on the files, not on the
  wire, so it means the same thing as the bundle number whatever compression the
  host serves.
- **JS total** is a second, looser limit at 185,000 B over every
  `assets/*.js`, lazily loaded chunks included. Its job is to remove the
  incentive the split would otherwise create: code cannot escape a budget by
  moving into a chunk that loads on a click. If the lazy chunk grows, this number
  moves even when first paint does not.

### What those two numbers do not see, and when to re-derive them

**Both JS checks look only at `dist-static/assets/*.js`.** The total budget globs that
directory, and the first-paint number adds up the files it finds there (a pre-load script
whose file is not in `assets/` contributes 0). A chunk emitted anywhere else — a Web
Worker bundle, a copy of a vendor script served from `public/` — would be invisible to
both budgets. If anything starts being emitted outside `assets/`, extend both checks in
the same commit; do not add a third number beside them.

**The two limits are independent, not derived from each other.** 175,000 and 185,000 were
each chosen against the tree they were measured on, so a change that shrinks the entry
buys the lazy side nothing, and a lazy chunk that grows does not move the first-paint
number. When the agent CLI lands and the recipe layer grows, **re-derive both from a
fresh measurement** rather than raising whichever one goes red: raising one alone is how a
budget quietly stops describing the thing it was written to protect.

Measured with the gate, same dependency set, static build:

| Tree | first-paint JS | total JS | Result |
| --- | --- | --- | --- |
| `main` 3e3d847 | 173,842 B | 173,842 B (1 file) | 6/6 PASS |
| `design/agent-layer` | 176,323 B | 182,830 B (2 files, 6,533 B of it the lazy `recipe-*.js`) | first paint **FAIL** by 1,323 B, total PASS |

Two honest notes about those numbers. First, the branch fails the first-paint
budget **in this environment**, and the environment is not CI: `main` measures
173,842 B here against the 167,001 B CI recorded with the locked tree, so this
dependency set is about 6.8 kB larger than the lock. The branch adds 2,481 B over
`main` here, which puts it near 169,500 B against CI's figure — inside the
budget, by arithmetic rather than by measurement. The reviewer's CI run is the
first real check of that. Second, the two files are the entry and the lazy
chunk: the total budget demonstrably counts the lazy chunk (182,830 B includes
its 6,533 B), which is the property the second budget exists for.

## 5. Enforcement, and proof it bites

```
npm run test:gate:budgets
```

Builds `dist-static` if it is missing, then:

1. gzips every `dist-static/assets/*.js` and `*.css` and compares the totals
   against the total-JS and CSS budgets;
2. loads the landing route in Chromium, reads Resource Timing, and compares the
   bytes whose `startTime` precedes `loadEventEnd` — plus the `/data/` subset,
   the set of third-party hosts, and the gzipped size of the scripts that crossed
   before load (the first-paint JS budget).

CI runs it after the static build step. Both halves were proved able to fail:

- **Total bundle**: adding a module that puts 40 KB of incompressible bytes on
  `window` grew the bundle to 207,536 B gzip and the gate failed
  (`JS gzipped within budget` red). Reverted, green again at 167,001 B. After the
  2027-01-02 split this is the **total JS** budget; the same mutation still
  fails it.
- **First-paint JS**: the `design/agent-layer` branch failed it at 176,323 B
  against 175,000 B in this environment while `main` passed at 173,842 B with the
  same gate and the same dependencies, so the check tracks a real difference
  between two trees rather than a constant. What has **not** been done yet: a
  synthetic mutation that pushes first-paint JS over 175,000 B on a tree that
  otherwise passes, and a mutation that pushes total JS over 185,000 B without
  moving first paint. Both need a static build and a Chromium run, and the build
  step was too slow in the environment where this was written. The reviewer's CI
  run is the first place both will be exercised for real.
- **Data at first paint**: fetching four chapter files during startup pushed
  first-paint `/data/` to 69,144 B and first paint to 308,241 B, and the gate
  failed both (`data within budget` and `bytes within budget` red). Reverted,
  green at 0 B and 239,036 B.

An earlier version of the first-paint check flagged requests in Node by wall
clock and missed both regressions; it now decides from the browser's own
Resource Timing. Worth knowing, because a budget gate that cannot fail is not a
budget.

## 6. Gaps

- **Device budgets are UNKNOWN.** Cold start and export throughput on a
  mid-range Android phone are not measured by anything, and cannot be from CI.
  The Phase 6 gate (a completed export on his phone) is where they get their
  first real numbers; until then the table above says UNKNOWN on purpose.
- **The logo is 113,278 B of PNG** and the landing requests it up to four times.
  Caching hides the repeats in production, but a single mark should not be a
  sixth of the first paint's weight. Compressing it is a real win and has not
  been done.
- **Fonts on demand are 333,411 B on the landing** (500/600 weights plus the
  246,604-byte Uthmani OTF). Only the 400 faces are preloaded; the rest arrive
  when a style needs them. Fine for the studio, worth watching on the landing.
- **No field data.** No LCP/INP/CLS collection and no long-task budget; the TTI
  above is a synthetic probe, not a user metric.
- **No memory ceiling in CI.** Peak heap during export was 11.7–15.8 MB here;
  nothing fails if that grows.
- **`npm run check` does not run the budget gate**; it needs a built static
  bundle, so CI runs it as its own step after `build:static`.
- **The first-paint check has two blind spots, both measured.** A `fetch()` whose body is
  never read produces no Resource Timing entry at all, so a fire-and-forget prefetch of
  `data/` would not be counted (a fetch whose body is read is counted: 7,699 B for one
  chapter file). And a cross-origin resource without `Timing-Allow-Origin` reports
  `transferSize` 0, so third-party bytes do not add to the byte budget; only the
  zero-third-party-host check catches them, and it catches them by host name.
- **A sequential loader can slip past the data budget.** Four chapter fetches started in
  parallel before `load` were counted at 19,506 B and failed the 16,384 B budget; the same
  four started one after another only got the first one in before `load` (7,699 B) and
  passed. The budget measures what crosses before `load`, not what the app intends to fetch.
