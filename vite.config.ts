import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Native adapters for the Capacitor shell. Resolved only in `--mode mobile`;
 * see `packages/platform/src/native/compat.ts` for what the swap does.
 */
const NATIVE_ADAPTERS = path.resolve(here, 'packages/platform/src/native/compat.ts');

/**
 * Web app manifest and icon set: `apps/pwa/` is emitted at these paths so the
 * same static build installs as a PWA. Kept out of `public/` because those
 * files are per-target (the manifest's URLs are relative to the build).
 */
const PWA_DIR = path.resolve(here, 'apps/pwa');
const PWA_FILES = [
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];

/**
 * Workspace packages are consumed as TypeScript source (no per-package build
 * step). Keep these in sync with `paths` in tsconfig.json.
 */
const packageAliases = [
  // More specific alias first: rollup treats `@qvg/platform` as a prefix of
  // `@qvg/platform/web`, so the web entry must match before the base entry.
  {
    find: '@qvg/platform/web',
    replacement: path.resolve(here, 'packages/platform/src/adapters/web/index.ts'),
  },
  { find: '@qvg/platform', replacement: path.resolve(here, 'packages/platform/src/index.ts') },
  { find: '@qvg/core', replacement: path.resolve(here, 'packages/core/src/index.ts') },
  { find: '@qvg/render', replacement: path.resolve(here, 'packages/render/src/index.ts') },
  { find: '@qvg/data', replacement: path.resolve(here, 'packages/data/src/index.ts') },
  { find: '@qvg/ui', replacement: path.resolve(here, 'packages/ui/src/index.ts') },
];

const ALLOWED_HOSTS = [
  'apis.quran.foundation',
  'apis-prelive.quran.foundation',
  'api.quran.com',
  'download.quranicaudio.com',
  'audio.qurancdn.com',
  'cdn.qurancdn.com',
  'verses.quran.com',
];
const ALLOWED_SUFFIXES = ['.quranicaudio.com', '.qurancdn.com', '.mp3quran.net'];

function isAllowed(target: URL): boolean {
  if (target.protocol !== 'https:') return false;
  const host = target.hostname;
  if (ALLOWED_HOSTS.includes(host)) return true;
  return ALLOWED_SUFFIXES.some((s) => host.endsWith(s));
}

interface QfTokenCache {
  token: string;
  expiresAt: number;
}

let qfTokenCache: QfTokenCache | null = null;

async function getDevQfToken(env: Record<string, string>): Promise<string | null> {
  const clientId = env.QF_CLIENT_ID;
  const clientSecret = env.QF_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  if (qfTokenCache && Date.now() < qfTokenCache.expiresAt) return qfTokenCache.token;
  const endpoint = env.QF_TOKEN_ENDPOINT ?? 'https://oauth2.quran.foundation/oauth2/token';
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${basic}`,
        'User-Agent': 'quran-video-generator/0.1',
      },
      body: 'grant_type=client_credentials&scope=content',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    const ttl = Number(data.expires_in ?? 3600);
    qfTokenCache = { token: data.access_token, expiresAt: Date.now() + (ttl - 60) * 1000 };
    return data.access_token;
  } catch {
    return null;
  }
}

function isQfHost(host: string): boolean {
  return host === 'apis.quran.foundation' || host === 'apis-prelive.quran.foundation';
}

function devProxy(env: Record<string, string>): Plugin {
  return {
    name: 'dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/proxy', async (req, res) => {
        const urlParam = new URL(req.url ?? '', 'http://localhost').searchParams.get('url');
        if (!urlParam) {
          res.statusCode = 400;
          res.end('missing url');
          return;
        }
        let target: URL;
        try {
          target = new URL(urlParam);
        } catch {
          res.statusCode = 400;
          res.end('invalid url');
          return;
        }
        if (!isAllowed(target)) {
          res.statusCode = 403;
          res.end('forbidden');
          return;
        }
        try {
          const upstreamHeaders: Record<string, string> = {};
          if (typeof req.headers.range === 'string') {
            upstreamHeaders.Range = req.headers.range;
          }
          if (isQfHost(target.hostname)) {
            const token = await getDevQfToken(env);
            if (token) {
              upstreamHeaders['x-auth-token'] = token;
              upstreamHeaders['x-client-id'] = env.QF_CLIENT_ID ?? '';
            }
          }
          const upstream = await fetch(target.toString(), { headers: upstreamHeaders });
          if (!upstream.ok) {
            const text = await upstream.text();
            console.error(
              `[api/proxy] upstream ${upstream.status} for ${target.toString()}: ${text.slice(0, 500)}`,
            );
            res.statusCode = upstream.status;
            res.setHeader(
              'Content-Type',
              upstream.headers.get('content-type') ?? 'application/json',
            );
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.end(text);
            return;
          }
          // Buffer, don't pipe: Readable.fromWeb(...).pipe(res) truncated
          // bodies at ~516 bytes in this dev server (measured: catalog
          // JSON failed with "Unterminated string at position 516"),
          // silently corrupting every larger proxied response. Dev-only
          // buffering is fine; production streams via Response body.
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.statusCode = upstream.status;
          res.setHeader(
            'Content-Type',
            upstream.headers.get('content-type') ?? 'application/octet-stream',
          );
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader(
            'Cache-Control',
            upstream.headers.get('cache-control') ?? 'public, max-age=300',
          );
          const contentRange = upstream.headers.get('content-range');
          if (contentRange) res.setHeader('Content-Range', contentRange);
          const acceptRanges = upstream.headers.get('accept-ranges');
          if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
          res.setHeader('Content-Length', String(buf.length));
          res.end(buf);
        } catch {
          res.statusCode = 502;
          res.end('upstream failed');
        }
      });
    },
  };
}

/**
 * Serves and emits the PWA manifest + icons, and points the page at them.
 *
 * The links are injected rather than written into `index.html` so the hrefs
 * follow `base`: `VITE_BASE=./` (the static build) has to stay relative, and
 * a Capacitor WebView serves from its own origin.
 */
function pwaAssets(): Plugin {
  let base = '/';
  return {
    name: 'qvg-pwa-assets',
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      // Dev server: the files live outside `public/`, so serve them here.
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        const name = url.startsWith('/') ? url.slice(1) : url;
        if (!PWA_FILES.includes(name)) {
          next();
          return;
        }
        try {
          const body = readFileSync(path.join(PWA_DIR, name));
          res.setHeader(
            'Content-Type',
            name.endsWith('.webmanifest') ? 'application/manifest+json' : 'image/png',
          );
          res.setHeader('Cache-Control', 'no-cache');
          res.end(body);
        } catch {
          next();
        }
      });
    },
    generateBundle() {
      for (const name of PWA_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: name,
          source: readFileSync(path.join(PWA_DIR, name)),
        });
      }
    },
    transformIndexHtml() {
      const prefix = base.endsWith('/') ? base : `${base}/`;
      return [
        { tag: 'meta', attrs: { name: 'theme-color', content: '#171c1a' }, injectTo: 'head' },
        {
          tag: 'link',
          attrs: { rel: 'manifest', href: `${prefix}manifest.webmanifest` },
          injectTo: 'head',
        },
        {
          tag: 'link',
          attrs: {
            rel: 'apple-touch-icon',
            sizes: '180x180',
            href: `${prefix}icons/apple-touch-icon.png`,
          },
          injectTo: 'head',
        },
      ];
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const mobile = mode === 'mobile';
  return {
    // Static hosts that serve the app from a subpath (Cloudflare Pages project
    // URLs) need every asset URL to be relative. `VITE_BASE=./ npm run build`
    // produces that build; the default stays '/' so the dev server, the golden
    // shots and the gate are unchanged.
    base: env.VITE_BASE || '/',
    plugins: [react(), devProxy(env), pwaAssets()],
    resolve: {
      alias: mobile
        ? [
            // The Capacitor shell runs the same SPA on the native adapters:
            // app-directory storage and the OS share sheet instead of
            // localStorage and a download anchor.
            { find: '@qvg/platform/web', replacement: NATIVE_ADAPTERS },
            {
              find: '@qvg/platform/native',
              replacement: path.resolve(here, 'packages/platform/src/native/index.ts'),
            },
            ...packageAliases,
          ]
        : packageAliases,
    },
    server: {
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    },
  };
});
