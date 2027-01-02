/**
 * Desktop shell for the Quran video generator.
 *
 * Two modes, one renderer:
 *   npm start            visible studio window, downloads land through a save dialog
 *   --recipe R --out F   headless: apply the recipe, export the video, write F, exit
 *
 * The renderer is the built static studio, served over http://127.0.0.1 so ES
 * modules and fetch() behave exactly as they do on the web. Nothing in the page
 * is forked for the desktop: it drives the same window.qvg surface (ADR-005).
 */
const { app, BrowserWindow, session, dialog, shell } = require('electron');
const { spawnSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

// In the repo the build sits at <root>/dist-static; in a packaged app it is
// copied beside main.cjs. One shell, both layouts.
const DIST = fs.existsSync(path.join(__dirname, 'dist-static'))
  ? path.join(__dirname, 'dist-static')
  : path.join(__dirname, '..', '..', 'dist-static');
const args = parseArgs(process.defaultApp ? process.argv.slice(2) : process.argv.slice(1));

/** Hosts the proxy may reach. Same list as vite.config.ts's dev proxy. */
const ALLOWED_HOSTS = new Set([
  'apis.quran.foundation',
  'apis-prelive.quran.foundation',
  'api.quran.com',
  'download.quranicaudio.com',
  'audio.qurancdn.com',
  'cdn.qurancdn.com',
  'verses.quran.com',
]);
const ALLOWED_SUFFIXES = ['.quranicaudio.com', '.qurancdn.com', '.mp3quran.net'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

function parseArgs(argv) {
  const out = { recipe: null, out: null, hidden: false, port: 0, dump: null, windowed: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--recipe') out.recipe = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--hidden') out.hidden = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--dump-recipe') out.dump = argv[++i];
    else if (a === '--windowed') out.windowed = true;
  }
  return out;
}

/* ── The secret seam ───────────────────────────────────────────────────────
 * This process is the only place a credential ever exists. The renderer talks
 * to `/api/proxy?url=...`; the token is attached here, on the way out, and
 * never enters the page, the bundle, or a recipe. Read from the environment
 * (QVG_QF_CLIENT_ID / QVG_QF_CLIENT_SECRET) or from
 * `<userData>/secrets.json` — a file outside the app bundle, so a package can
 * be handed to someone without a secret in it. With no secret configured the
 * proxy simply forwards to the public API, which is what the static build does.
 */
let tokenCache = null;
function secrets() {
  const env = {
    id: process.env.QVG_QF_CLIENT_ID,
    secret: process.env.QVG_QF_CLIENT_SECRET,
  };
  if (env.id && env.secret) return env;
  try {
    const file = path.join(app.getPath('userData'), 'secrets.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { id: raw.QF_CLIENT_ID, secret: raw.QF_CLIENT_SECRET, endpoint: raw.QF_TOKEN_ENDPOINT };
  } catch {
    return { id: null, secret: null };
  }
}

async function qfToken() {
  const { id, secret, endpoint } = secrets();
  if (!id || !secret) return null;
  if (tokenCache && Date.now() < tokenCache.expiresAt) return tokenCache.token;
  const res = await fetch(endpoint || 'https://oauth2.quran.foundation/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'User-Agent': 'quran-video-generator-desktop/0.1',
    },
    body: 'grant_type=client_credentials&scope=content',
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.access_token) return null;
  tokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in ?? 3600) - 60) * 1000,
  };
  return tokenCache.token;
}

function isAllowed(target) {
  if (target.protocol !== 'https:') return false;
  return (
    ALLOWED_HOSTS.has(target.hostname) || ALLOWED_SUFFIXES.some((s) => target.hostname.endsWith(s))
  );
}

async function proxy(req, res) {
  const target = new URL(new URL(req.url, 'http://127.0.0.1').searchParams.get('url') || '');
  if (!isAllowed(target)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  const headers = {};
  if (req.headers.range) headers.Range = req.headers.range;
  if (target.hostname.endsWith('quran.foundation')) {
    const token = await qfToken();
    if (token) {
      headers['x-auth-token'] = token;
      headers['x-client-id'] = secrets().id || '';
    }
  }
  const upstream = await fetch(target, { headers });
  res.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...(upstream.headers.get('content-range')
      ? { 'Content-Range': upstream.headers.get('content-range') }
      : {}),
    ...(upstream.headers.get('accept-ranges')
      ? { 'Accept-Ranges': upstream.headers.get('accept-ranges') }
      : {}),
  });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

function serveDist() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/proxy') {
      proxy(req, res).catch((err) => res.writeHead(502).end(String(err)));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(DIST, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        // SPA fallback: an unknown path is the app, not a 404.
        fs.readFile(path.join(DIST, 'index.html'), (e2, html) => {
          if (e2) res.writeHead(404).end('not built');
          else res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(html);
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000' : 'no-cache',
      });
      res.end(buf);
    });
  });
}

/**
 * Where the encoder comes from.
 *
 * The shipped binary is an LGPL build of ffmpeg (native AAC encoder, OpenH264
 * for video, no libx264) fetched by `scripts/fetch-ffmpeg.mjs`. It is not
 * committed: 140 MB per platform. Resolution order is explicit env override,
 * then the packaged location, then the dev vendor directory, then PATH as a
 * last resort for a developer machine.
 */
function ffmpegPath() {
  if (process.env.QVG_FFMPEG) return process.env.QVG_FFMPEG;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const bundled = [
    path.join(process.resourcesPath || __dirname, 'ffmpeg', exe),
    path.join(__dirname, 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`, exe),
  ];
  for (const candidate of bundled) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return exe;
}

/**
 * MP4 with an AAC track, produced headlessly.
 *
 * The renderer cannot encode AAC (docs/desktop.md §2), so the export lands as
 * webm; this step turns it into the file the platforms accept. Video is encoded
 * with OpenH264 (BSD, patent-licensed by Cisco for its own binaries — see
 * vendor/ffmpeg/README.md) and audio with ffmpeg's native AAC encoder, so the
 * shipped combination is LGPL-clean and adds no GPL obligation.
 */
function toMp4(source, target) {
  const ffmpeg = ffmpegPath();
  const audio = ['-c:a', 'aac', '-b:a', '128k'];
  const attempts = [
    [
      '-c:v',
      'libopenh264',
      '-b:v',
      '8M',
      '-maxrate',
      '8M',
      '-bufsize',
      '16M',
      '-pix_fmt',
      'yuv420p',
    ],
    // Only reached on a developer machine whose ffmpeg was built with x264.
    ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'],
  ];
  let last = null;
  for (const video of attempts) {
    const run = spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', source, ...video, ...audio, target], {
      encoding: 'utf8',
    });
    if (!run.error && run.status === 0 && fs.existsSync(target)) {
      return { ok: true, bytes: fs.statSync(target).size, ffmpeg };
    }
    last = run.error ? String(run.error.message) : (run.stderr || '').trim().slice(0, 500);
    // ffmpeg opens the output before it knows it will fail, so a partial file
    // can be left behind. A caller that ignores the exit code must not find it.
    try {
      fs.unlinkSync(target);
    } catch {}
  }
  return { ok: false, error: last || 'the encoder produced no file', ffmpeg };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * MP4 with an AAC track, produced headlessly.
 *
 * The renderer cannot encode AAC (see docs/desktop.md §2), so the export lands
 * as webm; this step turns it into the file the platforms accept. It is a
 * transcode today because the renderer's export path writes a finished
 * container; once the export can hand over its H.264 video and Opus audio
 * chunks, the video side becomes `-c:v copy` and only the audio is encoded.
 *
 * The encoder binary is not in the app bundle yet: QVG_FFMPEG names it, else
 * `ffmpeg` on PATH. Where it ships, and under which licence, is an open
 * decision recorded in docs/desktop.md §6.
 */

async function waitForSurface(win, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ready = await win.webContents.executeJavaScript(
      'Boolean(window.qvg && window.qvg.version === 1)',
    );
    if (ready) return true;
    await sleep(250);
  }
  return false;
}

function fail(message, extra = {}) {
  process.stdout.write(JSON.stringify({ ok: false, error: message, ...extra }) + '\n');
  app.exit(1);
}

app.whenReady().then(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    fail(`no built studio at ${DIST}; run "npm run build:static" first`);
    return;
  }
  const headless = Boolean(args.recipe || args.dump);
  const server = serveDist();
  await new Promise((resolve) => server.listen(args.port || 0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}/`;

  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    show: args.windowed || (!headless && !args.hidden),
    backgroundColor: '#171c1a',
    title: 'Quran Video Generator',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  // Every export is a download. GUI mode asks where to put it; the CLI mode has
  // already been told.
  const pending = new Map();
  session.defaultSession.on('will-download', async (event, item) => {
    const suggested = item.getFilename();
    let target = args.out;
    if (!target && process.env.QVG_SAVE_PATH) {
      // Automation seam: the windowed path without a human at a dialog. Used by
      // the tests that prove the GUI muxes; the dialog below is the real route.
      target = process.env.QVG_SAVE_PATH;
    }
    if (!target) {
      const dir = path.join(app.getPath('videos'), 'Quran Videos');
      fs.mkdirSync(dir, { recursive: true });
      const base = path.basename(suggested).replace(/\.(mp4|webm)$/i, '');
      const answer = await dialog.showSaveDialog(win, {
        title: 'Save video',
        defaultPath: path.join(dir, `${base}.mp4`),
        filters: [
          { name: 'MP4 (H.264 + AAC, made on this computer)', extensions: ['mp4'] },
          { name: 'WebM (VP9 + Opus, the browser format)', extensions: ['webm'] },
        ],
      });
      if (answer.canceled || !answer.filePath) {
        item.cancel();
        return;
      }
      target = answer.filePath;
    }
    const wantsMp4 = String(target).toLowerCase().endsWith('.mp4');
    const written = wantsMp4 ? `${target}.src.webm` : target;
    item.setSavePath(written);
    pending.set(suggested, { item, target });
    item.once('done', (_e, state) => {
      let result = {
        ok: state === 'completed',
        state,
        file: written,
        bytes: fs.existsSync(written) ? fs.statSync(written).size : 0,
      };
      if (result.ok && written !== target) {
        const muxed = toMp4(written, target);
        result = {
          ...result,
          mp4: {
            ok: muxed.ok,
            file: target,
            bytes: muxed.bytes,
            error: muxed.error,
            encoder: muxed.ffmpeg,
          },
        };
        if (muxed.ok) {
          try {
            fs.unlinkSync(written);
          } catch {}
        }
      }
      if (headless || process.env.QVG_SAVE_PATH) {
        // Exit on what was asked for, not on what happened to land: a caller
        // that requested an .mp4 must never read 0 when only the .webm exists.
        const produced = result.ok && (!result.mp4 || result.mp4.ok);
        if (!produced && result.mp4 && result.mp4.error) {
          process.stderr.write(`mux failed: ${result.mp4.error}\n`);
        }
        result.ok = produced;
        process.stdout.write(JSON.stringify(result) + '\n');
        server.close();
        app.exit(produced ? 0 : 1);
      } else if (state === 'completed') {
        shell.showItemInFolder(target);
      }
    });
  });

  win.webContents.on('console-message', (_e, _level, message) => {
    if (headless && process.env.QVG_DEBUG) process.stderr.write(`[page] ${message}\n`);
  });

  // The studio is a hash route (#/studio); a desktop window opens on it directly.
  await win.loadURL(origin + '#/studio');

  if (!headless) return;

  const ready = await waitForSurface(win);
  if (!ready) return fail('window.qvg never appeared: the studio did not finish loading');

  // The surface installs before the reciter catalog resolves, and a build
  // started in that window fails with RECIPE_BUILD_FAILED. Wait for the
  // studio's own first build to settle (a populated reciter select).
  for (let i = 0; i < 40; i++) {
    const settled = await win.webContents.executeJavaScript(
      "Boolean(document.querySelector('select') && document.querySelector('select').options.length > 1)",
    );
    if (settled) break;
    await sleep(500);
  }
  // …and let the studio's own first build finish: applying a recipe while that
  // build is in flight aborts it (the studio keeps one build at a time).
  for (let i = 0; i < 60; i++) {
    const built = await win.webContents.executeJavaScript(
      "Boolean(document.querySelector('.status') || /\\d+:\\d\\d/.test(document.body.innerText || ''))",
    );
    if (built) break;
    await sleep(500);
  }
  await sleep(1500);

  if (args.dump) {
    let dumped = null;
    for (let i = 0; i < 60; i++) {
      dumped = await win.webContents.executeJavaScript('window.qvg.exportRecipe()');
      if (dumped && dumped.ok) break;
      await sleep(1000);
    }
    if (!dumped || !dumped.ok)
      return fail('exportRecipe refused', { issues: dumped && dumped.issues });
    fs.writeFileSync(args.dump, dumped.json);
    process.stdout.write(
      JSON.stringify({ ok: true, dump: args.dump, bytes: dumped.json.length }) + '\n',
    );
    server.close();
    return app.exit(0);
  }

  const recipeText = fs.readFileSync(args.recipe, 'utf8');
  const applied = await win.webContents.executeJavaScript(
    `window.qvg.applyRecipe(${JSON.stringify(recipeText)})`,
  );
  if (!applied || !applied.ok)
    return fail('recipe rejected', { issues: applied && applied.issues });

  const exported = await win.webContents.executeJavaScript('window.qvg.exportVideo()');
  if (!exported || !exported.ok) return fail('export failed', { export: exported });

  process.stdout.write(
    JSON.stringify({
      ok: true,
      applied,
      container: exported.container,
      hasAudio: exported.hasAudio,
    }) + '\n',
  );
  // The download event writes the file and exits; nothing else to do here.
});

app.on('window-all-closed', () => app.quit());
