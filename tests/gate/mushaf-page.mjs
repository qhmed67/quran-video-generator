/**
 * The Mushaf page: the surah as the range input.
 *
 *   node tests/gate/mushaf-page.mjs
 *
 * Boots the real studio, serves the recorded surah 36 payload in place of the
 * network, and drives the page the way a person would:
 *   - every ayah of the chapter renders, byte for byte, with no U+06DD;
 *   - the range is selected by verse index: drag, click, shift-click, keyboard;
 *   - a drag past either end clamps, a single ayah is a legal range;
 *   - out-of-range text keeps AA contrast, the band survives line breaks;
 *   - a failed chapter offers Retry and keeps working.
 * Screenshots at 1440x900 and 390x844 go to GATE_SHOT_DIR (default /tmp) for the
 * visual record; they are not a gate input, so a machine without /downloads
 * still runs the same checks.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { withGate, root } from './lib/harness.mjs';

const fixture = JSON.parse(
  readFileSync(path.join(root, 'tests/fixtures/qf/uthmani-36.json'), 'utf8'),
);
// Screenshots are a visual record for a reviewer, not a gate input: write them
// where the machine can, so CI (no /downloads) runs the same gate.
const SHOTS = process.env.GATE_SHOT_DIR ?? '/tmp';
mkdirSync(SHOTS, { recursive: true });

const CHAPTERS = { 36: fixture };

const json = (body) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

await withGate(
  {
    port: 5289,
    name: 'mushaf page',
    routes: async (page) => {
      let failNext = false;
      await page.exposeFunction('__gateFailNext', () => {
        failNext = true;
      });
      await page.route('**/api/proxy**', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        const isUthmani = target.includes('/quran/verses/uthmani');
        if (isUthmani) {
          const chapter = Number(new URL(target).searchParams.get('chapter_number'));
          const payload = CHAPTERS[chapter];
          if (failNext || !payload) {
            failNext = false;
            return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
          }
          return route.fulfill(json(payload));
        }
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      });
    },
  },
  async ({ page, check }) => {
    const ayah = (n) => page.locator(`[data-ayah="${n}"]`);
    const fromTo = async () => {
      const values = await page
        .locator('.rail--source input[type="number"]')
        .evaluateAll((els) => els.map((el) => Number(el.value)));
      return { surah: values[0], from: values[1], to: values[2] };
    };
    const selected = () =>
      page
        .locator('[data-ayah][aria-selected="true"]')
        .evaluateAll((els) => els.map((el) => Number(el.dataset.ayah)));
    /**
     * A point on the ayah's own first line box. The bounding box of a justified
     * inline verse spans the leading between its lines, where the verse is not
     * actually there, so a press at the box centre can land in the gap.
     */
    const centre = async (n) =>
      page.evaluate((ayahNumber) => {
        const el = document.querySelector(`[data-ayah="${ayahNumber}"]`);
        // The widest line fragment: unambiguously inside this ayah, away from
        // the ends where two verses share a line.
        const rect = [...el.getClientRects()].sort(
          (a, b) => b.width * b.height - a.width * a.height,
        )[0];
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }, n);
    /** Every line fragment of an ayah, clipped to the page box, as a point. */
    const fragments = async (n) =>
      page.evaluate((ayahNumber) => {
        const el = document.querySelector(`[data-ayah="${ayahNumber}"]`);
        const view = document.querySelector('.mushaf__body').getBoundingClientRect();
        return [...el.getClientRects()]
          .map((r) => ({
            top: Math.max(r.top, view.top),
            bottom: Math.min(r.bottom, view.bottom),
            left: Math.max(r.left, view.left),
            right: Math.min(r.right, view.right),
          }))
          .filter((r) => r.bottom - r.top > 6 && r.right - r.left > 6)
          .map((r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }));
      }, n);

    /**
     * Drag from `fromAyah` towards `toAyah` the way a person would, and report
     * whether the live label showed the range the pointer was over. The drag
     * ends on a line fragment the page actually resolves to `toAyah`, so the
     * check is about the page following the pointer, not about pixel maths.
     */
    const dragRange = async (fromAyah, toAyah) => {
      const expected = `36:${Math.min(fromAyah, toAyah)}–${Math.max(fromAyah, toAyah)}`;
      const start = await centre(fromAyah);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.waitForTimeout(60);
      const pressLabel = await page.locator('.mushaf__live').textContent();
      let followed = false;
      for (const point of await fragments(toAyah)) {
        await page.mouse.move(point.x, point.y, { steps: 4 });
        await page.waitForTimeout(60);
        const live = await page.locator('.mushaf__live').textContent();
        if (live === expected) {
          followed = true;
          break;
        }
      }
      const liveAtRelease = await page.locator('.mushaf__live').textContent();
      await page.mouse.up();
      await page.waitForTimeout(150);
      return { followed, liveAtRelease, expected, pressLabel };
    };

    await page.waitForSelector('.mushaf__ayah', { timeout: 60000 });

    // ---- the page is the whole chapter, unchanged --------------------------
    const rendered = await page.locator('.mushaf__ayah').count();
    check(
      'the page renders every ayah of the chapter',
      rendered === fixture.verses.length,
      `${rendered} of ${fixture.verses.length}`,
    );

    const integrity = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('.mushaf__ayah')) {
        const clone = el.cloneNode(true);
        clone.querySelector('.mushaf__mark')?.remove();
        out.push({
          ayah: Number(el.dataset.ayah),
          text: clone.textContent ?? '',
          raw: el.textContent ?? '',
        });
      }
      return out;
    });
    const expected = fixture.verses.map((v) => v.text_uthmani);
    const byteMismatch = integrity.filter((row) => row.text !== expected[row.ayah - 1]);
    check(
      'every verse is byte-for-byte what the API sent',
      byteMismatch.length === 0,
      byteMismatch.length
        ? `ayah ${byteMismatch[0].ayah}: ${JSON.stringify(byteMismatch[0].text)}`
        : '',
    );
    check(
      'no U+06DD and no digits added to the verse text',
      integrity.every((row) => !row.text.includes('\u06DD') && !/\d/.test(row.text)),
    );
    check(
      'the marker is a separate aria-hidden span with the Arabic-Indic number',
      await page.evaluate(() => {
        const marks = [...document.querySelectorAll('.mushaf__mark')];
        return (
          marks.length === 83 &&
          marks.every((m) => m.getAttribute('aria-hidden') === 'true' && m.querySelector('svg')) &&
          marks[0].textContent.trim() === '١' &&
          marks[82].textContent.trim() === '٨٣'
        );
      }),
    );
    check(
      'one text node per ayah, no per-word spans',
      await page.evaluate(() =>
        [...document.querySelectorAll('.mushaf__ayah')].every(
          (el) => el.querySelectorAll(':scope > span').length === 1,
        ),
      ),
    );

    // ---- the range is the selection ---------------------------------------
    check(
      'the initial range is selected',
      JSON.stringify(await selected()) === JSON.stringify([1, 2, 3, 4, 5]),
    );

    // A drag down from ayah 3: the range grows from the press and the release
    // commits exactly the range the label showed while dragging.
    const start3 = await centre(3);
    await page.mouse.move(start3.x, start3.y);
    await page.mouse.down();
    await page.waitForTimeout(60);
    const labelAtPress = await page.locator('.mushaf__live').textContent();
    await page.mouse.move(start3.x, start3.y + 60, { steps: 4 });
    await page.waitForTimeout(60);
    await page.mouse.move(start3.x, start3.y + 140, { steps: 6 });
    await page.waitForTimeout(80);
    const labelAtMove = await page.locator('.mushaf__live').textContent();
    await page.mouse.up();
    await page.waitForTimeout(150);
    const dragEnd = labelAtMove?.match(/^36:3–(\d+)$/);
    const dragRangeNow = await fromTo();
    const dragSelected = await selected();
    check(
      'a drag selects the ayat it crossed',
      labelAtPress === '36:3–3' &&
        Boolean(dragEnd) &&
        Number(dragEnd[1]) > 3 &&
        dragRangeNow.from === 3 &&
        dragRangeNow.to === Number(dragEnd[1]) &&
        dragSelected.length === Number(dragEnd[1]) - 2 &&
        dragSelected[0] === 3,
      `${labelAtPress} -> ${labelAtMove} -> ${JSON.stringify(dragRangeNow)}`,
    );

    await ayah(4).click();
    await page.waitForTimeout(150);
    const single = await fromTo();
    check(
      'a click with no travel is a single-ayah range and still renders',
      single.from === 4 && single.to === 4 && (await selected()).join() === '4',
      JSON.stringify(single),
    );

    await page.keyboard.down('Shift');
    await ayah(9).click();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(150);
    const shifted = await fromTo();
    check(
      'shift+click extends from the anchor',
      shifted.from === 4 && shifted.to === 9,
      JSON.stringify(shifted),
    );

    // drag upwards: the range normalises, it does not invert
    await ayah(14).scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const visible = await page.evaluate(() => {
      const body = document.querySelector('.mushaf__body').getBoundingClientRect();
      return [...document.querySelectorAll('[data-ayah]')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > body.top + 8 && r.top < body.bottom - 8;
        })
        .map((el) => Number(el.dataset.ayah));
    });
    const upTo = visible[1];
    const upFrom = visible[3];
    const upwardDrag = await dragRange(upFrom, upTo);
    const upwards = await fromTo();
    const press = upwardDrag.pressLabel?.match(/^36:(\d+)–\1$/);
    const released = upwardDrag.liveAtRelease?.match(/^36:(\d+)–(\d+)$/);
    check(
      'an upward drag still gives from <= to',
      Boolean(press) &&
        Boolean(released) &&
        Number(released[1]) < Number(released[2]) &&
        Number(released[1]) === Math.min(Number(press[1]), Number(upTo)) &&
        Number(released[2]) === Math.max(Number(press[1]), Number(upTo)) &&
        upwards.from === Number(released[1]) &&
        upwards.to === Number(released[2]),
      `press=${upwardDrag.pressLabel} release=${upwardDrag.liveAtRelease} final=${JSON.stringify(upwards)}`,
    );

    // drag past the end: clamps, never wraps. Scroll to the end of the chapter
    // first, and start on the last ayah with real height on screen.
    await page.locator('.mushaf__body').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(250);
    const anchorPoint = await page.evaluate(() => {
      const body = document.querySelector('.mushaf__body').getBoundingClientRect();
      const rows = [...document.querySelectorAll('[data-ayah]')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            ayah: Number(el.dataset.ayah),
            top: Math.max(r.top, body.top),
            bottom: Math.min(r.bottom, body.bottom),
          };
        })
        .filter((r) => r.bottom - r.top >= 20);
      const last = rows[rows.length - 1];
      const rect = [...document.querySelector(`[data-ayah="${last.ayah}"]`).getClientRects()]
        .filter((r) => r.bottom > body.top && r.top < body.bottom)
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return {
        ayah: last.ayah,
        x: rect.left + rect.width / 2,
        y: Math.max(rect.top, body.top) + Math.min(12, rect.height / 2),
      };
    });
    const bodyBox = await page.locator('.mushaf__body').boundingBox();
    await page.mouse.move(anchorPoint.x, anchorPoint.y);
    await page.mouse.down();
    await page.waitForTimeout(60);
    const pressLabel = await page.locator('.mushaf__live').textContent();
    await page.mouse.move(anchorPoint.x, bodyBox.y + bodyBox.height + 60, { steps: 6 });
    await page.waitForTimeout(150);
    const clampLabel = await page.locator('.mushaf__live').textContent();
    await page.mouse.up();
    await page.waitForTimeout(150);
    const clamped = await fromTo();
    const pressed = pressLabel?.match(/^36:(\d+)–\1$/);
    check(
      'dragging past the last ayah clamps to it and stops',
      Boolean(pressed) &&
        (clampLabel ?? '').endsWith('–83') &&
        clamped.to === 83 &&
        clamped.from === Number(pressed[1]),
      `${JSON.stringify(clamped)} press=${pressLabel} live=${clampLabel} anchor=${anchorPoint.ayah}`,
    );

    // ---- keyboard ---------------------------------------------------------
    await page.locator('[data-ayah][tabindex="0"]').focus();
    const roving = await page.locator('[data-ayah][tabindex="0"]').count();
    check('exactly one verse is a tab stop', roving === 1, `${roving} with tabindex=0`);
    const before = await fromTo();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    const afterArrow = await fromTo();
    check(
      'ArrowDown moves the anchor without committing',
      afterArrow.from === before.from && afterArrow.to === before.to,
    );
    const liveDuring = await page.locator('.mushaf__live').textContent();
    check(
      'the live label follows the anchor',
      /36:\d+–\d+/.test(liveDuring ?? ''),
      liveDuring ?? '',
    );
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    const committed = await fromTo();
    check(
      'Enter commits the keyboard range',
      committed.to === committed.from,
      JSON.stringify(committed),
    );

    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    const home = await fromTo();
    check('Home jumps to the first ayah', home.from === 1, JSON.stringify(home));

    await page.keyboard.press('End');
    await page.waitForTimeout(80);
    await page.keyboard.down('Shift');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    const endShift = await fromTo();
    check(
      'End plus shift+arrow extends and commits a two-ayah range',
      endShift.to === 83 && endShift.from === 82,
      JSON.stringify(endShift),
    );

    // ---- contrast, band, scroll ------------------------------------------
    const contrast = await page.evaluate(() => {
      const parse = (value) => value.match(/[\d.]+/g).map(Number);
      const lum = ([r, g, b]) => {
        const f = (c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const out = document.querySelector('.mushaf__ayah.is-out');
      const sheet = document.querySelector('.mushaf__sheet');
      const fg = lum(parse(getComputedStyle(out).color));
      const bg = lum(parse(getComputedStyle(sheet).backgroundColor));
      const [hi, lo] = fg > bg ? [fg, bg] : [bg, fg];
      return (hi + 0.05) / (lo + 0.05);
    });
    check('out-of-range text stays at AA contrast', contrast >= 4.5, `${contrast.toFixed(2)}:1`);

    const band = await page.evaluate(() => {
      const el = document.querySelector('.mushaf__ayah.is-in');
      const style = getComputedStyle(el);
      return {
        decoration: style.boxDecorationBreak || style.webkitBoxDecorationBreak,
        background: style.backgroundColor,
        radius: style.borderRadius,
        padding: `${style.paddingTop} ${style.paddingRight}`,
      };
    });
    check(
      'the selection band clones across line breaks and is not transparent',
      band.decoration === 'clone' && band.background !== 'rgba(0, 0, 0, 0)',
      JSON.stringify(band),
    );

    const scrollTop = await page.locator('.mushaf__body').evaluate((el) => el.scrollTop);
    check('the selected range is scrolled into view', scrollTop > 0, `scrollTop=${scrollTop}`);

    // ---- states -----------------------------------------------------------
    await page.evaluate(() => globalThis.__gateFailNext());
    await page.locator('.rail--source input[type="number"]').first().fill('112');
    await page.waitForTimeout(600);
    const errorNote = await page.locator('.mushaf__note[role="alert"]').first().textContent();
    const retry = page.locator('.mushaf__retry').first();
    const errorDetail = await page.evaluate(() => {
      const note = document.querySelector('.mushaf__note[role="alert"]');
      const details = note?.querySelector('details');
      return {
        visible: note?.textContent ?? '',
        hasDetails: Boolean(details),
        detailOpen: details?.open ?? false,
        surface: (note?.textContent ?? '').replace(details?.textContent ?? '', ''),
      };
    });
    check(
      'a failed chapter shows a sentence and a Retry, never a blank sheet',
      Boolean(errorNote && /could not be loaded/i.test(errorNote)) && (await retry.count()) > 0,
      errorNote ?? '',
    );
    check(
      'the provider string is behind a disclosure, not on the surface',
      errorDetail.hasDetails &&
        !errorDetail.detailOpen &&
        !/proxy|http|\{\}/i.test(errorDetail.surface) &&
        /proxy|http/i.test(errorDetail.visible),
      errorDetail.surface.slice(0, 120),
    );

    await page.locator('.rail--source input[type="number"]').first().fill('36');
    await page.waitForTimeout(600);
    await page.waitForSelector('.mushaf__ayah', { timeout: 20000 });
    check(
      'the page comes back for a surah that loads',
      (await page.locator('.mushaf__ayah').count()) === 83,
    );

    // ---- the scroll never cuts a line of text ------------------------------
    const scrollRange = async (f, t) => {
      const inputs = page.locator('.rail--source input[type="number"]');
      // To first: the From field clamps itself to the current To.
      await inputs.nth(2).fill(String(t));
      await inputs.nth(1).fill(String(f));
      await page.waitForTimeout(350);
      return page.evaluate(
        ({ from }) => {
          const body = document.querySelector('.mushaf__body');
          const box = body.getBoundingClientRect();
          const straddling = [];
          const straddlingBottom = [];
          for (const el of body.querySelectorAll('[data-ayah]')) {
            for (const rect of el.getClientRects()) {
              if (rect.top < box.top - 1 && rect.bottom > box.top + 1) {
                straddling.push(Number(el.dataset.ayah));
              }
              if (rect.top < box.bottom - 1 && rect.bottom > box.bottom + 1) {
                straddlingBottom.push(Number(el.dataset.ayah));
              }
            }
          }
          const target = document.querySelector(`[data-ayah="${from}"]`);
          const first = [...target.getClientRects()][0];
          return {
            straddling,
            straddlingBottom,
            fromTop: Math.round(first.top - box.top),
            fromWhole: first.top >= box.top - 0.5 && first.bottom <= box.bottom + 0.5,
            scrollTop: Math.round(body.scrollTop),
          };
        },
        { from: f },
      );
    };
    for (const [f, t, label] of [
      [1, 5, 'at the start of the surah'],
      [33, 37, 'in the middle'],
      [79, 83, 'at the end'],
    ]) {
      const geometry = await scrollRange(f, t);
      check(
        `the scroll lands on a line boundary ${label}`,
        geometry.straddling.length === 0 &&
          geometry.straddlingBottom.length === 0 &&
          geometry.fromWhole,
        JSON.stringify(geometry),
      );
    }

    // ---- the header --------------------------------------------------------
    await scrollRange(1, 5);
    const head = await page.evaluate(() => ({
      title: document.querySelector('.mushaf__surah')?.textContent ?? '',
      meta: document.querySelector('.mushaf__meta')?.textContent ?? '',
      face: getComputedStyle(document.querySelector('.mushaf__surah')).fontFamily,
    }));
    check(
      'the header carries the Arabic surah name',
      head.title === 'سُورَةُ يس' && /KFGQPC/.test(head.face),
      `${head.title} / ${head.face}`,
    );
    check(
      'the header meta is place, ayah count and juz, with no range repeated',
      head.meta === 'Meccan · 83 ayat · Juz 22',
      head.meta,
    );

    // ---- the visual record ------------------------------------------------
    await scrollRange(33, 37);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);
    await scrollRange(33, 37);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, 'mushaf-desktop-1440.png') });

    // A partial chapter must not rewrite the header: the count is the shipped
    // table's, not the response's.
    await page.route('**/api/proxy**', (route) =>
      route.fulfill(json({ verses: fixture.verses.slice(0, 5) })),
    );
    const surahField = page.locator('.rail--source input[type="number"]').first();
    await surahField.fill('35');
    await page.waitForTimeout(500);
    await surahField.fill('36');
    await page.waitForSelector('.mushaf__ayah', { timeout: 20000 });
    await page.waitForTimeout(600);
    const partial = await page.evaluate(() => ({
      meta: document.querySelector('.mushaf__meta')?.textContent ?? '',
      rendered: document.querySelectorAll('.mushaf__ayah').length,
    }));
    check(
      'a partial chapter does not rewrite the header count',
      partial.meta.includes('83 ayat') && partial.rendered === 5,
      JSON.stringify(partial),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, 'mushaf-phone-390.png') });

    const controls = await page.evaluate(() =>
      ['.transport__play', '.transport__stop', '.transport__undo', '.transport__redo'].map(
        (sel) => {
          const el = document.querySelector(sel);
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            sel,
            w: Math.round(rect.width),
            h: Math.round(rect.height),
            radius: style.borderRadius,
            padding: style.padding,
          };
        },
      ),
    );
    check(
      'the four transport controls are one even group at 390',
      controls.length === 4 &&
        controls.every(
          (c) =>
            c.w === controls[0].w &&
            c.h === controls[0].h &&
            c.radius === controls[0].radius &&
            c.padding === controls[0].padding,
        ),
      JSON.stringify(controls),
    );
    await page.locator('.mushaf').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, 'mushaf-phone-page-390.png') });
  },
);
