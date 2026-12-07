/**
 * Forrás-adapterek: URL-építés és a nyers válasz kibontása.
 * Mindkét API (Arctic Shift, PullPush) Pushshift-szerű: { "data": [ ...elemek ] }.
 * A paraméternevek a config.ts ParamMap-jéből jönnek, így env-ből átírhatók.
 */
import type { SourceConfig } from './config';
import type { ItemType } from './types';

export interface PageQuery {
  itemType: ItemType;
  author: string;
  subreddit?: string;
  keyword?: string;
  /** epoch mp */
  after?: number;
  /** epoch mp */
  before?: number;
  sort: 'asc' | 'desc';
  limit: number;
}

export type RawItem = Record<string, unknown>;

/** Az adott forráshoz tartozó kérés-URL összeállítása. */
export function buildSourceUrl(src: SourceConfig, q: PageQuery): string {
  const path = q.itemType === 'post' ? src.postsPath : src.commentsPath;
  // String-összefűzés (nem new URL(path, base)), hogy a baseUrl saját útvonala is megmaradjon.
  const url = new URL(`${src.baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`);
  const p = src.params;

  const set = (name: string, value: string | number | undefined) => {
    if (!name || value === undefined || value === '') return; // üres paraméternév = kikapcsolva
    url.searchParams.set(name, String(value));
  };

  set(p.author, q.author);
  set(p.subreddit, q.subreddit);
  set(p.after, q.after !== undefined ? Math.floor(q.after) : undefined);
  set(p.before, q.before !== undefined ? Math.floor(q.before) : undefined);
  set(p.limit, Math.max(1, Math.min(q.limit, src.pageSize)));
  set(p.sort, q.sort);
  if (q.keyword) set(q.itemType === 'post' ? p.postKeyword : p.commentKeyword, q.keyword);
  for (const [k, v] of Object.entries(src.extraParams)) set(k, v);

  return url.toString();
}

/** A válaszból kiveszi az elemlistát. null = váratlan formátum. */
export function extractRawItems(json: unknown): RawItem[] | null {
  const isObj = (x: unknown): x is RawItem => !!x && typeof x === 'object' && !Array.isArray(x);
  if (isObj(json) && Array.isArray(json.data)) return json.data.filter(isObj);
  if (Array.isArray(json)) return json.filter(isObj);
  return null;
}
