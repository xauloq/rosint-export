import { describe, expect, it } from 'vitest';
import { buildCsvFilename, CSV_COLUMNS, EXCEL_MAX_CELL_CHARS, escapeCsvField, toCsv } from '@/lib/csv';
import type { RedditRecord } from '@/lib/types';

const rec: RedditRecord = {
  id: 'abc',
  type: 'comment',
  author: 'tesztelő_user',
  subreddit: 'hungary',
  created_utc: '2024-01-02T03:04:05Z',
  title: '',
  body: 'Árvíztűrő "tükörfúrógép", vesszővel,\nés sortöréssel',
  url: '',
  permalink: 'https://www.reddit.com/r/hungary/comments/x/_/abc/',
  score: -3,
  parent_id: 't3_x',
  source_api: 'arctic_shift',
  retrieved_at: '2026-12-07T15:00:00Z',
};

describe('csv', () => {
  it('UTF-8 BOM-mal kezdődik és a fejléc a megadott oszlopsorrend', () => {
    const csv = toCsv([rec]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')[0]).toBe(CSV_COLUMNS.join(','));
    // UTF-8 kódolás: EF BB BF az első három bájt
    const bytes = new TextEncoder().encode(csv);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('helyesen escape-el idézőjelet, vesszőt, sortörést', () => {
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('x\ny')).toBe('"x\ny"');
    expect(escapeCsvField('x\r\ny')).toBe('"x\r\ny"');
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField(null)).toBe('');
    expect(escapeCsvField(-3)).toBe('-3');
  });

  it('pontosvesszős módban a pontosvesszőt idézi, a vesszőt nem', () => {
    expect(escapeCsvField('a;b', ';')).toBe('"a;b"');
    expect(escapeCsvField('a,b', ';')).toBe('a,b');
  });

  it('képletvédelem csak stringekre, számokra nem', () => {
    expect(escapeCsvField('=SUM(A1)', ',', true)).toBe("'=SUM(A1)");
    expect(escapeCsvField('@x', ',', true)).toBe("'@x");
    expect(escapeCsvField(-3, ',', true)).toBe('-3');
    expect(escapeCsvField('=SUM(A1)', ',', false)).toBe('=SUM(A1)');
  });

  it('a CSV visszaparse-olható (RFC 4180)', () => {
    const csv = toCsv([rec]).slice(1);
    // Minimális RFC 4180 parser a round-trip ellenőrzéshez
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let q = false;
    for (let i = 0; i < csv.length; i++) {
      const c = csv[i];
      if (q) {
        if (c === '"' && csv[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') q = false;
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r' && csv[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
      else field += c;
    }
    expect(rows).toHaveLength(2);
    expect(rows[1][CSV_COLUMNS.indexOf('body')]).toBe(rec.body);
    expect(rows[1][CSV_COLUMNS.indexOf('author')]).toBe('tesztelő_user');
    expect(rows[1]).toHaveLength(CSV_COLUMNS.length);
  });

  it('Excel-barát mód: minden elem pontosan egy fizikai sor, sortörés nélkül', () => {
    const multi = { ...rec, body: 'első bekezdés\n\nmásodik,\r\n  harmadik\rnegyedik\tvég' };
    const csv = toCsv([multi, rec], { excelFriendly: true }).slice(1);
    const lines = csv.split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(3); // fejléc + 2 elem
    expect(csv.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(lines[1]).toContain('"első bekezdés második, harmadik negyedik vég"');
  });

  it('Excel-barát mód: a túl hosszú cellát csonkolja, jelöléssel', () => {
    const long = { ...rec, body: 'a'.repeat(40_000) };
    const field = escapeCsvField(long.body, ',', false, true);
    expect(field.length).toBe(EXCEL_MAX_CELL_CHARS);
    expect(field.endsWith('…[csonkolva]')).toBe(true);
  });

  it('Excel-barát mód nélkül a sortörés megmarad (idézőjelek között)', () => {
    expect(toCsv([rec])).toContain('vesszővel,\nés sortöréssel"');
  });

  it('fájlnév: rosint_{username}_{YYYYMMDD_HHmm}.csv', () => {
    expect(buildCsvFilename('spez', new Date(2026, 11, 7, 9, 5))).toBe('rosint_spez_20261207_0905.csv');
  });
});
