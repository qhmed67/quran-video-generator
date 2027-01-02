/**
 * Computed-style parity gate.
 *
 * Reads every longhand computed property of every element in a fixed fixture
 * (tests/gate/css-parity.html: the real studio and landing DOM captured from
 * the running app, plus the components that only appear after interaction),
 * at 8 viewports x 2 themes, and compares the per-element hashes against
 * tests/gate/css-parity-baseline.json.
 *
 *   node tests/gate/css-parity.mjs              # compare (fails on drift)
 *   node tests/gate/css-parity.mjs --update --update-reason="<why>"
 *
 * The gate exists because a stylesheet refactor has to be provable, not
 * plausible: the golden shots only cover the canvas, so a control that loses a
 * focus ring or a rail that shifts by a pixel would pass them. This covers the
 * chrome. Like the golden baselines, rewriting it needs an explicit flag and a
 * recorded reason.
 *
 * Runs in CI on the Playwright browser the golden job already installs; a local
 * system Chrome can be used via CHROME_PATH.
 *
 * What it cannot see, and so does not protect:
 * - Interactive states: the crop modal actually open, menus, hover,
 *   :focus-visible, :active, disabled. The modal and the inspector tabs have no
 *   pixel comparison anywhere: the golden shots do not render them, and this
 *   fixture covers their CSS but not the DOM the primitives render. Their
 *   behaviour is covered by tests/gate/a11y-keyboard.mjs; their pixels are not.
 * - Custom properties. They are excluded from the hash because they are inputs,
 *   not painted values, so a token VALUE change whose only consumer is a
 *   pseudo-element or an element outside the 444 is invisible here, where the
 *   token string itself used to be hashed. The ::before/::after styles of
 *   elements that have content are hashed (motif rosettes, rules, section
 *   headings), which closes most of that gap but not all of it.
 * - Print styles.
 * - Media queries outside the eight sampled viewports.
 * - Anything the app builds at runtime beyond this fixture, including the canvas.
 */
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const baselinePath = path.join(here, 'css-parity-baseline.json');
const fixture = '/tests/gate/css-parity.html';
const PORT = 5282;

const update = process.argv.includes('--update');
const updateReason = process.argv
  .find((a) => a.startsWith('--update-reason='))
  ?.slice('--update-reason='.length);
if (update && !updateReason) {
  console.error(
    'Refusing to update the computed-style baseline without --update-reason="<why the new styles are correct>".',
  );
  console.error('Run: node tests/gate/css-parity.mjs --update --update-reason="..."');
  process.exit(2);
}

const COMBOS = [
  { width: 1440, height: 900 },
  { width: 1180, height: 800 },
  { width: 1000, height: 800 },
  { width: 900, height: 800 },
  { width: 720, height: 800 },
  { width: 390, height: 844 },
  { width: 320, height: 700 },
  { width: 900, height: 480 },
];
const THEMES = ['light', 'dark'];
const HASH_CHARS = 12;

const server = spawn(
  process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
);
server.stdout.on('data', (d) => process.stdout.write(`[vite] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[vite] ${d}`));

function stopServer() {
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

async function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`http://localhost:${PORT}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error('dev server did not start');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const measured = [];
try {
  await waitForServer(30000);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`http://localhost:${PORT}${fixture}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  // Animations and transitions would make the readout time-dependent.
  await page.addStyleTag({
    content: '*,*::before,*::after{animation:none!important;transition:none!important}',
  });
  await page.waitForTimeout(500);
  for (const theme of THEMES) {
    for (const combo of COMBOS) {
      await page.setViewportSize({ width: combo.width, height: combo.height });
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(120);
      const rows = await page.evaluate(() => {
        const rootEl = document.getElementById('root');
        const els = [
          document.documentElement,
          document.body,
          rootEl,
          ...rootEl.querySelectorAll('*'),
        ];
        return els.map((el) => {
          const styleOf = (cs) => {
            const props = [];
            // Custom properties are inputs, not painted values: they are hashed
            // out so that adding a token alias does not read as a style change.
            // Anything a custom property actually paints shows up in the longhand
            // that uses it. See "What it cannot see" in the header.
            for (let i = 0; i < cs.length; i++) if (!cs[i].startsWith('--')) props.push(cs[i]);
            props.sort();
            return props.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
          };
          const cs = getComputedStyle(el);
          // Motifs and rules are painted by ::before/::after, so hash those too
          // when the pseudo-element actually has content.
          const pseudo = ['::before', '::after']
            .map((which) => {
              const ps = getComputedStyle(el, which);
              const content = ps.getPropertyValue('content');
              if (!content || content === 'none' || content === 'normal') return '';
              return styleOf(ps);
            })
            .join('|');
          return {
            tag: el.tagName.toLowerCase(),
            cls: el.getAttribute('class') || '',
            style: styleOf(cs) + '||' + pseudo,
          };
        });
      });
      measured.push({
        theme,
        width: combo.width,
        height: combo.height,
        elements: rows.map((r) => ({
          tag: r.tag,
          cls: r.cls,
          hash: createHash('sha256').update(r.style).digest('hex').slice(0, HASH_CHARS),
        })),
      });
    }
  }
} finally {
  await browser.close();
  await stopServer();
}

const digestOf = (combos) =>
  createHash('sha256')
    .update(combos.map((c) => c.elements.map((e) => e.hash).join(',')).join('|'))
    .digest('hex')
    .slice(0, 16);

const measuredDigest = digestOf(measured);

if (update) {
  const payload = {
    reason: updateReason,
    updatedAt: new Date().toISOString().slice(0, 10),
    note: 'Per-element hashes of every computed longhand property. Generated by tests/gate/css-parity.mjs.',
    digest: measuredDigest,
    combos: measured.map((c) => ({
      theme: c.theme,
      width: c.width,
      height: c.height,
      count: c.elements.length,
      hashes: c.elements.map((e) => e.hash).join(','),
    })),
  };
  await writeFile(baselinePath, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(
    `Wrote ${path.relative(root, baselinePath)}: ${measured.length} renders, ${measured[0].elements.length} elements, digest ${measuredDigest}.`,
  );
  console.log(`Reason recorded: ${updateReason}`);
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
} catch {
  console.error(`Missing baseline at ${path.relative(root, baselinePath)}.`);
  console.error('Generate it on the reference commit with --update --update-reason="...".');
  process.exit(2);
}

const failures = [];
const passes = [];
for (let i = 0; i < Math.max(baseline.combos.length, measured.length); i++) {
  const want = baseline.combos[i];
  const got = measured[i];
  if (!want || !got) {
    failures.push(`render ${i}: ${want ? 'missing from this run' : 'not in the baseline'}`);
    continue;
  }
  const where = `${got.theme} ${got.width}x${got.height}`;
  const wantHashes = want.hashes.split(',');
  const gotHashes = got.elements.map((e) => e.hash);
  if (wantHashes.length !== gotHashes.length) {
    failures.push(
      `${where}: ${gotHashes.length} elements, baseline has ${wantHashes.length} (fixture changed?)`,
    );
    continue;
  }
  const diff = [];
  for (let k = 0; k < gotHashes.length; k++) {
    if (gotHashes[k] !== wantHashes[k]) diff.push(k);
  }
  if (diff.length) {
    const sample = diff
      .slice(0, 5)
      .map((k) => `#${k} <${got.elements[k].tag} class="${got.elements[k].cls}">`)
      .join(', ');
    failures.push(`${where}: ${diff.length} element(s) differ - ${sample}`);
  } else {
    passes.push(`${where}: ${gotHashes.length} elements unchanged`);
  }
}

if (failures.length) {
  console.error('Computed-style parity FAILED:');
  for (const f of failures) console.error(`  FAIL ${f}`);
  console.error(
    `Baseline digest ${baseline.digest}, measured ${measuredDigest}. If the change is intended, re-run with --update --update-reason="<why>".`,
  );
  process.exit(1);
}

for (const line of passes) console.log(`PASS ${line}`);
console.log(
  `Computed-style parity passed: ${measured.length} renders, ${measured[0].elements.length} elements each, ${measured.length * measured[0].elements.length} element-style comparisons, 0 differing. Digest ${measuredDigest}.`,
);
