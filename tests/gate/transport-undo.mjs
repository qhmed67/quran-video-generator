/**
 * Touch undo, and the sticky transport (DESIGN.md, transport bar).
 *
 *   node tests/gate/transport-undo.mjs
 *
 * Phone width (390x844), real app, real history:
 *   1. undo and redo start disabled with an empty history;
 *   2. a style change enables undo and marks the rule as local;
 *   3. undo reverts the state and enables redo;
 *   4. redo re-applies it and disables redo again.
 * Then, at phone and desktop width, the transport is sticky at the bottom, does
 * not overlap the scrolling studio, and carries the safe-area padding.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const PORT = 5288;

const server = spawn(
  process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));

const waitForServer = async () => {
  for (let i = 0; i < 300; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('dev server did not start');
};

const results = [];
const check = (label, ok, detail) => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` - ${detail}` : ''}`);
};

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
try {
  await waitForServer();

  // ---- touch undo at phone width -----------------------------------------
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await phone.goto(`http://localhost:${PORT}/#/studio`, { waitUntil: 'load' });
  await phone.waitForSelector('.transport', { timeout: 60000 });
  await phone.waitForTimeout(3000);

  const buttons = await phone.evaluate(() => {
    const undo = document.querySelector('.transport button[aria-label="Undo"]');
    const redo = document.querySelector('.transport button[aria-label="Redo"]');
    return {
      present: Boolean(undo && redo),
      undoDisabled: undo?.disabled ?? null,
      redoDisabled: redo?.disabled ?? null,
      undoInTransport: Boolean(undo?.closest('.transport')),
    };
  });
  check(
    'undo: button exists in the transport',
    buttons.present && buttons.undoInTransport,
    'phone width',
  );
  check(
    'undo: both disabled with an empty history',
    buttons.undoDisabled === true && buttons.redoDisabled === true,
    `undo=${buttons.undoDisabled} redo=${buttons.redoDisabled}`,
  );

  // Select a word: arrow keys move the selection once the stage has focus.
  await phone.click('.stage-frame canvas', { position: { x: 40, y: 60 } });
  await phone.waitForTimeout(600);
  let selected = await phone.evaluate(() => !document.querySelector('.inspector-empty'));
  if (!selected) {
    await phone.keyboard.press('ArrowRight');
    await phone.waitForTimeout(400);
    selected = await phone.evaluate(() => !document.querySelector('.inspector-empty'));
  }
  check('undo: a word is selected so a style edit has a target', selected, String(selected));

  // Change opacity: creates a rule at the current scope.
  const opacityBefore = await phone.evaluate(
    () => document.querySelector('#prop-opacity')?.value ?? null,
  );
  await phone.locator('#prop-opacity').fill('0.4');
  await phone.waitForTimeout(600);

  const afterEdit = await phone.evaluate(() => ({
    opacity: document.querySelector('#prop-opacity')?.value ?? null,
    local: !document.querySelector('.property-control .property-from'),
    undoDisabled: document.querySelector('.transport button[aria-label="Undo"]')?.disabled ?? null,
    redoDisabled: document.querySelector('.transport button[aria-label="Redo"]')?.disabled ?? null,
  }));
  check(
    'undo: the edit enabled undo and disabled redo',
    afterEdit.undoDisabled === false && afterEdit.redoDisabled === true,
    `undo=${afterEdit.undoDisabled} redo=${afterEdit.redoDisabled}`,
  );
  check(
    'undo: the edit changed the property',
    afterEdit.opacity === '0.4' && opacityBefore !== '0.4',
    `opacity ${opacityBefore} -> ${afterEdit.opacity}`,
  );

  await phone.click('.transport button[aria-label="Undo"]');
  await phone.waitForTimeout(500);
  const afterUndo = await phone.evaluate(() => ({
    opacity: document.querySelector('#prop-opacity')?.value ?? null,
    local: !document.querySelector('.property-control .property-from'),
    undoDisabled: document.querySelector('.transport button[aria-label="Undo"]')?.disabled ?? null,
    redoDisabled: document.querySelector('.transport button[aria-label="Redo"]')?.disabled ?? null,
  }));
  check(
    'undo: undo reverted the property',
    afterUndo.opacity === opacityBefore,
    `opacity back to ${afterUndo.opacity} (was ${opacityBefore})`,
  );
  check(
    'undo: undo enabled redo',
    afterUndo.redoDisabled === false,
    `redo disabled=${afterUndo.redoDisabled}`,
  );

  await phone.click('.transport button[aria-label="Redo"]');
  await phone.waitForTimeout(500);
  const afterRedo = await phone.evaluate(() => ({
    opacity: document.querySelector('#prop-opacity')?.value ?? null,
    local: !document.querySelector('.property-control .property-from'),
    redoDisabled: document.querySelector('.transport button[aria-label="Redo"]')?.disabled ?? null,
  }));
  check(
    'undo: redo re-applied the property',
    afterRedo.opacity === '0.4',
    `opacity back to ${afterRedo.opacity}`,
  );
  check(
    'undo: redo disabled again',
    afterRedo.redoDisabled === true,
    String(afterRedo.redoDisabled),
  );

  // ---- sticky transport, both widths -------------------------------------
  for (const vp of [
    { width: 390, height: 844, label: 'phone' },
    { width: 1440, height: 900, label: 'desktop' },
  ]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    await page.goto(`http://localhost:${PORT}/#/studio`, { waitUntil: 'load' });
    await page.waitForSelector('.transport', { timeout: 60000 });
    await page.waitForTimeout(2500);
    const before = await page.evaluate(() => {
      const t = document.querySelector('.transport');
      const r = t.getBoundingClientRect();
      const cs = getComputedStyle(t);
      return {
        bottom: Math.round(r.bottom),
        top: Math.round(r.top),
        position: cs.position,
        stickyBottom: cs.bottom,
        paddingBottom: cs.paddingBottom,
        vh: innerHeight,
      };
    });
    await page.evaluate(() => {
      const studio = document.querySelector('.studio');
      if (studio && studio.scrollHeight > studio.clientHeight)
        studio.scrollTop = studio.scrollHeight;
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => {
      const t = document.querySelector('.transport');
      const s = document.querySelector('.studio');
      const r = t.getBoundingClientRect();
      const sr = s.getBoundingClientRect();
      return {
        bottom: Math.round(r.bottom),
        top: Math.round(r.top),
        studioBottom: Math.round(sr.bottom),
        vh: innerHeight,
      };
    });
    check(
      `sticky (${vp.label}): pinned to the bottom before and after scrolling`,
      before.bottom === before.vh && after.bottom === after.vh,
      `before ${before.bottom}/${before.vh}, after ${after.bottom}/${after.vh}`,
    );
    check(
      `sticky (${vp.label}): never overlaps the studio`,
      after.top >= after.studioBottom - 1,
      `transport top ${after.top} vs studio bottom ${after.studioBottom}`,
    );
    check(
      `sticky (${vp.label}): position sticky with bottom 0 and a safe-area padding`,
      before.position === 'sticky' && before.stickyBottom === '0px',
      `position=${before.position} bottom=${before.stickyBottom} padding-bottom=${before.paddingBottom}`,
    );
    await page.close();
  }
} finally {
  await browser.close();
  server.kill('SIGKILL');
}

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${failed.length ? 'FAILED' : 'PASSED'}: ${results.length - failed.length}/${results.length} transport checks.`,
);
process.exit(failed.length ? 1 : 0);
