/**
 * Export container check (P0.2 evidence): exports a short Luhaidan clip
 * through the real UI, ffprobes the result, and fails unless the
 * codec/container pair is valid (AAC-in-MP4 or Opus-in-WebM — never
 * Opus-in-MP4). Usage: npm run test:export-container
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 5297;
const baseUrl = `http://localhost:${PORT}`;
const outFile = path.join(tmpdir(), 'qvg-container-check.out');

const server = spawn(
  process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);

async function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('dev server did not start');
}

try {
  await waitForServer(30000);
  const browser = await chromium.launch(
    process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
      : { args: ['--no-sandbox'] },
  );
  console.log('BROWSER_VERSION', browser.version());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForFunction(
    () => document.querySelector('select.select')?.options.length >= 2,
    null,
    { timeout: 60000 },
  );
  const inputs = page.locator('input[type="number"]');
  await inputs.nth(0).fill('112');
  await inputs.nth(1).fill('1');
  await inputs.nth(2).fill('4');
  await page.waitForTimeout(5000);
  // The button must name the container the export will actually write
  // (probed once on mount). Wait for the probed label, then click it.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('button')].some((b) =>
        /^Export (MP4|WebM)$/.test(b.textContent?.trim() ?? ''),
      ),
    null,
    { timeout: 30000 },
  );
  const buttonLabel = await page.evaluate(() =>
    [...document.querySelectorAll('button')]
      .find((b) => /^Export (MP4|WebM)$/.test(b.textContent?.trim() ?? ''))
      ?.textContent?.trim(),
  );
  console.log('BUTTON', buttonLabel);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 300000 }),
    page.click('button:has-text("Export")'),
  ]);
  copyFileSync(await download.path(), outFile);
  console.log('EXPORT suggested=', download.suggestedFilename(), 'saved=', outFile);

  // Play it back in the same browser (served by Vite from public/).
  const playCopy = path.join(root, 'public/qvg-playcheck.webm');
  copyFileSync(outFile, playCopy);
  try {
    const playback = await page.evaluate(async () => {
      const v = document.createElement('video');
      v.muted = true;
      v.src = '/qvg-playcheck.webm';
      document.body.appendChild(v);
      await new Promise((res, rej) => {
        v.addEventListener('loadedmetadata', res, { once: true });
        v.addEventListener('error', () => rej(new Error('media error')), { once: true });
        setTimeout(() => rej(new Error('metadata timeout')), 20000);
      });
      await v.play();
      await new Promise((r) => setTimeout(r, 1200));
      return { duration: v.duration, currentTime: v.currentTime, paused: v.paused };
    });
    console.log('PLAYBACK', JSON.stringify(playback));
    if (!(playback.duration > 0) || playback.paused) {
      console.error('FAIL: export did not play in Chromium');
      process.exit(1);
    }
  } finally {
    unlinkSync(playCopy);
  }
  await browser.close();

  const probe = JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', outFile],
      {
        encoding: 'utf8',
      },
    ),
  );
  const codecs = probe.streams.map((s) => `${s.codec_type}:${s.codec_name}`);
  const format = probe.format?.format_name ?? '';
  console.log('FFPROBE format=', format, 'codecs=', codecs.join(','));
  const hasOpus = codecs.includes('audio:opus');
  const isMp4 = format.includes('mp4');
  const isWebm = format.includes('webm');
  if (hasOpus && isMp4) {
    console.error('FAIL: Opus audio muxed into MP4 container');
    process.exit(1);
  }
  if (hasOpus && !isWebm) {
    console.error('FAIL: Opus audio not in WebM container');
    process.exit(1);
  }
  if (!codecs.some((c) => c.startsWith('video:'))) {
    console.error('FAIL: no video stream');
    process.exit(1);
  }
  // Button text and ffprobe must agree on the same run.
  const buttonWantsMp4 = buttonLabel === 'Export MP4';
  if (buttonWantsMp4 !== isMp4) {
    console.error(`FAIL: button said "${buttonLabel}" but ffprobe found ${format}`);
    process.exit(1);
  }
  const suggested = download.suggestedFilename();
  if (suggested.endsWith('.mp4') !== isMp4 || suggested.endsWith('.webm') !== isWebm) {
    console.error(`FAIL: suggested filename "${suggested}" does not match ${format}`);
    process.exit(1);
  }
  console.log(`PASS: button, filename and ffprobe agree (${format})`);
} finally {
  server.kill('SIGKILL');
}
