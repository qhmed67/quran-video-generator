/**
 * Export throughput: how fast the app turns a timeline into a file.
 *
 *   npx vite --port 5173 &
 *   node tests/perf/export-throughput.mjs 112 1 4
 *
 * Drives the real UI in headless Chromium, times from the Export click to the
 * finished download, and samples the renderer's JS heap while it runs. Frames
 * are counted from the encoded duration at 30 fps, which is what the exporter
 * writes.
 */
import { chromium } from 'playwright';

const [, , surah = '112', from = '1', to = '4'] = process.argv;
const base = process.env.EXPORT_BASE ?? 'http://localhost:5173';
const executablePath = process.env.CHROME_PATH || undefined;

const browser = await chromium.launch(
  executablePath ? { executablePath, args: ['--no-sandbox'] } : { args: ['--no-sandbox'] },
);
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  acceptDownloads: true,
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');

try {
  await page.goto(`${base}/#/studio`, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForFunction(
    () => document.querySelector('select.select')?.options.length >= 2,
    null,
    {
      timeout: 60000,
    },
  );
  const inputs = page.locator('input[type="number"]');
  await inputs.nth(0).fill(String(surah));
  await inputs.nth(1).fill(String(from));
  await inputs.nth(2).fill(String(to));
  await page.waitForTimeout(5000);
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('button')].some((b) =>
        /^Export (MP4|WebM)$/.test(b.textContent?.trim() ?? ''),
      ),
    null,
    { timeout: 60000 },
  );

  let peakHeap = 0;
  let samples = 0;
  const sampler = setInterval(async () => {
    try {
      const { metrics } = await cdp.send('Performance.getMetrics');
      const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
      peakHeap = Math.max(peakHeap, heap);
      samples += 1;
    } catch {
      // page may be busy; skip this sample
    }
  }, 200);

  const started = Date.now();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 300000 }),
    page.click('button:has-text("Export")'),
  ]);
  const elapsedMs = Date.now() - started;
  clearInterval(sampler);

  const file = await download.path();
  const { statSync } = await import('node:fs');
  const bytes = file ? statSync(file).size : 0;
  // Duration of what was actually written, from the file itself.
  let durationSeconds = null;
  try {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      file,
    ])
      .toString()
      .trim();
    durationSeconds = Number(Number(out).toFixed(2));
  } catch {
    durationSeconds = null;
  }
  const frames = durationSeconds ? Math.round(durationSeconds * 30) : null;

  console.log(
    JSON.stringify(
      {
        surah: Number(surah),
        from: Number(from),
        to: Number(to),
        container: download.suggestedFilename().split('.').pop(),
        bytes,
        elapsedMs,
        clipSeconds: durationSeconds,
        frames,
        fps: frames && elapsedMs ? Number(((frames * 1000) / elapsedMs).toFixed(1)) : null,
        peakHeapBytes: Math.round(peakHeap),
        heapSamples: samples,
        browser: browser.version(),
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
