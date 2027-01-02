/**
 * Performance budgets (docs/performance.md).
 *
 *   node tests/gate/perf-budgets.mjs
 *
 * Two checks, both cheap enough for every push:
 *  1. Bundle size: the gzipped JS and CSS of the static build, against the
 *     budgets in docs/performance.md.
 *  2. First paint: what the landing route actually transfers before the load
 *     event, in a real browser against the built bundle, including a check that
 *     no third-party host is contacted at all.
 *
 * Builds dist-static first if it is missing, so the gate can run on its own.
 * Bytes for the bundle are gzip -9 of the file; the browser numbers are CDP's
 * encodedDataLength (what crossed the wire).
 */
import { execFileSync, spawn } from 'node:child_process';
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const dist = path.join(root, 'dist-static');
const PORT = 5287;

// Budgets live here and in docs/performance.md; keep the two in step.
//
// Two JS budgets, deliberately (ADR-005 §10):
//  - first-paint JS is what a visitor pays before the page is usable: the
//    scripts that cross before loadEventEnd, gzipped. A chunk that only loads
//    when someone clicks a button is not part of it.
//  - total JS is every assets/*.js, lazily loaded chunks included. Without it,
//    moving code into a lazy chunk would be a way to escape the budget above;
//    with it, code has to fit somewhere real wherever it lives.
const BUDGET = {
  firstPaintJsGzip: 175_000,
  totalJsGzip: 185_000,
  cssGzip: 12_000, // measured 8,530
  firstPaintBytes: 300_000, // measured 239,666
  firstPaintDataBytes: 16_384, // measured 0
};

if (!existsSync(path.join(dist, 'index.html'))) {
  console.log('dist-static missing, building it');
  execFileSync('npm', ['run', 'build:static'], { cwd: root, stdio: 'inherit' });
} else {
  // A build left over from an earlier run is not evidence about the source in
  // front of us: measuring a stale bundle passes while the code regresses. The
  // gate is run by hand as well as in CI, where it follows build:static, so it
  // checks its own freshness rather than trusting whoever ran it last.
  const newest = (target) => {
    const f = path.join(root, target);
    if (!existsSync(f)) return 0;
    if (!statSync(f).isDirectory()) return statSync(f).mtimeMs;
    let newestMtime = 0;
    for (const entry of readdirSync(f, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      newestMtime = Math.max(newestMtime, newest(path.join(target, entry.name)));
    }
    return newestMtime;
  };
  const sourceTime = Math.max(
    newest('src'),
    newest('public'),
    newest('packages'),
    newest('index.html'),
    newest('vite.config.ts'),
  );
  if (statSync(path.join(dist, 'index.html')).mtimeMs < sourceTime) {
    console.log('dist-static is older than the source, rebuilding it');
    execFileSync('npm', ['run', 'build:static'], { cwd: root, stdio: 'inherit' });
  }
}

const results = [];
const check = (label, ok, detail) => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} - ${detail}`);
};

// ---- 1. Bundle size -------------------------------------------------------
const assets = path.join(dist, 'assets');
const files = readdirSync(assets);
const gzipOf = (f) => gzipSync(readFileSync(path.join(assets, f)), { level: 9 }).length;
const js = files.filter((f) => f.endsWith('.js'));
const css = files.filter((f) => f.endsWith('.css'));
const totalJsBytes = js.reduce((n, f) => n + gzipOf(f), 0);
const cssBytes = css.reduce((n, f) => n + gzipOf(f), 0);
const rawJs = js.reduce((n, f) => n + statSync(path.join(assets, f)).size, 0);
check(
  'bundle: total JS gzipped within budget',
  totalJsBytes <= BUDGET.totalJsGzip,
  `${totalJsBytes} B gzip (raw ${rawJs} B) vs budget ${BUDGET.totalJsGzip} B, ${js.length} file(s)`,
);
check(
  'bundle: CSS gzipped within budget',
  cssBytes <= BUDGET.cssGzip,
  `${cssBytes} B gzip vs budget ${BUDGET.cssGzip} B, ${css.length} file(s)`,
);

// ---- 2. First paint -------------------------------------------------------
const server = spawn(
  process.execPath,
  [path.join(root, 'tests/perf/serve.mjs'), dist, String(PORT)],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
const waitForServer = async () => {
  for (let i = 0; i < 200; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('static server did not start');
};

let browser;
try {
  await waitForServer();
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  );
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  const base = `http://localhost:${PORT}`;
  await page.goto(`${base}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  // Resource Timing gives each request's start time against the navigation and
  // the bytes it actually transferred; comparing against loadEventEnd is how
  // "before first paint" is decided, rather than by wall clock in Node.
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const loadEnd = nav ? nav.loadEventEnd : performance.now();
    return {
      loadEnd,
      resources: performance.getEntriesByType('resource').map((e) => ({
        url: e.name,
        start: e.startTime,
        bytes: e.transferSize,
        encoded: e.encodedBodySize,
      })),
    };
  });
  const initial = timing.resources.filter((r) => r.start < timing.loadEnd);
  const initialBytes = initial.reduce((n, r) => n + r.bytes, 0);
  const dataBytes = initial
    .filter((r) => new URL(r.url).pathname.startsWith('/data/'))
    .reduce((n, r) => n + r.bytes, 0);
  const thirdParty = [
    ...new Set(
      initial
        .map((r) => {
          try {
            return new URL(r.url).host;
          } catch {
            return '';
          }
        })
        .filter((h) => h && !/^(localhost|127\.0\.0\.1)/.test(h)),
    ),
  ];
  // First-paint JS: the scripts the browser actually fetched before the load
  // event, measured on the files rather than on the wire so the number means
  // the same thing as the bundle budget above (gzip -9 of the file), whatever
  // compression the host happens to serve.
  const initialJs = initial.filter((r) => new URL(r.url).pathname.endsWith('.js'));
  const initialJsFiles = initialJs.map((r) => path.basename(new URL(r.url).pathname));
  const firstPaintJsBytes = initialJsFiles.reduce(
    (n, f) => n + (existsSync(path.join(assets, f)) ? gzipOf(f) : 0),
    0,
  );
  check(
    'first paint: JS gzipped within budget',
    firstPaintJsBytes <= BUDGET.firstPaintJsGzip,
    `${firstPaintJsBytes} B gzip vs budget ${BUDGET.firstPaintJsGzip} B (${initialJsFiles.join(', ') || 'no script'})`,
  );
  check(
    'first paint: bytes within budget',
    initialBytes <= BUDGET.firstPaintBytes,
    `${initialBytes} B vs budget ${BUDGET.firstPaintBytes} B (${initial.length} requests)`,
  );
  check(
    'first paint: data within budget',
    dataBytes <= BUDGET.firstPaintDataBytes,
    `${dataBytes} B of /data/ vs budget ${BUDGET.firstPaintDataBytes} B`,
  );
  check(
    'first paint: no third-party host',
    thirdParty.length === 0,
    thirdParty.length ? thirdParty.join(', ') : 'none contacted',
  );
} finally {
  if (browser) await browser.close();
  server.kill('SIGKILL');
}

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${failed.length ? 'FAILED' : 'PASSED'}: ${results.length - failed.length}/${results.length} performance budget checks.`,
);
process.exit(failed.length ? 1 : 0);
