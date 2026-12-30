import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearLocalTimingsCache } from './localTimings';
import { clearReciterCatalogCache, fetchReciterCatalog } from './resolver';

const AUTH_BODY =
  '{"message":"Missing required authentication headers: x-client-id and x-auth-token","type":"invalid_request"}';

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } });
}

function stubCatalog(qf: { status: number; body: string }) {
  clearLocalTimingsCache();
  clearReciterCatalogCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (raw.includes('/data/reciters/index.json')) {
        return jsonResponse(
          JSON.stringify({
            reciters: [
              {
                slug: 'muhammad-al-luhaidan',
                name: 'Mohammed Al-Lohaidan',
                license: { id: 'CC0-1.0', attribution: null },
              },
            ],
          }),
        );
      }
      if (raw.startsWith('/api/proxy')) {
        const url = decodeURIComponent(raw.split('url=')[1] ?? raw);
        if (url.includes('/resources/chapter_reciters')) return jsonResponse(qf.body, qf.status);
        return jsonResponse('{}', 404);
      }
      return jsonResponse('{}', 404);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearLocalTimingsCache();
  clearReciterCatalogCache();
});

describe('reciter catalog failure surfacing (P0.1, route B)', () => {
  it('goes red (surfaces remoteError with the upstream body) when the list call errors', async () => {
    stubCatalog({ status: 400, body: AUTH_BODY });
    const catalog = await fetchReciterCatalog();
    // Bundled reciter still listed, but the failure is NOT swallowed:
    // remoteError carries the upstream body for the UI alert.
    expect(catalog.options.map((o) => o.id)).toEqual(['muhammad-al-luhaidan']);
    expect(catalog.remoteError).toContain('400');
    expect(catalog.remoteError).toContain('Missing required authentication headers');
  });

  it('lists live reciters when the catalog call succeeds', async () => {
    stubCatalog({
      status: 200,
      body: JSON.stringify({
        reciters: [
          { id: 7, name: 'Mishary Rashid Alafasy', style: { name: 'Murattal' } },
          { id: 3, name: 'Abdur-Rahman as-Sudais', style: { name: 'Murattal' } },
        ],
      }),
    });
    const catalog = await fetchReciterCatalog();
    expect(catalog.remoteError).toBeNull();
    expect(catalog.options.map((o) => o.id)).toEqual(['muhammad-al-luhaidan', '7', '3']);
  });
});
