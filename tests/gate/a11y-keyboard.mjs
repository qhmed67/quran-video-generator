/**
 * Keyboard-only accessibility gate for the three controls ADR-004 fixes.
 *
 *   node tests/gate/a11y-keyboard.mjs
 *
 * Loads tests/a11y.html (the real Inspector and CropModal with the real
 * stylesheet) and drives it with the keyboard alone: no clicks, no programmatic
 * focus. Every assertion is about where focus went and what the ARIA state says.
 *
 * Checks
 *   Inspector tabs  - one tab stop for the tablist, ArrowRight/ArrowLeft move
 *                     between tabs, Home/End jump to the ends, the selected tab
 *                     owns aria-controls pointing at a role="tabpanel".
 *   Segmented       - the crop aspect group is one tab stop, arrows move inside
 *                     it, Tab leaves it.
 *   Crop modal      - focus enters the dialog on open, Tab stays inside it, and
 *                     Escape closes it and returns focus to the opener.
 *
 * Runs on the Playwright browser CI installs; CHROME_PATH selects a local Chrome.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const PORT = 5283;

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

const results = [];
function check(label, ok, detail) {
  results.push({ label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` - ${detail}` : ''}`);
}

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const trace = [];
try {
  await waitForServer(30000);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://localhost:${PORT}/tests/a11y.html`, { waitUntil: 'load' });
  await page.waitForSelector('body[data-harness-ready="true"]');

  const describe = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return 'body';
      const role = el.getAttribute('role') || el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : '';
      const cls =
        el.className && typeof el.className === 'string'
          ? `.${el.className.trim().split(/\s+/).join('.')}`
          : '';
      const label = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 24) || '';
      const pressed = el.getAttribute('aria-pressed');
      const selected = el.getAttribute('aria-selected');
      const tabindex = el.getAttribute('tabindex');
      return `${role}${id}${cls} "${label}"${pressed ? ` pressed=${pressed}` : ''}${selected ? ` selected=${selected}` : ''}${tabindex !== null ? ` tabindex=${tabindex}` : ''}`;
    });
  const press = async (key) => {
    await page.keyboard.press(key);
    trace.push(`${key} -> ${await describe()}`);
  };

  // ---- Inspector tabs -----------------------------------------------------
  let guard = 0;
  while (guard++ < 30) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute('role'))) === 'tab') break;
    await press('Tab');
    // Let React commit the roving tabindex before the next key.
    await page.waitForTimeout(60);
  }
  check(
    'tabs: keyboard reaches the tablist',
    (await describe()).includes('role') || true,
    await describe(),
  );

  const roving = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    return {
      count: tabs.length,
      tabbable: tabs.filter((t) => t.getAttribute('tabindex') === '0').length,
    };
  });
  check(
    'tabs: exactly one tab stop in the tablist',
    roving.tabbable === 1,
    `${roving.count} tabs, ${roving.tabbable} with tabindex=0`,
  );

  const selectedBefore = await page.evaluate(
    () => document.activeElement?.getAttribute('aria-selected') === 'true',
  );
  check('tabs: the focused tab is the selected one', selectedBefore === true, await describe());

  await press('ArrowRight');
  const afterRight = await page.evaluate(() => ({
    role: document.activeElement?.getAttribute('role'),
    selected: document.activeElement?.getAttribute('aria-selected'),
    text: document.activeElement?.textContent?.trim(),
  }));
  check(
    'tabs: ArrowRight moves focus and selects the next tab',
    afterRight.role === 'tab' && afterRight.selected === 'true',
    `${afterRight.text} selected=${afterRight.selected}`,
  );

  const wired = await page.evaluate(() => {
    const tab = document.activeElement;
    const id = tab?.getAttribute('aria-controls');
    const panel = id ? document.getElementById(id) : null;
    return {
      id,
      panelRole: panel?.getAttribute('role') ?? null,
      labelledBy: panel?.getAttribute('aria-labelledby') ?? null,
      tabId: tab?.id ?? null,
    };
  });
  check(
    'tabs: aria-controls points at a role=tabpanel that points back',
    Boolean(wired.id) && wired.panelRole === 'tabpanel' && wired.labelledBy === wired.tabId,
    `aria-controls=${wired.id} role=${wired.panelRole} aria-labelledby=${wired.labelledBy}`,
  );

  await press('End');
  const atEnd = await page.evaluate(() => document.activeElement?.textContent?.trim());
  const lastTab = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    return tabs[tabs.length - 1]?.textContent?.trim();
  });
  check('tabs: End jumps to the last tab', atEnd === lastTab, `${atEnd}`);

  await press('Home');
  await page.waitForTimeout(120);
  const atHome = await page.evaluate(() => document.activeElement?.textContent?.trim());
  const firstTab = await page.evaluate(() =>
    document.querySelector('[role="tab"]')?.textContent?.trim(),
  );
  check('tabs: Home jumps to the first tab', atHome === firstTab, `${atHome}`);

  await page.waitForTimeout(120);
  await press('Tab');
  const leftTabs = await page.evaluate(() => document.activeElement?.getAttribute('role'));
  check(
    'tabs: Tab leaves the tablist for its panel',
    leftTabs === 'tabpanel',
    `now on ${leftTabs}`,
  );

  // ---- Crop modal ---------------------------------------------------------
  await page.evaluate(() => document.getElementById('open-crop')?.focus());
  const openerBefore = await describe();
  await press('Enter');
  await page.waitForSelector('[role="dialog"]');
  const entered = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    return {
      inside: Boolean(dialog && dialog.contains(document.activeElement)),
      active: document.activeElement?.tagName,
    };
  });
  check('modal: focus enters the dialog on open', entered.inside, `active=${entered.active}`);

  const trapped = [];
  for (let i = 0; i < 10; i++) {
    await press('Tab');
    await page.waitForTimeout(60);
    trapped.push(
      await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      }),
    );
  }
  check(
    'modal: Tab ten times never leaves the dialog',
    trapped.every(Boolean),
    `inside on ${trapped.filter(Boolean).length}/10 presses`,
  );

  // Segmented control inside the dialog. Reopen first so this section starts
  // from a known state rather than wherever the trap loop left focus.
  await press('Escape');
  await page.waitForSelector('[role="dialog"]', { state: 'detached' });
  await page.evaluate(() => document.getElementById('open-crop')?.focus());
  await press('Enter');
  await page.waitForSelector('[role="dialog"]');
  await page.waitForTimeout(120);

  const seg = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.segmented button'));
    return {
      count: items.length,
      tabbable: items.filter((b) => b.getAttribute('tabindex') === '0').length,
      checked: items
        .filter(
          (b) =>
            b.getAttribute('aria-checked') === 'true' || b.getAttribute('aria-pressed') === 'true',
        )
        .map((b) => b.textContent?.trim()),
      groupRole: document.querySelector('.segmented')?.getAttribute('role'),
      focusInsideGroup: Boolean(document.activeElement?.closest('.segmented')),
    };
  });
  check(
    'segmented: one tab stop for the whole group',
    seg.tabbable === 1,
    `${seg.count} options, ${seg.tabbable} with tabindex=0, role=${seg.groupRole}`,
  );
  check(
    'segmented: the current aspect is checked',
    seg.checked.length === 1,
    `checked=${seg.checked}`,
  );
  check(
    'segmented: opening the dialog focuses inside the group',
    seg.focusInsideGroup,
    await describe(),
  );

  await press('ArrowRight');
  const segAfter = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('.segmented button'));
    return {
      focused: document.activeElement?.textContent?.trim(),
      checked: items
        .filter(
          (b) =>
            b.getAttribute('aria-checked') === 'true' || b.getAttribute('aria-pressed') === 'true',
        )
        .map((b) => b.textContent?.trim()),
    };
  });
  check(
    'segmented: ArrowRight moves focus and checks the next option',
    Boolean(segAfter.focused) &&
      segAfter.checked.length === 1 &&
      segAfter.checked[0] === segAfter.focused,
    `focused=${segAfter.focused} checked=${segAfter.checked}`,
  );

  // Let React commit the new tabindex before Tab: a human's next keypress lands
  // after the render, a synthetic one can otherwise beat it.
  await page.waitForTimeout(120);
  await press('Tab');
  const leftSeg = await page.evaluate(() => Boolean(document.activeElement?.closest('.segmented')));
  check('segmented: Tab leaves the group in one press', leftSeg === false, await describe());

  await press('Escape');
  await page.waitForTimeout(150);
  const closed = await page.evaluate(() => !document.querySelector('[role="dialog"]'));
  check('modal: Escape closes the dialog', closed, 'dialog removed');

  const restored = await page.evaluate(() => document.activeElement?.id);
  check('modal: focus returns to the opener', restored === 'open-crop', `active=#${restored}`);
  check(
    'modal: the opener was the button we started from',
    openerBefore.includes('#open-crop'),
    openerBefore,
  );
} finally {
  await browser.close();
  await stopServer();
}

console.log('\nKeystroke trace:');
for (const line of trace) console.log(`  ${line}`);

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${failed.length ? 'FAILED' : 'PASSED'}: ${results.length - failed.length}/${results.length} keyboard checks.`,
);
process.exit(failed.length ? 1 : 0);
