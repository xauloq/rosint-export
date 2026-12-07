/**
 * Folytatási kurzor: ha egy /api/fetch hívás időkerete (TIME_BUDGET_MS) elfogy, a szerver
 * visszaadja a lapozás állapotát base64url-JSON formában, és a kliens ugyanazokkal a
 * paraméterekkel + ?cursor=... folytatja. Így a Vercel függvény-időkorlátja sem gond.
 * A kurzor nem tartalmaz letöltött adatot, csak lapozási állapotot.
 */

export interface TypeCursor {
  /** Index a config.sourceOrder tömbben (0 = elsődleges forrás) */
  sourceIdx: number;
  /** Az utolsó feldolgozott oldal szélső created_utc értéke (epoch mp) */
  edge?: number;
  /** Eddig visszaadott elemek száma ebből a típusból */
  fetched: number;
  /** Lekért oldalak száma */
  pages: number;
  done: boolean;
  /** Üres első oldal miatt már kipróbáltuk a fallback forrást */
  triedEmptyFallback: boolean;
  /** A kulcsszót helyben szűrjük (mert az API-oldali keresés elbukott) */
  localKeyword: boolean;
  /** A határmásodpercben (edge) már látott id-k — duplikáció ellen chunkok között */
  edgeIds: string[];
}

export interface CollectorCursor {
  v: 1;
  posts?: TypeCursor;
  comments?: TypeCursor;
}

export function newTypeCursor(): TypeCursor {
  return { sourceIdx: 0, fetched: 0, pages: 0, done: false, triedEmptyFallback: false, localKeyword: false, edgeIds: [] };
}

export function encodeCursor(c: CollectorCursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

function isTypeCursor(x: unknown): x is TypeCursor {
  if (!x || typeof x !== 'object') return false;
  const t = x as Record<string, unknown>;
  const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  return (
    isInt(t.sourceIdx) &&
    isInt(t.fetched) &&
    isInt(t.pages) &&
    (t.edge === undefined || (typeof t.edge === 'number' && Number.isFinite(t.edge))) &&
    typeof t.done === 'boolean' &&
    typeof t.triedEmptyFallback === 'boolean' &&
    typeof t.localKeyword === 'boolean' &&
    Array.isArray(t.edgeIds) &&
    t.edgeIds.length <= 1000 &&
    t.edgeIds.every((id) => typeof id === 'string' && id.length <= 40)
  );
}

/** Dekódolás + validálás. Érvénytelen kurzornál null. */
export function decodeCursor(s: string): CollectorCursor | null {
  if (s.length > 50_000) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const c = parsed as Record<string, unknown>;
    if (c.v !== 1) return null;
    if (c.posts !== undefined && !isTypeCursor(c.posts)) return null;
    if (c.comments !== undefined && !isTypeCursor(c.comments)) return null;
    return { v: 1, posts: c.posts as TypeCursor | undefined, comments: c.comments as TypeCursor | undefined };
  } catch {
    return null;
  }
}
