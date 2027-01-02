/**
 * Gate: the export never crashes, across the two surahs that matter and both
 * caption modes.
 *
 * Surah 112 and surah 36, word highlight on and off: four exports through the
 * real studio, each one asserted on the file it produced, not on a promise
 * that it produced one. This matrix used to be something a person ran by hand
 * after a change; a crash in any one of the four cells shipped silently
 * because nothing re-ran it.
 *
 * What each cell asserts:
 *  - the export completes and a file arrives;
 *  - the file name says which caption mode it really has (`-word` / `-ayah`),
 *    so a silent downgrade fails here;
 *  - the file is not empty and its duration matches the timeline the studio
 *    built, read back by decoding it in the browser;
 *  - no page error was raised at any point.
 *
 * Data: the real bundled Luhaidan chapter timing for both surahs, the recorded
 * Uthmani fixtures for the canonical text, and a generated WAV standing in for
 * the recitation bytes so the gate never depends on a CDN.
 *
 *   npm run test:gate:export-matrix
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { withGate, root } from './lib/harness.mjs';

const uthmani = (surah) =>
  JSON.parse(readFileSync(path.join(root, `tests/fixtures/qf/uthmani-${surah}.json`), 'utf8'));

const UTHMANI = { 36: uthmani(36), 112: uthmani(112) };

/** A plain WAV long enough for any clip these two surahs produce. */
function makeWav(seconds = 40, sr = 22050, freq = 220) {
  const n = seconds * sr;
  const dataSize = n * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < n; i += 1) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * 8000);
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return buf;
}

const MOCK_WAV = makeWav();

const COMBOS = [
  { surah: 112, from: 1, to: 2, highlight: true },
  { surah: 112, from: 1, to: 2, highlight: false },
  { surah: 36, from: 1, to: 2, highlight: true },
  { surah: 36, from: 1, to: 2, highlight: false },
];

await withGate(
  {
    port: 5288,
    name: 'export matrix gate',
    routes: async (page) => {
      await page.route('**/api/proxy**', async (route) => {
        const target = new URL(route.request().url()).searchParams.get('url') ?? '';
        if (target.includes('chapter_reciters')) return route.fulfill({ json: { reciters: [] } });
        if (target.includes('quran/verses/uthmani')) {
          const surah = Number(/[?&]chapter_number=(\d+)/.exec(target)?.[1] ?? 0);
          return route.fulfill({ json: UTHMANI[surah] ?? { verses: [] } });
        }
        if (target.includes('quran/translations'))
          return route.fulfill({ json: { translations: [] } });
        return route.fulfill({ json: {} });
      });
      // The recitation bytes: any audio request gets the generated WAV, so no
      // cell depends on mp3quran being reachable.
      await page.route('**/*.{mp3,wav,m4a}', (route) =>
        route.fulfill({ contentType: 'audio/wav', body: MOCK_WAV }),
      );
    },
  },
  async ({ page, check }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 160)));

    await page.waitForFunction(() => Boolean(window.qvg && window.qvg.version === 1), {
      timeout: 30000,
    });

    for (const combo of COMBOS) {
      const label = `${combo.surah}:${combo.from}-${combo.to} highlight ${combo.highlight ? 'on' : 'off'}`;
      const before = pageErrors.length;
      try {
        // Drive the studio the way a person does, then take the recipe it would
        // export — so the pins are the app's own, for this range.
        const inputs = await page.$$('input[type=number]');
        await inputs[0].fill(String(combo.surah));
        await inputs[0].press('Tab');
        await inputs[1].fill(String(combo.from));
        await inputs[1].press('Tab');
        await inputs[2].fill(String(combo.to));
        await inputs[2].press('Tab');

        let exported = await page.evaluate(() => window.qvg.exportRecipe());
        const started = Date.now();
        while (!exported.ok && Date.now() - started < 45000) {
          await page.waitForTimeout(1000);
          exported = await page.evaluate(() => window.qvg.exportRecipe());
        }
        if (!exported.ok) {
          check(`${label}: the studio built a timeline`, false, JSON.stringify(exported.issues));
          continue;
        }

        const recipe = JSON.parse(exported.json);
        recipe.highlight.wordHighlight = combo.highlight;
        recipe.captions.translation.enabled = false;
        recipe.output.container = 'any';

        const applied = await page.evaluate(
          (json) => window.qvg.applyRecipe(json),
          JSON.stringify(recipe),
        );
        if (!applied.ok) {
          check(`${label}: the recipe applies`, false, JSON.stringify(applied.issues));
          continue;
        }

        const downloadPromise = page
          .waitForEvent('download', { timeout: 120000 })
          .catch(() => null);
        const video = await page.evaluate(() => window.qvg.exportVideo());
        const download = await downloadPromise;
        if (!download || !video?.ok) {
          check(`${label}: the export produced a file`, false, JSON.stringify(video));
          continue;
        }

        const name = download.suggestedFilename();
        const expectedMode = combo.highlight ? 'word' : 'ayah';
        const file = path.join(
          '/tmp',
          `gate-matrix-${combo.surah}-${combo.from}-${combo.to}-${expectedMode}`,
        );
        await download.saveAs(file);
        const bytes = readFileSync(file);
        check(
          `${label}: the file name states the caption mode it really has`,
          name.includes(`-${expectedMode}.`),
          name,
        );
        check(`${label}: the file is not empty`, bytes.length > 100_000, `${bytes.length} B`);

        // Decode the file back in the browser: a container that will not open is
        // the failure this gate exists for, and a promise is not evidence of it.
        const duration = await page.evaluate(async (b64) => {
          const bin = atob(b64);
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
          const url = URL.createObjectURL(new Blob([arr], { type: 'video/webm' }));
          const el = document.createElement('video');
          el.src = url;
          await new Promise((resolve, reject) => {
            el.onloadedmetadata = resolve;
            el.onerror = () => reject(new Error('the browser could not open the exported file'));
            setTimeout(() => reject(new Error('timed out opening the exported file')), 20000);
          });
          const d = el.duration;
          URL.revokeObjectURL(url);
          return d;
        }, bytes.toString('base64'));
        const expected = applied.seconds;
        check(
          `${label}: the file opens and its duration matches the timeline`,
          Number.isFinite(duration) &&
            Math.abs(duration - expected) <= Math.max(0.25, expected * 0.05),
          `file ${duration?.toFixed?.(2)} s vs timeline ${expected?.toFixed?.(2)} s`,
        );
        check(
          `${label}: no page error during the export`,
          pageErrors.length === before,
          pageErrors.slice(before).join(' | '),
        );

        writeFileSync('/tmp/gate-matrix-last.txt', `${label}: ${name} ${bytes.length} B`);
      } catch (err) {
        // One broken cell must not hide the other three: report it and carry on,
        // so a run shows exactly which cells of the matrix are wrong.
        check(
          `${label}: the export does not throw`,
          false,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  },
);
