/**
 * Cold-load measurement for the built static bundle.
 *
 *   node tests/perf/serve.mjs dist-static 4173 &
 *   node tests/perf/cold-load.mjs http://localhost:4173
 *
 * Reports, per route (landing, studio):
 *  - transferred bytes by kind (js, css, font, data, html, image), split into
 *    what arrives before the load event and what is fetched on demand after it;
 *  - time to interactive, defined as: from navigation start until the route's
 *    primary control exists and a synthetic click on it is handled synchronously;
 *  - the same under CDP throttling (Slow 4G + 4x CPU).
 *
 * Bytes are CDP's encodedDataLength, i.e. what actually crossed the wire.
 */
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:4173';
const executablePath = process.env.CHROME_PATH || undefined;

const THROTTLE = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
  connectionType: 'cellular4g',
};

function kindOf(url) {
  const u = new URL(url);
  if (u.pathname.startsWith('/fonts/')) return 'font';
  if (u.pathname.startsWith('/data/')) return 'data';
  if (u.pathname.endsWith('.js')) return 'js';
  if (u.pathname.endsWith('.css')) return 'css';
  if (u.pathname.endsWith('.html') || u.pathname === '/') return 'html';
  if (/\.(png|ico|svg)$/.test(u.pathname)) return 'image';
  return 'other';
}

async function measure(browser, { route, throttled }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (throttled) {
    await cdp.send('Network.emulateNetworkConditions', THROTTLE);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }

  const reqs = new Map();
  cdp.on('Network.responseReceived', (e) => {
    if (!e.response.url.startsWith(base)) return;
    reqs.set(e.requestId, {
      url: e.response.url,
      kind: kindOf(e.response.url),
      bytes: 0,
      at: Date.now(),
    });
  });
  cdp.on('Network.loadingFinished', (e) => {
    const r = reqs.get(e.requestId);
    if (r) r.bytes = e.encodedDataLength;
  });

  await page.goto(`${base}/${route}`, { waitUntil: 'load' });
  const loadedAt = Date.now();

  const tti = await page.evaluate(async () => {
    const deadline = performance.now() + 30000;
    const findCta = () =>
      document.querySelector('.landing__cta a, .landing__cta button, .transport__actions button');
    while (!findCta() && performance.now() < deadline) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    const el = findCta();
    if (!el) return null;
    let handled = null;
    const onClick = () => {
      handled = performance.now();
    };
    el.addEventListener('click', onClick, { once: true, capture: true });
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 50));
    el.removeEventListener('click', onClick, true);
    return { interactiveAt: handled === null ? null : Math.round(handled) };
  });

  await page.waitForTimeout(4000);

  const all = [...reqs.values()];
  const initial = all.filter((r) => r.at <= loadedAt);
  const onDemand = all.filter((r) => r.at > loadedAt);
  const sum = (list) => list.reduce((n, r) => n + r.bytes, 0);
  const byKind = (list) => {
    const out = {};
    for (const r of list) out[r.kind] = (out[r.kind] ?? 0) + r.bytes;
    return out;
  };
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    return n
      ? {
          domContentLoaded: Math.round(n.domContentLoadedEventEnd),
          loadEvent: Math.round(n.loadEventEnd),
        }
      : null;
  });

  const result = {
    route: route || '/',
    throttled,
    requests: all.length,
    initialBytes: sum(initial),
    initialByKind: byKind(initial),
    onDemandBytes: sum(onDemand),
    onDemandByKind: byKind(onDemand),
    onDemandFiles: onDemand.map((r) => ({ url: r.url.replace(base, ''), bytes: r.bytes })),
    loadEventMs: nav?.loadEvent ?? null,
    ttiMs: tti?.interactiveAt ?? null,
  };
  await context.close();
  return result;
}

const browser = await chromium.launch(executablePath ? { executablePath } : {});
const out = { browser: browser.version(), base, results: [] };
try {
  for (const throttled of [false, true]) {
    for (const route of ['', '#/studio']) {
      out.results.push(await measure(browser, { route, throttled }));
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(out, null, 2));
