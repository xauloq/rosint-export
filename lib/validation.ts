/**
 * Bemenet-validálás. A felhasználónév-ellenőrzést a kliens is használja (azonnali visszajelzés),
 * a parseFetchParams pedig az API route-ban fut (400-as hibát ad érvénytelen bemenetre).
 */
import type { FetchOrder, FetchParams } from './types';
import { DEFAULT_MAX_ITEMS, KEYWORD_MAX_LENGTH, MAX_ITEMS_LIMIT, SUBREDDIT_RE, USERNAME_RE } from './limits';

/** "u/name", "/u/name", "@name" → "name" */
export function cleanUsername(input: string): string {
  return input.trim().replace(/^\/?u\//i, '').replace(/^@/, '');
}

export function cleanSubreddit(input: string): string {
  return input.trim().replace(/^\/?r\//i, '');
}

export function isValidUsername(name: string): boolean {
  return USERNAME_RE.test(name);
}

/** Dátum (YYYY-MM-DD vagy epoch mp) → epoch mp. endOfDay=true esetén a nap végét adja (kizáró határ). */
export function parseDateParam(value: string, endOfDay: boolean): number | null {
  const v = value.trim();
  if (/^\d{9,11}$/.test(v)) return Number(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return ms / 1000 + (endOfDay ? 86_400 : 0);
}

function parseBool(v: string | null, def: boolean): boolean {
  if (v === null || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export type ParseResult =
  | { ok: true; params: FetchParams }
  | { ok: false; error: string; field?: string };

/**
 * Query-paraméterek: username, includePosts, includeComments, after, before,
 * maxItems, subreddit, keyword, order (newest|oldest).
 */
export function parseFetchParams(sp: URLSearchParams, maxItemsLimit = MAX_ITEMS_LIMIT): ParseResult {
  const username = cleanUsername(sp.get('username') ?? '');
  if (!isValidUsername(username)) {
    return { ok: false, field: 'username', error: 'Érvénytelen felhasználónév: 3–20 karakter, csak betű, szám, _ és -.' };
  }

  const includePosts = parseBool(sp.get('includePosts'), true);
  const includeComments = parseBool(sp.get('includeComments'), true);
  if (!includePosts && !includeComments) {
    return { ok: false, field: 'include', error: 'Legalább a posztokat vagy a kommenteket be kell jelölni.' };
  }

  let after: number | undefined;
  let before: number | undefined;
  const afterRaw = sp.get('after');
  const beforeRaw = sp.get('before');
  if (afterRaw) {
    const v = parseDateParam(afterRaw, false);
    if (v === null) return { ok: false, field: 'after', error: 'Érvénytelen "after" dátum (YYYY-MM-DD vagy epoch mp).' };
    after = v;
  }
  if (beforeRaw) {
    const v = parseDateParam(beforeRaw, /^\d{4}-\d{2}-\d{2}$/.test(beforeRaw.trim()));
    if (v === null) return { ok: false, field: 'before', error: 'Érvénytelen "before" dátum (YYYY-MM-DD vagy epoch mp).' };
    before = v;
  }
  if (after !== undefined && before !== undefined && after >= before) {
    return { ok: false, field: 'before', error: 'A kezdő dátumnak korábbinak kell lennie, mint a záró dátum.' };
  }

  let maxItems = DEFAULT_MAX_ITEMS;
  const maxRaw = sp.get('maxItems');
  if (maxRaw) {
    const n = Number(maxRaw);
    if (!Number.isInteger(n) || n < 1) {
      return { ok: false, field: 'maxItems', error: 'A maxItems pozitív egész szám legyen.' };
    }
    maxItems = Math.min(n, maxItemsLimit);
  }
  maxItems = Math.min(maxItems, maxItemsLimit);

  let subreddit: string | undefined;
  const subRaw = cleanSubreddit(sp.get('subreddit') ?? '');
  if (subRaw) {
    if (!SUBREDDIT_RE.test(subRaw)) {
      return { ok: false, field: 'subreddit', error: 'Érvénytelen subreddit-név (2–21 karakter, betű/szám/_).' };
    }
    subreddit = subRaw;
  }

  let keyword: string | undefined;
  const kwRaw = (sp.get('keyword') ?? '').trim();
  if (kwRaw) {
    if (kwRaw.length > KEYWORD_MAX_LENGTH) {
      return { ok: false, field: 'keyword', error: `A kulcsszó legfeljebb ${KEYWORD_MAX_LENGTH} karakter lehet.` };
    }
    keyword = kwRaw;
  }

  const orderRaw = sp.get('order');
  const order: FetchOrder = orderRaw === 'oldest' ? 'oldest' : 'newest';

  return { ok: true, params: { username, includePosts, includeComments, after, before, maxItems, subreddit, keyword, order } };
}
