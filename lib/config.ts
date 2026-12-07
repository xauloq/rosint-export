/**
 * Szerveroldali konfiguráció. Minden végpont, paraméternév és időzítés felülírható
 * környezeti változóval (.env.local vagy Vercel → Project Settings → Environment Variables),
 * így ha az Arctic Shift / PullPush API paraméterei változnak, nem kell kódot módosítani.
 *
 * Ellenőrzött dokumentáció (2026. december):
 *  - Arctic Shift: https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md
 *      posts/comments search: author, subreddit, after, before, limit (1–100 vagy "auto"),
 *      sort (asc|desc, created_utc szerint); posztoknál `query` (cím+szöveg), kommenteknél `body`.
 *  - PullPush: https://pullpush.io (Documentation)
 *      search/submission és search/comment: author, subreddit, after, before (epoch),
 *      size (max 100), sort (asc|desc), sort_type (created_utc|score|num_comments), q.
 */
import type { SourceApi } from './types';
import { MAX_ITEMS_LIMIT } from './limits';

/** A belső (logikai) paraméter → az adott API-ban használt query-paraméter neve.
 *  Üres string = a paramétert nem küldjük el (pl. ha egy API nem támogatja). */
export interface ParamMap {
  author: string;
  subreddit: string;
  after: string;
  before: string;
  limit: string;
  sort: string;
  postKeyword: string;
  commentKeyword: string;
}

export interface SourceConfig {
  id: SourceApi;
  label: string;
  baseUrl: string;
  postsPath: string;
  commentsPath: string;
  /** Egy oldal mérete (mindkét API-nál max. 100) */
  pageSize: number;
  params: ParamMap;
  /** Minden kéréshez hozzáadott fix paraméterek */
  extraParams: Record<string, string>;
}

export type KeywordMode = 'api' | 'local';

export interface AppConfig {
  sources: Record<SourceApi, SourceConfig>;
  /** Melyik forrást próbáljuk először; a következő a fallback. */
  sourceOrder: SourceApi[];
  /** Késleltetés két egymást követő kérés között (ms) */
  requestDelayMs: number;
  /** Újrapróbálkozások száma 429 / 5xx / timeout esetén */
  maxRetries: number;
  /** Exponenciális backoff alapja (ms): base * 2^próbálkozás */
  retryBaseMs: number;
  /** Egy várakozás felső korlátja (ms) */
  retryMaxMs: number;
  /** Egy HTTP-kérés timeoutja (ms) */
  requestTimeoutMs: number;
  /** Egy /api/fetch hívás időkerete (ms). Ha elfogy, a válasz nextCursor-t ad, és a kliens folytatja. */
  timeBudgetMs: number;
  /** maxItems felső korlátja (típusonként) */
  maxItemsLimit: number;
  /** 'api' = a kulcsszót az API-nak küldjük; 'local' = mi szűrünk letöltés után */
  keywordMode: KeywordMode;
  /** Típusonként legfeljebb ennyi oldalt kérünk le (védelem a végtelen lapozás ellen) */
  maxScanPages: number;
  userAgent: string;
}

const DEFAULT_ARCTIC_SHIFT: SourceConfig = {
  id: 'arctic_shift',
  label: 'Arctic Shift',
  baseUrl: 'https://arctic-shift.photon-reddit.com',
  postsPath: '/api/posts/search',
  commentsPath: '/api/comments/search',
  pageSize: 100,
  params: {
    author: 'author',
    subreddit: 'subreddit',
    after: 'after',
    before: 'before',
    limit: 'limit',
    sort: 'sort',
    postKeyword: 'query',
    commentKeyword: 'body',
  },
  extraParams: {},
};

const DEFAULT_PULLPUSH: SourceConfig = {
  id: 'pullpush',
  label: 'PullPush',
  baseUrl: 'https://api.pullpush.io',
  postsPath: '/reddit/search/submission/',
  commentsPath: '/reddit/search/comment/',
  pageSize: 100,
  params: {
    author: 'author',
    subreddit: 'subreddit',
    after: 'after',
    before: 'before',
    limit: 'size',
    sort: 'sort',
    postKeyword: 'q',
    commentKeyword: 'q',
  },
  extraParams: { sort_type: 'created_utc' },
};

// ---------------------------------------------------------------------------
// Env-olvasó segédfüggvények
// ---------------------------------------------------------------------------

function readEnv(name: string): string | undefined {
  // A böngészőben (közvetlen mód) nincs process.env → alapértékek
  const v = typeof process !== 'undefined' && process.env ? process.env[name] : undefined;
  return v !== undefined && v.trim() !== '' ? v.trim() : undefined;
}

function readInt(name: string, def: number, min: number, max: number): number {
  const raw = readEnv(name);
  if (raw === undefined) return def;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) {
    console.warn(`[config] ${name}="${raw}" nem szám, alapérték: ${def}`);
    return def;
  }
  return Math.min(max, Math.max(min, n));
}

function readJsonObject(name: string): Record<string, string> | undefined {
  const raw = readEnv(name);
  if (raw === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) out[k] = String(v ?? '');
      return out;
    }
  } catch {
    /* lent figyelmeztetünk */
  }
  console.warn(`[config] ${name} nem érvényes JSON objektum, figyelmen kívül hagyva`);
  return undefined;
}

/** Egy forrás konfigurációja env-felülírásokkal. Prefix: ARCTIC_SHIFT_ vagy PULLPUSH_ */
function sourceFromEnv(prefix: string, def: SourceConfig): SourceConfig {
  return {
    ...def,
    baseUrl: readEnv(`${prefix}BASE_URL`) ?? def.baseUrl,
    postsPath: readEnv(`${prefix}POSTS_PATH`) ?? def.postsPath,
    commentsPath: readEnv(`${prefix}COMMENTS_PATH`) ?? def.commentsPath,
    pageSize: readInt(`${prefix}PAGE_SIZE`, def.pageSize, 1, 1000),
    params: { ...def.params, ...(readJsonObject(`${prefix}PARAMS`) as Partial<ParamMap> | undefined) },
    extraParams: readJsonObject(`${prefix}EXTRA_PARAMS`) ?? def.extraParams,
  };
}

function readSourceOrder(): SourceApi[] {
  const raw = readEnv('SOURCE_ORDER');
  const valid: SourceApi[] = ['arctic_shift', 'pullpush'];
  if (!raw) return valid;
  const order = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is SourceApi => (valid as string[]).includes(s));
  // Duplikátumok kiszűrése; ha semmi érvényes nem maradt, alapértelmezés.
  const unique = [...new Set(order)];
  return unique.length > 0 ? unique : valid;
}

/**
 * Konfiguráció a közvetlen (böngészőből futó) módhoz: ugyanazok a végpontok és időzítések,
 * de nincs User-Agent fejléc és nincs időkeret (a böngészőben nincs függvény-időkorlát).
 * A böngészőben az env-változók nem érhetők el, ezért itt mindig az alapértékek élnek.
 */
export function getBrowserConfig(): AppConfig {
  return { ...getConfig(), userAgent: '', timeBudgetMs: 6 * 60 * 60 * 1000 };
}

/** A konfigurációt minden híváskor újraolvassuk (olcsó), így a tesztek env-et állíthatnak. */
export function getConfig(): AppConfig {
  const keywordMode = readEnv('KEYWORD_MODE') === 'local' ? 'local' : 'api';
  return {
    sources: {
      arctic_shift: sourceFromEnv('ARCTIC_SHIFT_', DEFAULT_ARCTIC_SHIFT),
      pullpush: sourceFromEnv('PULLPUSH_', DEFAULT_PULLPUSH),
    },
    sourceOrder: readSourceOrder(),
    requestDelayMs: readInt('REQUEST_DELAY_MS', 750, 0, 60_000),
    maxRetries: readInt('MAX_RETRIES', 4, 0, 10),
    retryBaseMs: readInt('RETRY_BASE_MS', 1000, 100, 60_000),
    retryMaxMs: readInt('RETRY_MAX_MS', 20_000, 500, 120_000),
    requestTimeoutMs: readInt('REQUEST_TIMEOUT_MS', 30_000, 1000, 120_000),
    timeBudgetMs: readInt('TIME_BUDGET_MS', 50_000, 5_000, 900_000),
    maxItemsLimit: readInt('MAX_ITEMS_LIMIT', MAX_ITEMS_LIMIT, 1, MAX_ITEMS_LIMIT),
    keywordMode,
    maxScanPages: readInt('MAX_SCAN_PAGES', 200, 1, 10_000),
    userAgent: readEnv('USER_AGENT') ?? 'rosint-csv-exporter/1.0 (public archive export; no auth)',
  };
}
