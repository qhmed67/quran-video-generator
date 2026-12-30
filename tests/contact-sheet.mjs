/**
 * Contact-sheet runner: starts Vite, renders every surah's first ayah
 * (9:16 + 1:1) and the 10 longest verses in headless Chromium, and writes
 * docs/layout-contact-sheet.png. Usage: npm run layout:contact-sheet
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 5281;
const baseUrl = `http://localhost:${PORT}`;

const server = spawn(
  process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));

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
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  );
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on('pageerror', (e) => console.log(`PAGEERROR: ${e.message}`));
  await page.goto(`${baseUrl}/tests/contact-sheet.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__sheet), null, { timeout: 900000 });
  const dataUrl = await page.evaluate(() => window.__sheet);
  const out = path.join(root, 'docs/layout-contact-sheet.png');
  writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log(`WROTE ${out}`);
  await browser.close();
} finally {
  server.kill('SIGKILL');
}
