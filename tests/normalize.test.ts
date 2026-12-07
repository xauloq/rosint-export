import { describe, expect, it } from 'vitest';
import { dedupeRecords, normalizeItem, sortByCreatedAsc, toEpochSeconds } from '@/lib/normalize';

const NOW = '2026-12-07T15:00:00Z';

describe('normalize', () => {
  it('Arctic Shift poszt', () => {
    const r = normalizeItem(
      { id: 'p1', author: 'u', subreddit: 'test', created_utc: 1700000000, title: 'Cím', selftext: 'Szöveg', url: 'https://x.y', permalink: '/r/test/comments/p1/cim/', score: 5 },
      'post',
      'arctic_shift',
      NOW,
    );
    expect(r).toEqual({
      id: 'p1', type: 'post', author: 'u', subreddit: 'test', created_utc: '2023-11-14T22:13:20Z',
      title: 'Cím', body: 'Szöveg', url: 'https://x.y', permalink: 'https://www.reddit.com/r/test/comments/p1/cim/',
      score: 5, parent_id: '', source_api: 'arctic_shift', retrieved_at: NOW,
    });
  });

  it('PullPush komment string/float created_utc-vel, permalink nélkül', () => {
    const r = normalizeItem(
      { id: 'c1', author: 'u', subreddit: 'test', created_utc: '1700000000.0', body: 'hi', parent_id: 't1_zz', link_id: 't3_p1', score: '7' },
      'comment',
      'pullpush',
      NOW,
    );
    expect(r?.created_utc).toBe('2023-11-14T22:13:20Z');
    expect(r?.permalink).toBe('https://www.reddit.com/r/test/comments/p1/_/c1/');
    expect(r?.parent_id).toBe('t1_zz');
    expect(r?.score).toBe(7);
    expect(r?.title).toBe('');
    expect(r?.url).toBe('');
  });

  it('törölt/eltávolított tartalom jelölése', () => {
    const del = normalizeItem({ id: 'a', created_utc: 1, body: '[deleted]' }, 'comment', 'pullpush', NOW);
    expect(del?.body).toBe('[deleted]');
    const rem = normalizeItem({ id: 'b', created_utc: 1, selftext: '', removed_by_category: 'moderator' }, 'post', 'arctic_shift', NOW);
    expect(rem?.body).toBe('[removed]');
    const link = normalizeItem({ id: 'c', created_utc: 1, selftext: '' }, 'post', 'arctic_shift', NOW);
    expect(link?.body).toBe('');
  });

  it('id vagy dátum nélküli elemet eldob', () => {
    expect(normalizeItem({ created_utc: 1 }, 'post', 'pullpush', NOW)).toBeNull();
    expect(normalizeItem({ id: 'x' }, 'post', 'pullpush', NOW)).toBeNull();
  });

  it('toEpochSeconds ms-t és ISO-t is kezel', () => {
    expect(toEpochSeconds(1700000000000)).toBe(1700000000);
    expect(toEpochSeconds('2023-11-14T22:13:20Z')).toBe(1700000000);
    expect(toEpochSeconds('nonsense')).toBeNull();
  });

  it('rendezés és deduplikálás', () => {
    const a = normalizeItem({ id: 'a', created_utc: 20 }, 'post', 'pullpush', NOW)!;
    const b = normalizeItem({ id: 'b', created_utc: 10 }, 'comment', 'pullpush', NOW)!;
    const a2 = normalizeItem({ id: 'a', created_utc: 20 }, 'post', 'arctic_shift', NOW)!;
    const sameIdOtherType = normalizeItem({ id: 'a', created_utc: 20 }, 'comment', 'pullpush', NOW)!;
    const out = sortByCreatedAsc(dedupeRecords([a, b, a2, sameIdOtherType]));
    expect(out.map((r) => `${r.type}:${r.id}`)).toEqual(['comment:b', 'comment:a', 'post:a']);
  });
});
