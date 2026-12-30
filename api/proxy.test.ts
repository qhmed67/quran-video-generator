import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from './proxy';

const AUTH_BODY =
  '{"message":"Missing required authentication headers: x-client-id and x-auth-token"}';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('proxy upstream error logging (P0.1)', () => {
  it('logs the upstream response body (not just the status) on a 400', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(AUTH_BODY, {
            status: 400,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const req = new Request(
      'http://localhost/api/proxy?url=' +
        encodeURIComponent(
          'https://apis.quran.foundation/content/api/v4/resources/chapter_reciters?language=en',
        ),
    );
    const res = await handler(req);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe(AUTH_BODY);
    const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('400');
    expect(logged).toContain('Missing required authentication headers');
  });
});
