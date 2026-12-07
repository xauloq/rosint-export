/**
 * Közös típusok — a szerver (API route, collector) és a kliens (UI) is ezeket használja.
 */

export type ItemType = 'post' | 'comment';
export type SourceApi = 'arctic_shift' | 'pullpush';

/** Gyűjtési sorrend: a legújabb vagy a legrégebbi elemektől kezdve (maxItems ehhez képest vág). */
export type FetchOrder = 'newest' | 'oldest';

/** Az egységes belső séma — ez kerül a JSON-válaszba és a CSV-be is. */
export interface RedditRecord {
  id: string;
  type: ItemType;
  author: string;
  subreddit: string;
  /** ISO 8601, UTC (pl. 2024-05-01T12:34:56Z) */
  created_utc: string;
  title: string;
  body: string;
  url: string;
  permalink: string;
  score: number | null;
  parent_id: string;
  source_api: SourceApi;
  /** ISO 8601, UTC — mikor kértük le az adatot */
  retrieved_at: string;
}

/** Validált lekérési paraméterek (a dátumok epoch másodpercben). */
export interface FetchParams {
  username: string;
  includePosts: boolean;
  includeComments: boolean;
  /** created_utc >= after (epoch mp) */
  after?: number;
  /** created_utc < before (epoch mp) */
  before?: number;
  /** Típusonkénti maximum (posztok és kommentek külön-külön) */
  maxItems: number;
  subreddit?: string;
  keyword?: string;
  order: FetchOrder;
}

export type WarningCode =
  | 'api_error'
  | 'rate_limited'
  | 'retried'
  | 'fallback_used'
  | 'keyword_fallback'
  | 'scan_limit'
  | 'pagination_stuck'
  | 'max_items_reached'
  | 'aborted';

export interface FetchWarning {
  code: WarningCode;
  /** info = tájékoztató, warning = részleges adatot okozhat, error = egy forrás/típus elbukott */
  level: 'info' | 'warning' | 'error';
  message: string;
  itemType?: ItemType;
  source?: SourceApi;
}

export interface FetchSummary {
  /** Az adott hívásban (chunkban) visszaadott elemek száma */
  posts: number;
  comments: number;
  total: number;
  /** true, ha hiba, megszakítás vagy limit miatt hiányozhatnak adatok */
  partial: boolean;
  /** Ha az időkeret elfogyott: ezzel a kurzorral folytatható a gyűjtés (?cursor=...) */
  nextCursor?: string;
  message: string;
  warnings: FetchWarning[];
  sourcesUsed: SourceApi[];
}

/** NDJSON stream eseményei (/api/fetch?stream=1). */
export type StreamEvent =
  | { event: 'progress'; message: string; itemType?: ItemType; fetched?: number; source?: SourceApi }
  | { event: 'items'; items: RedditRecord[] }
  | { event: 'warning'; warning: FetchWarning }
  | { event: 'done'; summary: FetchSummary }
  | { event: 'error'; message: string };
