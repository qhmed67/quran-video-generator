/**
 * Live catalog check (P0.1 evidence): fresh dev server, no .env, no cache —
 * the studio reciter dropdown must list at least two reciters (bundled +
 * live QF) and must not hide a catalog failure behind a one-item list.
 * Usage: npm run test:catalog-live
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 5296;
const baseUrl = `http://localhost:${PORT}`;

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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE-ERROR', m.text().slice(0, 250));
  });
  await page.goto(`${baseUrl}/#/studio`, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForFunction(
    () => document.querySelector('select.select')?.options.length >= 2,
    null,
    { timeout: 60000 },
  );
  const result = await page.evaluate(() => ({
    count: document.querySelector('select.select')?.options.length ?? 0,
    firstIds: [...document.querySelector('select.select').options].slice(0, 3).map((o) => o.value),
    catalogAlert: document.body.innerText.includes('Live reciter list unavailable'),
  }));
  console.log('CATALOG-LIVE', JSON.stringify(result));
  if (result.count < 2) {
    console.error(`FAIL: expected >=2 reciters, got ${result.count}`);
    process.exit(1);
  }
  // Selectable: choosing a live QF reciter must load a timeline (any badge,
  // incl. Estimated, proves resolution ran against live chapter data).
  const qfValue = await page.evaluate(
    () => document.querySelector('select.select').options[1].value,
  );
  await page.selectOption('select.select', qfValue);
  await page.waitForTimeout(8000);
  const selected = await page.evaluate(() => ({
    value: document.querySelector('select.select').value,
    badges: [...document.querySelectorAll('.badge')].map((b) => b.textContent.trim()),
  }));
  console.log('QF-SELECTED', JSON.stringify(selected));
  if (selected.value !== qfValue || !selected.badges.some((b) => /^\d\d:\d\d/.test(b))) {
    console.error('FAIL: QF reciter selection did not load a timeline');
    process.exit(1);
  }
  console.log(`PASS: ${result.count} reciters listed and selectable`);
  await browser.close();
} finally {
  server.kill('SIGKILL');
}
