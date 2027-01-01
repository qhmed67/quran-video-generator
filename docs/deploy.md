# Deploying the app as a static site

The app is a single-page bundle plus the bundled reciter timings under
`public/data/`. Nothing in it needs a server at runtime.

## Build

```
npm run build:static
```

Output: `dist-static/`. Two environment values change the build:

- `VITE_BASE=./` makes every asset and data URL relative, so the app runs
  from a subpath (a Cloudflare Pages project URL such as
  `https://<project>.pages.dev`) and not only from a domain root.
- `VITE_PROXY_BASE=` (empty) drops the `/api/proxy` prefix. On a static host
  there is no proxy function to answer it, so the browser calls the upstream
  APIs directly. Both are public and send `access-control-allow-origin: *`
  (measured 2027-01-01 on `api.quran.com` and `cdn.mp3quran.net`).

Measured output of the static build: 35 MB total, of which 34 MB is
`data/` (bundled timings) and 504 KB is `assets/` (JS + CSS).

## What the static build does not have

- `api/proxy.ts` and `api/oauth-token.ts` are Vercel functions. They exist to
  attach Quran Foundation credentials server-side and to work around CORS.
  Neither is needed for the public route the app uses by default
  (`api.quran.com`, no key). A deployment that wants the authenticated
  `apis.quran.foundation` host still needs a proxy and therefore a server.
- No secret is read at build time or runtime on the static path. `QF_CLIENT_ID`
  and `QF_CLIENT_SECRET` are read only by the two server functions.

## Headers

`public/_headers` is copied into the build root and read by Cloudflare Pages:

- `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy` on every response.
- `assets/*` immutable for a year (hashed filenames), `data/*` for an hour
  (filenames carry no hash), the shell revalidates on every load.

`Cross-Origin-Embedder-Policy` is deliberately not set: nothing in the app
uses `SharedArrayBuffer` or `crossOriginIsolated`, and requiring CORP would
block the cross-origin audio and font responses the page depends on.
