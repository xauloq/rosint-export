import { describe, expect, it } from 'vitest';
import { ApiError, fetchJsonWithRetry, parseRetryAfterMs } from '@/lib/http';

const cfg = { maxRetries: 3, retryBaseMs: 100, retryMaxMs: 5000, requestTimeoutMs: 2000, userAgent: 'test' };

function seq(responses: (() => Response)[]) {
  let i = 0;
  const fetchImpl = (async () => responses[Math.min(i++, responses.length - 1)]()) as typeof fetch;
  return { fetchImpl, count: () => i };
}

describe('fetchJsonWithRetry', () => {
  it('429 után a Retry-After szerint vár, majd sikerül', async () => {
    const waits: number[] = [];
    const s = seq([
      () => new Response('{}', { status: 429, headers: { 'Retry-After': '2' } }),
      () => new Response('{"data":[1]}', { status: 200 }),
    ]);
    const json = await fetchJsonWithRetry('https://x/api', { config: cfg, fetchImpl: s.fetchImpl, sleepImpl: async (ms) => void waits.push(ms) });
    expect(json).toEqual({ data: [1] });
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
  });

  it('5xx esetén exponenciálisan újrapróbál, majd feladja', async () => {
    const waits: number[] = [];
    const s = seq([() => new Response('oops', { status: 503 })]);
    await expect(
      fetchJsonWithRetry('https://x/api', { config: cfg, fetchImpl: s.fetchImpl, sleepImpl: async (ms) => void waits.push(ms) }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(s.count()).toBe(4); // 1 + 3 retry
    expect(waits[1]).toBeGreaterThan(waits[0] - 250);
    expect(waits[2]).toBeGreaterThanOrEqual(400);
  });

  it('4xx-et nem próbál újra; az API {error} üzenetét továbbadja', async () => {
    const s = seq([() => new Response('{"error":"Invalid parameter"}', { status: 400 })]);
    await expect(fetchJsonWithRetry('https://x/api', { config: cfg, fetchImpl: s.fetchImpl, sleepImpl: async () => {} })).rejects.toThrow(/Invalid parameter/);
    expect(s.count()).toBe(1);
  });

  it('Arctic Shift 422 "Timeout. Maybe slow down a bit" → rate limitként újrapróbálja (élesben megfigyelt)', async () => {
    const infos: { rateLimited: boolean }[] = [];
    const s = seq([
      () => new Response('{"error":"Timeout. Maybe slow down a bit"}', { status: 422 }),
      () => new Response('{"data":[]}', { status: 200 }),
    ]);
    await expect(
      fetchJsonWithRetry('https://x/api', { config: cfg, fetchImpl: s.fetchImpl, sleepImpl: async () => {}, onRetry: (i) => void infos.push(i) }),
    ).resolves.toEqual({ data: [] });
    expect(s.count()).toBe(2);
    expect(infos[0].rateLimited).toBe(true);
  });

  it('üres userAgentnél nem küld User-Agent fejlécet (böngészős mód)', async () => {
    let sent: HeadersInit | undefined;
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      sent = init?.headers;
      return new Response('{"data":[]}', { status: 200 });
    }) as typeof fetch;
    await fetchJsonWithRetry('https://x/api', { config: { ...cfg, userAgent: '' }, fetchImpl });
    expect(sent).toEqual({ Accept: 'application/json' });
  });

  it('200 + "Query timed out" → újrapróbálható hiba', async () => {
    const s = seq([
      () => new Response('{"error":"Query timed out"}', { status: 200 }),
      () => new Response('{"data":[]}', { status: 200 }),
    ]);
    await expect(fetchJsonWithRetry('https://x/api', { config: cfg, fetchImpl: s.fetchImpl, sleepImpl: async () => {} })).resolves.toEqual({ data: [] });
  });

  it('X-RateLimit-Reset fejléc értelmezése', () => {
    expect(parseRetryAfterMs(new Headers({ 'X-RateLimit-Reset': '3' }))).toBe(3000);
    expect(parseRetryAfterMs(new Headers())).toBeUndefined();
  });
});
