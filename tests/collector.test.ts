import { afterEach, describe, expect, it } from 'vitest';
import { collect, type CollectorDeps } from '@/lib/collector';
import { getConfig, type AppConfig } from '@/lib/config';
import { decodeCursor } from '@/lib/cursor';
import { ApiError } from '@/lib/http';
import type { FetchParams, FetchSummary, RedditRecord, StreamEvent } from '@/lib/types';

// ---------------------------------------------------------------------------
// Hamis archívum-API: after/before kizáró, sort asc|desc, limit/size, author, q/query/body
// ---------------------------------------------------------------------------
interface FakeItem { id: string; created_utc: number; author: string; subreddit: string; title?: string; selftext?: string; body?: string }

function makeItems(n: number, tsOf: (i: number) => number, prefix = 'i'): FakeItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    created_utc: tsOf(i),
    author: 'tester',
    subreddit: i % 2 ? 'odd' : 'even',
    title: `title ${i}`,
    selftext: i % 10 === 0 ? 'magic word' : 'text',
    body: i % 10 === 0 ? 'magic word' : 'text',
  }));
}

type Behaviour = (url: URL, callNo: number) => 'ok' | 'error500' | 'empty' | 'keywordError';

function fakeApi(data: FakeItem[], behaviour: Record<string, Behaviour> = {}) {
  const calls: string[] = [];
  const perHost: Record<string, number> = {};
  const fetchJson: CollectorDeps['fetchJson'] = async (raw) => {
    const url = new URL(raw);
    calls.push(raw);
    const host = url.hostname.includes('arctic') ? 'arctic' : 'pullpush';
    perHost[host] = (perHost[host] ?? 0) + 1;
    const b = behaviour[host]?.(url, perHost[host]) ?? 'ok';
    if (b === 'error500') throw new ApiError('Szerverhiba (HTTP 500)', 500, true);
    if (b === 'empty') return { data: [] };
    const kw = url.searchParams.get('query') ?? url.searchParams.get('body') ?? url.searchParams.get('q');
    if (b === 'keywordError' && kw) throw new ApiError('HTTP 422: body search not supported for this user', 422, false);

    const sort = url.searchParams.get('sort') ?? 'desc';
    const limit = Number(url.searchParams.get('limit') ?? url.searchParams.get('size') ?? 25);
    const after = url.searchParams.get('after');
    const before = url.searchParams.get('before');
    let rows = data.filter((d) => d.author === url.searchParams.get('author'));
    if (after) rows = rows.filter((d) => d.created_utc > Number(after));
    if (before) rows = rows.filter((d) => d.created_utc < Number(before));
    if (kw) rows = rows.filter((d) => `${d.title} ${d.selftext}`.includes(kw));
    rows = [...rows].sort((x, y) => (sort === 'asc' ? x.created_utc - y.created_utc : y.created_utc - x.created_utc) || x.id.localeCompare(y.id));
    return { data: rows.slice(0, limit) };
  };
  return { fetchJson, calls };
}

function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  return { ...getConfig(), requestDelayMs: 0, timeBudgetMs: 1_000_000, ...over };
}

const baseParams: FetchParams = { username: 'tester', includePosts: true, includeComments: false, maxItems: 1000, order: 'newest' };

async function run(params: Partial<FetchParams>, opts: { fetchJson: CollectorDeps['fetchJson']; config?: AppConfig; now?: () => number; signal?: AbortSignal; cursor?: ReturnType<typeof decodeCursor> }) {
  const events: StreamEvent[] = [];
  for await (const ev of collect({ ...baseParams, ...params }, {
    config: opts.config ?? testConfig(),
    signal: opts.signal,
    cursor: opts.cursor,
    deps: { fetchJson: opts.fetchJson, sleep: async () => {}, now: opts.now ?? Date.now },
  })) events.push(ev);
  const items = events.flatMap((e) => (e.event === 'items' ? e.items : []));
  const summary = (events.find((e) => e.event === 'done') as { summary: FetchSummary }).summary;
  return { events, items, summary };
}

const ids = (items: RedditRecord[]) => items.map((i) => i.id);
const unique = (arr: string[]) => new Set(arr).size === arr.length;

afterEach(() => {
  delete process.env.KEYWORD_MODE;
});

describe('collector', () => {
  it('lapoz, és azonos másodpercű elemeknél sem veszít/duplikál (newest)', async () => {
    const data = makeItems(250, (i) => 1_000 + Math.floor(i / 3)); // 3 elem / másodperc
    const api = fakeApi(data);
    const { items, summary } = await run({}, api);
    expect(items).toHaveLength(250);
    expect(unique(ids(items))).toBe(true);
    expect(summary.partial).toBe(false);
    expect(summary.sourcesUsed).toEqual(['arctic_shift']);
    expect(api.calls.length).toBeGreaterThanOrEqual(3);
    expect(api.calls[0]).toContain('sort=desc');
  });

  it('oldest irányban is lapoz', async () => {
    const data = makeItems(230, (i) => 5_000 + Math.floor(i / 2));
    const api = fakeApi(data);
    const { items } = await run({ order: 'oldest' }, api);
    expect(items).toHaveLength(230);
    expect(unique(ids(items))).toBe(true);
    expect(api.calls[0]).toContain('sort=asc');
  });

  it('maxItems-nél megáll, és a legújabbakat adja', async () => {
    const data = makeItems(250, (i) => 1_000 + i);
    const { items, summary } = await run({ maxItems: 120 }, fakeApi(data));
    expect(items).toHaveLength(120);
    expect(Math.min(...items.map((i) => Date.parse(i.created_utc) / 1000))).toBe(1_000 + 130);
    expect(summary.warnings.some((w) => w.code === 'max_items_reached')).toBe(true);
  });

  it('>100 elem ugyanabban a másodpercben: nem ragad be (végtelen ciklus elleni védelem)', async () => {
    const data = [...makeItems(150, () => 2_000, 'same'), ...makeItems(50, (i) => 1_000 + i, 'old')];
    const { items } = await run({}, fakeApi(data));
    expect(unique(ids(items))).toBe(true);
    expect(items.some((i) => i.id.startsWith('old'))).toBe(true); // továbbjutott a határon
  });

  it('fallback: ha az Arctic Shift hibázik, PullPush-ra vált', async () => {
    const data = makeItems(150, (i) => 1_000 + i);
    const api = fakeApi(data, { arctic: () => 'error500' });
    const { items, summary } = await run({}, api);
    expect(items).toHaveLength(150);
    expect(items.every((i) => i.source_api === 'pullpush')).toBe(true);
    expect(summary.partial).toBe(false);
    expect(summary.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['api_error', 'fallback_used']));
    expect(api.calls.some((c) => c.includes('size=100') && c.includes('sort_type=created_utc'))).toBe(true);
  });

  it('fallback: ha az elsődleges forrás üres, a másikat is megnézi', async () => {
    const data = makeItems(40, (i) => 1_000 + i);
    const { items, summary } = await run({}, fakeApi(data, { arctic: () => 'empty' }));
    expect(items).toHaveLength(40);
    expect(summary.sourcesUsed).toContain('pullpush');
  });

  it('lapozás közbeni hiba után a másik forrás ugyanonnan folytatja, duplikáció nélkül', async () => {
    const data = makeItems(300, (i) => 1_000 + Math.floor(i / 2));
    const { items, summary } = await run({}, fakeApi(data, { arctic: (_u, n) => (n >= 2 ? 'error500' : 'ok') }));
    expect(items).toHaveLength(300);
    expect(unique(ids(items))).toBe(true);
    expect(new Set(items.map((i) => i.source_api))).toEqual(new Set(['arctic_shift', 'pullpush']));
    expect(summary.partial).toBe(false);
  });

  it('ha minden forrás hibázik: részleges eredmény, hibaüzenettel', async () => {
    const data = makeItems(300, (i) => 1_000 + i);
    const { items, summary } = await run({}, fakeApi(data, { arctic: (_u, n) => (n >= 2 ? 'error500' : 'ok'), pullpush: () => 'error500' }));
    expect(items).toHaveLength(100);
    expect(summary.partial).toBe(true);
    expect(summary.warnings.some((w) => w.level === 'error')).toBe(true);
  });

  it('nincs adat: üres lista, üzenettel, nem részleges', async () => {
    const { items, summary } = await run({ username: 'nobody' }, fakeApi(makeItems(10, (i) => i)));
    expect(items).toHaveLength(0);
    expect(summary.partial).toBe(false);
    expect(summary.message).toMatch(/Nincs találat/);
  });

  it('időkeret: nextCursor-ral folytatható, összesítve hiánytalan és duplikációmentes', async () => {
    const data = [...makeItems(250, (i) => 1_000 + Math.floor(i / 3))];
    const commentsApi = fakeApi(data);
    let t = 0;
    const now = () => (t += 10); // minden hívás 10 ms-t "telik"
    const cfg = testConfig({ timeBudgetMs: 25 });
    const all: RedditRecord[] = [];
    let cursor: ReturnType<typeof decodeCursor> = null;
    let rounds = 0;
    do {
      t = 0;
      const r = await run({ includeComments: true }, { ...commentsApi, config: cfg, now, cursor });
      all.push(...r.items);
      cursor = r.summary.nextCursor ? decodeCursor(r.summary.nextCursor) : null;
      rounds++;
    } while (cursor && rounds < 50);
    expect(rounds).toBeGreaterThan(1);
    expect(all.filter((i) => i.type === 'post')).toHaveLength(250);
    expect(all.filter((i) => i.type === 'comment')).toHaveLength(250);
    expect(unique(all.map((i) => `${i.type}:${i.id}`))).toBe(true);
  });

  it('megszakítás: aborted figyelmeztetés, részleges', async () => {
    const ctrl = new AbortController();
    const data = makeItems(500, (i) => 1_000 + i);
    const api = fakeApi(data);
    const fetchJson: CollectorDeps['fetchJson'] = async (u, o) => {
      const res = await api.fetchJson(u, o);
      ctrl.abort();
      return res;
    };
    const { items, summary } = await run({}, { fetchJson, signal: ctrl.signal });
    expect(items.length).toBe(100);
    expect(summary.partial).toBe(true);
    expect(summary.warnings.some((w) => w.code === 'aborted')).toBe(true);
  });

  it('kulcsszó: az API-nak megy; ha az API elutasítja, helyi szűrésre vált', async () => {
    const data = makeItems(200, (i) => 1_000 + i);
    const ok = await run({ keyword: 'magic' }, fakeApi(data));
    expect(ok.items).toHaveLength(20);

    const fallback = await run({ keyword: 'magic' }, fakeApi(data, { arctic: () => 'keywordError', pullpush: () => 'keywordError' }));
    expect(fallback.items).toHaveLength(20);
    expect(fallback.items.every((i) => i.body.includes('magic'))).toBe(true);
    expect(fallback.summary.warnings.some((w) => w.code === 'keyword_fallback')).toBe(true);
  });

  it('subreddit-szűrő az API-nak is és helyben is érvényesül', async () => {
    const data = makeItems(100, (i) => 1_000 + i);
    const api = fakeApi(data);
    const { items } = await run({ subreddit: 'odd' }, api);
    expect(api.calls[0]).toContain('subreddit=odd');
    // a hamis API nem szűr subredditre → a helyi szűrő végzi
    expect(items).toHaveLength(50);
  });
});
