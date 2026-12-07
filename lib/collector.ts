/**
 * Az adatgyűjtés magja: lapozás, deduplikálás, fallback, rate-limit kezelés, időkeret.
 *
 * Async generátor, amely StreamEvent-eket ad vissza — az API route ezeket NDJSON-ként
 * streameli (élő progress a UI-nak), vagy összegyűjti egyetlen JSON-válaszba.
 *
 * Lapozási stratégia (mindkét API-n működik, mert csak after/before/sort/limit kell hozzá):
 *  - order=newest: sort=desc, a következő oldal before = (az oldal legrégebbi created_utc-je + 1)
 *  - order=oldest: sort=asc,  a következő oldal after  = (az oldal legújabb created_utc-je − 1)
 *  A ±1 mp átfedés miatt az azonos másodpercben létrejött elemek sem vesznek el;
 *  az átfedésből adódó duplikátumokat id alapján szűrjük. Ha egy oldal csak már látott
 *  elemet hoz (pl. >100 elem ugyanabban a másodpercben), a határt szigorúan továbbléptetjük.
 *
 * Fallback: ha az aktuális forrás a retry-ok után is hibázik, vagy az első oldala üres,
 * átváltunk a következő forrásra (config.sourceOrder) ugyanarról a lapozási pontról.
 */
import type { AppConfig } from './config';
import { getConfig } from './config';
import type { CollectorCursor, TypeCursor } from './cursor';
import { encodeCursor, newTypeCursor } from './cursor';
import type { RetryInfo } from './http';
import { AbortError, ApiError, fetchJsonWithRetry, sleep } from './http';
import { normalizeItem } from './normalize';
import { buildSourceUrl, extractRawItems } from './sources';
import type { FetchParams, FetchWarning, ItemType, RedditRecord, SourceApi, StreamEvent } from './types';

export interface CollectorDeps {
  fetchJson: (url: string, opts: { signal?: AbortSignal; onRetry?: (i: RetryInfo) => void }) => Promise<unknown>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
}

export interface CollectOptions {
  signal?: AbortSignal;
  cursor?: CollectorCursor | null;
  config?: AppConfig;
  /** Teszteléshez: hálózat, várakozás és óra kicserélhető */
  deps?: Partial<CollectorDeps>;
}

const TYPE_LABEL: Record<ItemType, string> = { post: 'posztok', comment: 'kommentek' };
const CURSOR_KEY: Record<ItemType, 'posts' | 'comments'> = { post: 'posts', comment: 'comments' };

function tsOf(r: RedditRecord): number {
  return Math.floor(Date.parse(r.created_utc) / 1000);
}

/** Helyi szűrők: dátumtartomány, subreddit, és (local módban) kulcsszó. */
function matchesLocalFilters(r: RedditRecord, params: FetchParams, localKeyword: boolean): boolean {
  const ts = tsOf(r);
  if (params.after !== undefined && ts < params.after) return false;
  if (params.before !== undefined && ts >= params.before) return false;
  if (params.subreddit && r.subreddit.toLowerCase() !== params.subreddit.toLowerCase()) return false;
  if (localKeyword && params.keyword) {
    const haystack = `${r.title}\n${r.body}`.toLowerCase();
    // Minden szónak szerepelnie kell (egyszerű AND-keresés, idézőjelek nélkül)
    const words = params.keyword.toLowerCase().replace(/"/g, ' ').split(/\s+/).filter(Boolean);
    if (!words.every((w) => haystack.includes(w))) return false;
  }
  return true;
}

export async function* collect(params: FetchParams, options: CollectOptions = {}): AsyncGenerator<StreamEvent> {
  const cfg = options.config ?? getConfig();
  const deps: CollectorDeps = {
    fetchJson: (url, o) => fetchJsonWithRetry(url, { ...o, config: cfg }),
    sleep,
    now: Date.now,
    ...options.deps,
  };
  const signal = options.signal;
  const startedAt = deps.now();
  const retrievedAt = new Date(startedAt).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const sources = cfg.sourceOrder.map((id) => cfg.sources[id]);

  const warnings: FetchWarning[] = [];
  const sourcesUsed = new Set<SourceApi>();
  const counts: Record<ItemType, number> = { post: 0, comment: 0 };
  let partial = false;
  let aborted = false;
  let budgetHit = false;
  let requestCount = 0;

  const warn = (w: FetchWarning): StreamEvent => {
    warnings.push(w);
    if (w.level !== 'info') partial = partial || w.level === 'error';
    return { event: 'warning', warning: w };
  };

  // A gyűjtendő típusok és állapotuk (kurzorból folytatva vagy frissen)
  const types: ItemType[] = [];
  if (params.includePosts) types.push('post');
  if (params.includeComments) types.push('comment');

  const states = new Map<ItemType, TypeCursor>();
  for (const t of types) {
    if (options.cursor) {
      const c = options.cursor[CURSOR_KEY[t]];
      if (c && !c.done) states.set(t, structuredClone(c));
    } else {
      states.set(t, newTypeCursor());
    }
  }
  // id → created_utc (mp), típusonként: deduplikációhoz és a határ-id-k mentéséhez
  const seenByType = new Map<ItemType, Map<string, number>>();

  outer: for (const itemType of types) {
    const st = states.get(itemType);
    if (!st) continue; // korábbi chunkban már befejeződött
    const label = TYPE_LABEL[itemType];
    const seen = new Map<string, number>(st.edgeIds.map((id) => [id, st.edge ?? 0]));
    seenByType.set(itemType, seen);
    let stuck = 0;

    while (!st.done && st.fetched < params.maxItems) {
      if (signal?.aborted) {
        aborted = true;
        break outer;
      }
      if (deps.now() - startedAt > cfg.timeBudgetMs) {
        budgetHit = true;
        break outer;
      }
      if (st.pages >= cfg.maxScanPages) {
        yield warn({
          code: 'scan_limit',
          level: 'warning',
          itemType,
          message: `${label}: elértük a lapozási korlátot (${cfg.maxScanPages} oldal), a gyűjtés leállt.`,
        });
        partial = true;
        st.done = true;
        break;
      }

      // Udvarias késleltetés a kérések között (rate limit megelőzése)
      if (requestCount > 0) {
        try {
          await deps.sleep(cfg.requestDelayMs, signal);
        } catch {
          aborted = true;
          break outer;
        }
      }

      const src = sources[st.sourceIdx];
      const newest = params.order === 'newest';
      const useApiKeyword = !!params.keyword && cfg.keywordMode === 'api' && !st.localKeyword;
      const apiAfter = params.after !== undefined ? params.after - 1 : undefined; // API-k after-je lehet kizáró
      const query = {
        itemType,
        author: params.username,
        subreddit: params.subreddit,
        keyword: useApiKeyword ? params.keyword : undefined,
        sort: (newest ? 'desc' : 'asc') as 'asc' | 'desc',
        limit: src.pageSize,
        after: !newest && st.edge !== undefined ? Math.max(st.edge - 1, apiAfter ?? -Infinity) : apiAfter,
        before: newest && st.edge !== undefined ? Math.min(st.edge + 1, params.before ?? Infinity) : params.before,
      };
      const url = buildSourceUrl(src, query);

      yield {
        event: 'progress',
        itemType,
        source: src.id,
        fetched: st.fetched,
        message: `${src.label}: ${label}, ${st.pages + 1}. oldal lekérése… (eddig ${st.fetched})`,
      };

      const retries: RetryInfo[] = [];
      let json: unknown;
      let failure: ApiError | null = null;
      requestCount++;
      try {
        json = await deps.fetchJson(url, { signal, onRetry: (i) => retries.push(i) });
      } catch (err) {
        if (err instanceof AbortError || signal?.aborted) {
          aborted = true;
          break outer;
        }
        failure = err instanceof ApiError ? err : new ApiError(String(err), null, false);
      }

      if (retries.length > 0) {
        const rl = retries.some((r) => r.rateLimited);
        yield warn({
          code: rl ? 'rate_limited' : 'retried',
          level: 'info',
          itemType,
          source: src.id,
          message: `${src.label}: ${rl ? 'rate limit' : 'átmeneti hiba'} — ${retries.length} újrapróbálkozás (${retries[retries.length - 1].reason}).`,
        });
      }

      let rawItems = failure ? null : extractRawItems(json);
      if (!failure && rawItems === null) {
        failure = new ApiError('Váratlan válaszformátum (hiányzik a "data" tömb)', null, false);
      }

      // --- Hiba: fallback a következő forrásra, vagy részleges lezárás ---
      if (failure || rawItems === null) {
        const msg = failure?.message ?? 'Ismeretlen hiba';
        yield warn({
          code: failure?.rateLimited ? 'rate_limited' : 'api_error',
          level: 'warning',
          itemType,
          source: src.id,
          message: `${src.label} (${label}): ${msg}`,
        });
        if (st.sourceIdx + 1 < sources.length) {
          st.sourceIdx++;
          yield warn({
            code: 'fallback_used',
            level: 'info',
            itemType,
            source: sources[st.sourceIdx].id,
            message: `${label}: átváltás erre a forrásra: ${sources[st.sourceIdx].label}.`,
          });
          continue;
        }
        // Minden forrás elbukott. Ha kulcsszóval kerestünk az API-ban, próbáljuk helyi szűréssel.
        if (useApiKeyword && st.fetched === 0) {
          st.localKeyword = true;
          st.sourceIdx = 0;
          yield warn({
            code: 'keyword_fallback',
            level: 'info',
            itemType,
            message: `${label}: az API-oldali kulcsszavas keresés nem sikerült, helyi szűrésre váltok (lassabb).`,
          });
          continue;
        }
        yield warn({
          code: failure?.rateLimited ? 'rate_limited' : 'api_error',
          level: 'error',
          itemType,
          message: `${label}: egyik forrás sem elérhető — az adatok részlegesek (${st.fetched} elem).`,
        });
        st.done = true;
        break;
      }

      sourcesUsed.add(src.id);
      st.pages++;

      // --- Üres oldal: vége, vagy (ha az első oldal üres) próbáljuk a másik forrást ---
      if (rawItems.length === 0) {
        if (st.fetched === 0 && st.edge === undefined && !st.triedEmptyFallback && st.sourceIdx + 1 < sources.length) {
          st.triedEmptyFallback = true;
          st.sourceIdx++;
          yield warn({
            code: 'fallback_used',
            level: 'info',
            itemType,
            source: sources[st.sourceIdx].id,
            message: `${src.label}: nincs találat (${label}), ellenőrzés itt is: ${sources[st.sourceIdx].label}.`,
          });
          continue;
        }
        st.done = true;
        break;
      }

      const records = rawItems
        .map((raw) => normalizeItem(raw, itemType, src.id, retrievedAt))
        .filter((r): r is RedditRecord => r !== null)
        // A lapozási irány szerinti sorrend (az API-nak is így kellene adnia, de biztosra megyünk)
        .sort((a, b) => (newest ? tsOf(b) - tsOf(a) : tsOf(a) - tsOf(b)));

      if (records.length === 0) {
        yield warn({
          code: 'api_error',
          level: 'warning',
          itemType,
          source: src.id,
          message: `${src.label}: a válasz elemei nem értelmezhetők (hiányzó id/created_utc), lapozás leállítva.`,
        });
        partial = true;
        st.done = true;
        break;
      }

      const pageEdge = newest ? tsOf(records[records.length - 1]) : tsOf(records[0]);
      const unseen = records.filter((r) => !seen.has(r.id));
      for (const r of records) seen.set(r.id, tsOf(r));

      if (unseen.length === 0) {
        // Nincs új elem: a határt szigorúan túllépjük, hogy ne ragadjunk be.
        stuck++;
        if (stuck > 3) {
          yield warn({
            code: 'pagination_stuck',
            level: 'warning',
            itemType,
            source: src.id,
            message: `${label}: a lapozás nem halad előre, leállítva.`,
          });
          partial = true;
          st.done = true;
          break;
        }
        st.edge = newest ? pageEdge - 1 : pageEdge + 1;
        continue;
      }
      stuck = 0;
      st.edge = pageEdge;

      const fresh = unseen.filter((r) => matchesLocalFilters(r, params, st.localKeyword));
      const take = fresh.slice(0, params.maxItems - st.fetched);
      st.fetched += take.length;
      counts[itemType] += take.length;
      if (take.length > 0) yield { event: 'items', items: take };

      if (st.fetched >= params.maxItems) {
        st.done = true;
        yield warn({
          code: 'max_items_reached',
          level: 'info',
          itemType,
          message: `${label}: elértük a beállított maximumot (${params.maxItems}); lehet, hogy van még régebbi/újabb elem.`,
        });
      }
    }
  }

  // --- Folytatási kurzor, ha az időkeret elfogyott ---
  let nextCursor: string | undefined;
  if (budgetHit && !aborted) {
    const c: CollectorCursor = { v: 1 };
    for (const t of types) {
      const st = states.get(t);
      if (!st || st.done) continue;
      const seen = seenByType.get(t);
      const edgeIds = seen && st.edge !== undefined ? [...seen].filter(([, ts]) => ts === st.edge).map(([id]) => id) : st.edgeIds;
      c[CURSOR_KEY[t]] = { ...st, edgeIds: edgeIds.slice(0, 1000) };
    }
    if (c.posts || c.comments) nextCursor = encodeCursor(c);
  }

  if (aborted) {
    partial = true;
    warnings.push({ code: 'aborted', level: 'warning', message: 'A gyűjtést megszakították; az eddig letöltött adatok megmaradtak.' });
  }

  const total = counts.post + counts.comment;
  let message: string;
  if (aborted) message = `Megszakítva. ${total} elem letöltve.`;
  else if (nextCursor) message = `Időkeret elérve (${total} elem ebben a részben) — folytatás a nextCursor paraméterrel.`;
  else if (total === 0 && !options.cursor) message = 'Nincs találat a megadott feltételekkel (vagy a felhasználó nem szerepel az archívumokban).';
  else message = `Kész: ${counts.post} poszt, ${counts.comment} komment.${partial ? ' Figyelem: az adatok részlegesek lehetnek.' : ''}`;

  yield {
    event: 'done',
    summary: {
      posts: counts.post,
      comments: counts.comment,
      total,
      partial: partial || !!nextCursor,
      nextCursor,
      message,
      warnings,
      sourcesUsed: [...sourcesUsed],
    },
  };
}
