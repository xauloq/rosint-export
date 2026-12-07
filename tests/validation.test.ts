import { describe, expect, it } from 'vitest';
import { parseFetchParams } from '@/lib/validation';

const sp = (o: Record<string, string>) => new URLSearchParams(o);

describe('parseFetchParams', () => {
  it('érvényes alapeset, u/ előtag levágva', () => {
    const r = parseFetchParams(sp({ username: 'u/Some_User-1' }));
    expect(r.ok && r.params).toMatchObject({ username: 'Some_User-1', includePosts: true, includeComments: true, maxItems: 1000, order: 'newest' });
  });

  it.each(['ab', 'a'.repeat(21), 'bad name', 'ékezet', ''])('érvénytelen felhasználónév: %s', (u) => {
    const r = parseFetchParams(sp({ username: u }));
    expect(r.ok).toBe(false);
  });

  it('dátumok: after a nap eleje, before a nap vége (kizáró)', () => {
    const r = parseFetchParams(sp({ username: 'spez', after: '2024-01-01', before: '2024-01-31' }));
    expect(r.ok && r.params.after).toBe(Date.UTC(2024, 0, 1) / 1000);
    expect(r.ok && r.params.before).toBe(Date.UTC(2024, 1, 1) / 1000);
  });

  it('fordított dátumtartomány, rossz dátum, nulla típus → hiba', () => {
    expect(parseFetchParams(sp({ username: 'spez', after: '2024-02-01', before: '2024-01-01' })).ok).toBe(false);
    expect(parseFetchParams(sp({ username: 'spez', after: '2024-02-30' })).ok).toBe(false);
    expect(parseFetchParams(sp({ username: 'spez', includePosts: '0', includeComments: '0' })).ok).toBe(false);
  });

  it('maxItems a limitre vágva; subreddit és kulcsszó', () => {
    const r = parseFetchParams(sp({ username: 'spez', maxItems: '99999', subreddit: 'r/hungary', keyword: ' budapest ' }), 5000);
    expect(r.ok && r.params).toMatchObject({ maxItems: 5000, subreddit: 'hungary', keyword: 'budapest' });
    expect(parseFetchParams(sp({ username: 'spez', maxItems: 'abc' })).ok).toBe(false);
    expect(parseFetchParams(sp({ username: 'spez', subreddit: 'bad sub!' })).ok).toBe(false);
  });
});
