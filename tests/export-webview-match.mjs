/**
 * WebView-matched export check (Phase 6 evidence): runs the app's own export
 * path in Chromium with the conditions an Android WebView imposes on it, then
 * ffprobes the result.
 *
 * Why this exists: the phone cannot be scripted from here (no KVM, 1 vCPU,
 * 1.9 GB of RAM), so the closest reproducible stand-in is the export function
 * itself, driven with:
 *   - a mobile UA, a 412x915 viewport at dpr 2.6 and touch input
 *   - `AudioEncoder` removed, so the container has to be MP4 and there is no
 *     audio track to fall back on (Chromium on Linux has no AAC encoder)
 *   - every chunk's `metadata` stripped, so `decoderConfig` never reaches the
 *     muxer, which is what an Android WebView that reports no decoder config
 *     does. The export must rebuild the avcC record from the stream's SPS/PPS.
 *   - a Chrome build whose VideoEncoder reports `duration: null` on chunks,
 *     the case mp4-muxer rejects before it records a sample
 *
 * Usage: npm run test:export-webview-match
 * Requires ffprobe/ffmpeg on PATH (same as test:export-container).
 */
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const PORT = 5298;
const baseUrl = `http://localhost:${PORT}`;
const outFile = path.join(tmpdir(), 'qvg-webview-match.out');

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

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}

try {
  await waitForServer(60000);
  const uthmani = JSON.parse(
    readFileSync(path.join(root, 'tests/fixtures/qf/uthmani-112.json'), 'utf8'),
  );
  const browser = await chromium.launch(
    process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
      : { args: ['--no-sandbox'] },
  );
  console.log('BROWSER_VERSION', browser.version());
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.6,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // No audio encoder: the export has to pick MP4 and run video-only.
    globalThis.AudioEncoder = undefined;
    // No chunk metadata: what a WebView that reports no decoder config gives.
    const RealVideoEncoder = globalThis.VideoEncoder;
    globalThis.VideoEncoder = class extends RealVideoEncoder {
      constructor(init) {
        super({ ...init, output: (chunk) => init.output(chunk, undefined) });
      }
      static isConfigSupported(...args) {
        return RealVideoEncoder.isConfigSupported(...args);
      }
    };
  });
  await page.route('**/api/proxy**', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('url') ?? '';
    if (target.includes('chapter_reciters')) return route.fulfill({ json: { reciters: [] } });
    if (target.includes('verses/uthmani')) return route.fulfill({ json: uthmani });
    return route.fulfill({ json: {} });
  });
  await page.goto(`${baseUrl}/#/studio`, { waitUntil: 'domcontentloaded' });

  const result = await page.evaluate(async () => {
    const resolver = await import('/src/data/resolver.ts');
    const { buildTimeline } = await import('/src/data/timelineBuilder.ts');
    const { encodeVideoToMp4 } = await import('/src/export/webcodecs.ts');
    const { defaultBounds } = await import('/src/render/renderFrame.ts');
    resolver.clearReciterCatalogCache?.();
    const timing = await resolver.resolveTiming({
      reciterId: 'muhammad-al-luhaidan',
      surah: 112,
      verses: [1, 2],
    });
    const timeline = await buildTimeline(
      {
        range: { surah: 112, from: 1, to: 2 },
        reciterId: 'muhammad-al-luhaidan',
        captions: {
          uthmani: true,
          translation: { enabled: false, translationId: 85, language: 'en' },
        },
      },
      timing,
    );
    const durationSeconds = timeline.verses.at(-1).endSeconds - timeline.verses[0].startSeconds;
    try {
      const res = await encodeVideoToMp4({
        width: 1080,
        height: 1920,
        durationSeconds,
        fps: 30,
        render: {
          timeline,
          frameWidth: 1080,
          frameHeight: 1920,
          captionsOn: { uthmani: true, translation: false },
          fonts: {
            uthmani: "'KFGQPC HAFS Uthmanic Script', serif",
            translation: 'sans-serif',
            uthmaniLoaded: true,
          },
          bounds: defaultBounds(1080, 1920),
          wordHighlightEnabled: true,
        },
      });
      const bytes = new Uint8Array(await res.blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      }
      return {
        ok: true,
        container: res.container,
        size: bytes.byteLength,
        base64: btoa(binary),
        durationSeconds,
      };
    } catch (err) {
      return { ok: false, error: err && err.message };
    }
  });

  if (!result.ok) {
    fail(`the export threw: ${result.error}`);
  } else {
    console.log(
      `EXPORT container=${result.container} bytes=${result.size} requested=${result.durationSeconds.toFixed(3)}s`,
    );
    const { writeFileSync } = await import('node:fs');
    writeFileSync(outFile, Buffer.from(result.base64, 'base64'));
    const probe = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=format_name,duration',
        '-show_entries',
        'stream=codec_type,codec_name,profile,width,height',
        '-of',
        'json',
        outFile,
      ],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(probe);
    const format = parsed.format ?? {};
    const streams = parsed.streams ?? [];
    const video = streams.find((s) => s.codec_type === 'video');
    console.log(`FFPROBE format=${format.format_name} streams=${JSON.stringify(streams)}`);

    if (result.container !== 'mp4') fail(`container was ${result.container}, expected mp4`);
    if (!String(format.format_name ?? '').includes('mp4')) {
      fail(`format was ${format.format_name}, expected an mp4`);
    }
    if (!video || video.codec_name !== 'h264') {
      fail(`video codec was ${video && video.codec_name}, expected h264`);
    }
    if (video && (video.width !== 1080 || video.height !== 1920)) {
      fail(`resolution was ${video.width}x${video.height}, expected 1080x1920`);
    }
    const probedDuration = Number(format.duration ?? 0);
    if (!(Math.abs(probedDuration - result.durationSeconds) < 0.5)) {
      fail(`duration was ${probedDuration}s, requested ${result.durationSeconds.toFixed(3)}s`);
    }
    const decodeErrors = execFileSync('ffmpeg', ['-v', 'error', '-i', outFile, '-f', 'null', '-'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (decodeErrors.trim() !== '') fail(`decoder reported: ${decodeErrors.trim().slice(0, 400)}`);
    if (!process.exitCode) {
      console.log(
        `PASS: mp4, h264 ${video.profile ?? ''}, ${video.width}x${video.height}, ${probedDuration.toFixed(3)}s, decodes clean`,
      );
    }
  }
  await browser.close();
} catch (err) {
  fail(String(err && err.message));
} finally {
  server.kill('SIGTERM');
  try {
    unlinkSync(outFile);
  } catch {}
}
