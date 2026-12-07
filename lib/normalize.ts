/**
 * A két API nyers elemeinek egységes RedditRecord sémára alakítása.
 * Mindkét forrás a Reddit eredeti mezőneveit használja (selftext, body, created_utc, ...),
 * de a típusok eltérhetnek (pl. created_utc lehet szám, float, string, ms vagy ISO).
 */
import type { ItemType, RedditRecord, SourceApi } from './types';
import type { RawItem } from './sources';

const REDDIT_BASE = 'https://www.reddit.com';

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'string' ? v : String(v);
}

/** created_utc → epoch másodperc. Elfogad: szám (mp vagy ms), numerikus string, ISO string. */
export function toEpochSeconds(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return Math.floor(v > 1e12 ? v / 1000 : v);
  }
  if (typeof v === 'string' && v.trim() !== '') {
    const t = v.trim();
    if (/^\d+(\.\d+)?$/.test(t)) return toEpochSeconds(Number(t));
    const parsed = Date.parse(t);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
}

/** Epoch mp → ISO 8601 UTC, ezredmásodpercek nélkül. */
export function epochToIso(sec: number): string {
  return new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
}

function toScore(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}

function stripPrefix(id: string): string {
  return id.replace(/^t[1-6]_/, '');
}

/** Teljes reddit.com URL a permalinkből, vagy ha nincs, az azonosítókból rekonstruálva. */
function buildPermalink(raw: RawItem, type: ItemType, id: string, subreddit: string): string {
  const p = str(raw.permalink).trim();
  if (p) {
    if (/^https?:\/\//i.test(p)) return p;
    return REDDIT_BASE + (p.startsWith('/') ? p : `/${p}`);
  }
  if (!subreddit) return '';
  if (type === 'post') return `${REDDIT_BASE}/r/${subreddit}/comments/${id}/`;
  const linkId = stripPrefix(str(raw.link_id));
  return linkId ? `${REDDIT_BASE}/r/${subreddit}/comments/${linkId}/_/${id}/` : '';
}

/**
 * Törölt/eltávolított tartalom jelölése.
 * - Ha a szöveg már "[deleted]" vagy "[removed]", változatlanul hagyjuk.
 * - Ha a szöveg üres, de a moderációs mezők törlést jeleznek, kitesszük a jelölést.
 * - Link-posztoknál az üres selftext normális, azt üresen hagyjuk.
 */
function normalizeBody(raw: RawItem, type: ItemType): string {
  const text = str(type === 'post' ? raw.selftext : raw.body);
  const trimmed = text.trim();
  if (trimmed === '[deleted]' || trimmed === '[removed]') return trimmed;
  if (trimmed === '') {
    const cat = str(raw.removed_by_category).toLowerCase();
    if (cat === 'deleted' || cat === 'author') return '[deleted]';
    if (cat) return '[removed]';
  }
  return text;
}

export function normalizeItem(
  raw: RawItem,
  type: ItemType,
  source: SourceApi,
  retrievedAt: string,
): RedditRecord | null {
  const id = stripPrefix(str(raw.id).trim());
  if (!id) return null;
  const createdSec = toEpochSeconds(raw.created_utc ?? raw.created);
  if (createdSec === null) return null;

  const subreddit = str(raw.subreddit).trim();
  return {
    id,
    type,
    author: str(raw.author),
    subreddit,
    created_utc: epochToIso(createdSec),
    title: type === 'post' ? str(raw.title) : '',
    body: normalizeBody(raw, type),
    url: type === 'post' ? str(raw.url) : '',
    permalink: buildPermalink(raw, type, id, subreddit),
    score: toScore(raw.score),
    parent_id: type === 'comment' ? str(raw.parent_id) : '',
    source_api: source,
    retrieved_at: retrievedAt,
  };
}

/** Rendezés created_utc szerint növekvő sorrendben (egyezésnél típus, majd id szerint, stabilan). */
export function sortByCreatedAsc(records: RedditRecord[]): RedditRecord[] {
  return [...records].sort((a, b) => {
    if (a.created_utc !== b.created_utc) return a.created_utc < b.created_utc ? -1 : 1;
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Deduplikáció típus+id alapján (a posztok és kommentek id-tere elvileg külön van). */
export function dedupeRecords(records: RedditRecord[]): RedditRecord[] {
  const map = new Map<string, RedditRecord>();
  for (const r of records) {
    const key = `${r.type}:${r.id}`;
    if (!map.has(key)) map.set(key, r);
  }
  return [...map.values()];
}
