/**
 * Shared harness for the evidence gates in `tests/gate/`.
 *
 * Every gate in this directory works the same way: boot the real Vite dev
 * server, open a page in Chromium, import the app's own modules from that
 * server (`/src/...`), and assert on what those modules actually do. Nothing
 * is reimplemented here — a gate that restated the logic it checks would pass
 * while the app broke.
 *
 * Usage:
 *
 *   await withGate({
 *     port: 5282,
 *     name: 'rejected-ayah export',
 *     routes: async (page) => { ...page.route(...) },
 *   }, async ({ page, check }) => {
 *     ...
 *   });
 *
 * `check(label, ok, detail)` records a PASS/FAIL line; the process exits
 * non-zero if any check failed, so CI fails with the gate.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Boot the dev server the page will import modules from. */
function startServer(port) {
  const server = spawn(
    process.execPath,
    [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  server.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
  server.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));
  return server;
}

function stopServer(server) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      resolve();
    }, 5000);
    server.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    server.kill('SIGTERM');
  });
}

async function waitForServer(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${baseUrl}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error('dev server did not start');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * Import the app modules once per page and keep them on `window.__gate`.
 * The page is the app's own dev-server module graph, so a change to the
 * resolver, the builder or the renderer is what the gate sees.
 */
export const PAGE_BOOT = async () => {
  const [resolver, builder, render, layout, controls, core] = await Promise.all([
    import('/src/data/resolver.ts'),
    import('/src/data/timelineBuilder.ts'),
    import('/src/render/renderFrame.ts'),
    import('/src/render/layoutIndex.ts'),
    import('/src/components/studioControls.tsx'),
    import('/src/data/types.ts'),
  ]);
  // The renderer draws with the shipped Uthmani face and is told
  // `uthmaniLoaded: true`. If that face is still decoding when a probe runs,
  // the painted glyphs and the measured word boxes can come from different
  // fonts, and a per-word brightness probe then reads every word as equally
  // lit. Wait for the face here so every gate measures the same font state the
  // studio measures.
  await document.fonts.load("400 100px 'KFGQPC HAFS Uthmanic Script'");
  await document.fonts.ready;
  globalThis.__gate = { resolver, builder, render, layout, controls, core };
};

/**
 * Render one frame twice (word highlight off, then on) and report, per word
 * of the verse visible at `tSeconds`, how many pixels the highlight changed.
 *
 * The renderer's own `createLayoutIndex` supplies the boxes, so the boxes are
 * where the glyphs actually are. The word with the most changed pixels is the
 * word the renderer highlighted; -1 means nothing was highlighted.
 */
export const PROBE_FRAME = async ({ timeline, tSeconds, width = 1080, height = 1920 }) => {
  const { render, layout } = globalThis.__gate;
  const fonts = {
    uthmani: "'KFGQPC HAFS Uthmanic Script', serif",
    translation: 'sans-serif',
    uthmaniLoaded: true,
  };
  const bounds = render.defaultBounds(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const base = {
    timeline,
    frameWidth: width,
    frameHeight: height,
    captionsOn: { uthmani: true, translation: false },
    fonts,
    bounds,
    textAlignX: 'center',
  };
  const snap = (wordHighlightEnabled) => {
    render.clearRenderCaches();
    render.renderFrame(canvas, { ...base, tSeconds, wordHighlightEnabled });
    return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data);
  };
  const plain = snap(false);
  const lit = snap(true);
  let totalChanged = 0;
  let ink = 0;
  for (let i = 0; i < plain.length; i += 4) {
    if (plain[i + 3] > 0) ink += 1;
    const delta =
      Math.abs(lit[i] - plain[i]) +
      Math.abs(lit[i + 1] - plain[i + 1]) +
      Math.abs(lit[i + 2] - plain[i + 2]);
    if (delta > 24) totalChanged += 1;
  }

  const verse =
    timeline.verses.find((v) => tSeconds >= v.startSeconds && tSeconds < v.endSeconds) ??
    (tSeconds >= (timeline.verses.at(-1)?.endSeconds ?? 0)
      ? timeline.verses.at(-1)
      : timeline.verses[0]);
  if (!verse || !verse.words) {
    return {
      verseKey: verse?.verseKey ?? null,
      hasWords: false,
      dominant: -1,
      words: [],
      totalChanged,
      ink,
    };
  }

  const index = layout.createLayoutIndex(canvas, verse, {
    fonts,
    bounds,
    align: 'center',
    deviceScale: 1,
  });
  // The renderer dims every idle word while the active one stays at full
  // opacity, so "which word is highlighted" is a brightness ratio per word
  // box, not a pixel diff: a big word changes more pixels than a small one
  // even when it is the idle one. A ratio near 1 means the word was painted
  // at full strength; near IDLE_OPACITY (~0.55) means it was dimmed.
  const words = index.words.map((w) => {
    const x0 = Math.max(0, Math.floor(w.x));
    const x1 = Math.min(width, Math.ceil(w.x + w.width));
    const y0 = Math.max(0, Math.floor(w.y - w.height));
    const y1 = Math.min(height, Math.ceil(w.y));
    let lumPlain = 0;
    let lumLit = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * width + x) * 4;
        lumPlain += (plain[i] + plain[i + 1] + plain[i + 2]) / 3;
        lumLit += (lit[i] + lit[i + 1] + lit[i + 2]) / 3;
      }
    }
    return {
      index: w.index,
      ratio: lumPlain > 0 ? lumLit / lumPlain : 0,
      lumPlain,
      lumLit,
      // Geometry is carried out of the page so a failure can say whether two
      // words shared one box (which reads as "both words are the active one").
      x: Number(w.x.toFixed(2)),
      y: Number(w.y.toFixed(2)),
      width: Number(w.width.toFixed(2)),
      height: Number(w.height.toFixed(2)),
      boxPx: Math.max(0, x1 - x0) * Math.max(0, y1 - y0),
    };
  });
  let dominant = -1;
  let best = 0;
  for (const w of words) {
    if (w.ratio > best) {
      best = w.ratio;
      dominant = w.index;
    }
  }
  // CHOSEN THRESHOLDS, not derived ones. Measured on surah 112 today: the
  // active word reads 1.11-1.20, idle words 0.72-0.84, so 0.95 separates them
  // with room, and a 0.1 spread rejects the identical-frame case (every ratio
  // exactly 1). Both numbers depend on the palette: a theme that dims idle
  // words less, or boosts the active word less, could push idle above 0.95 and
  // false-fail a perfectly good renderer. If that happens, re-measure the two
  // bands on the new palette and move the constants; do not treat them as
  // derived from the code.
  const ratios = words.map((w) => w.ratio);
  const spread = ratios.length ? Math.max(...ratios) - Math.min(...ratios) : 0;
  if (best < 0.95 || spread < 0.1) dominant = -1;
  return { verseKey: verse.verseKey, hasWords: true, dominant, words, totalChanged, ink };
};

export async function withGate({ port, name, routes }, body) {
  const server = startServer(port);
  const baseUrl = `http://localhost:${port}`;
  let failures = 0;
  const check = (label, ok, detail) => {
    if (ok) {
      console.log(`PASS ${label}`);
    } else {
      console.log(`FAIL ${label}${detail ? ` :: ${detail}` : ''}`);
      failures += 1;
    }
  };

  let browser = null;
  try {
    await waitForServer(baseUrl, 60000);
    browser = await chromium.launch(
      process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => {
      console.log(`PAGEERROR: ${e.message}`);
      failures += 1;
    });
    // Routes must be in place before the app loads: the reciter catalog and
    // the chapter files are fetched and cached on first paint.
    if (routes) await routes(page);
    await page.goto(`${baseUrl}/#/studio`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(PAGE_BOOT);
    await body({ page, check, baseUrl });
  } catch (err) {
    console.log(`FAIL gate :: ${err instanceof Error ? err.message : String(err)}`);
    failures += 1;
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
  }

  if (failures > 0) {
    console.log(`\n${name}: ${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log(`\n${name}: all checks passed.`);
}
