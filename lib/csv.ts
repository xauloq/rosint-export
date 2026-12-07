/**
 * CSV-generálás kliensoldalon (nincs szerveroldali tárolás, a fájl a böngészőben készül).
 * - UTF-8 BOM az elején → az Excel helyesen nyitja meg az ékezetes karaktereket
 * - RFC 4180 escaping: idézőjel, elválasztó, sortörés esetén idézőjelbe tesszük a mezőt
 * - CRLF sorvég (Excel-barát)
 */
import type { RedditRecord } from './types';

export const CSV_COLUMNS = [
  'id',
  'type',
  'author',
  'subreddit',
  'created_utc',
  'title',
  'body',
  'url',
  'permalink',
  'score',
  'parent_id',
  'source_api',
  'retrieved_at',
] as const satisfies readonly (keyof RedditRecord)[];

export type CsvDelimiter = ',' | ';';

export interface CsvOptions {
  /** ',' (szabványos) vagy ';' (magyar területi beállítású Excelhez) */
  delimiter?: CsvDelimiter;
  /** Excel képletinjekció elleni védelem: =, +, -, @ kezdetű cellák elé ' kerül */
  protectFormulas?: boolean;
  /** UTF-8 BOM a fájl elején (alapértelmezés: igen) */
  bom?: boolean;
  /**
   * Excel-barát szöveg: a sortörések szóközzé alakulnak (így minden elem egyetlen, normál
   * magasságú sor lesz Excelben), és a cellák az Excel 32 767 karakteres korlátja alatt maradnak.
   * Kikapcsolva a szöveg változatlan (a sortörések szabályosan, idézőjelek között maradnak).
   */
  excelFriendly?: boolean;
}

const FORMULA_START = /^[=+\-@\t\r]/;
/** Excel cellakorlát: 32 767 karakter; kis tartalékkal vágunk. */
export const EXCEL_MAX_CELL_CHARS = 32_000;
const TRUNCATED_MARK = ' …[csonkolva]';

/** Sortörések (és a körülöttük lévő szóközök) → egyetlen szóköz; tabulátor → szóköz. */
export function flattenText(s: string): string {
  return s.replace(/[ \t]*(?:\r\n|\r|\n)+[ \t]*/g, ' ').replace(/\t/g, ' ');
}

export function escapeCsvField(value: unknown, delimiter: CsvDelimiter = ',', protectFormulas = false, excelFriendly = false): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (excelFriendly && typeof value === 'string') {
    s = flattenText(s);
    if (s.length > EXCEL_MAX_CELL_CHARS) s = s.slice(0, EXCEL_MAX_CELL_CHARS - TRUNCATED_MARK.length) + TRUNCATED_MARK;
  }
  if (protectFormulas && typeof value === 'string' && FORMULA_START.test(s)) s = `'${s}`;
  const needsQuoting = s.includes('"') || s.includes(delimiter) || s.includes('\n') || s.includes('\r');
  return needsQuoting ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(records: RedditRecord[], opts: CsvOptions = {}): string {
  const delimiter = opts.delimiter ?? ',';
  const protect = opts.protectFormulas ?? false;
  const excel = opts.excelFriendly ?? false;
  const lines = [CSV_COLUMNS.join(delimiter)];
  for (const r of records) {
    lines.push(CSV_COLUMNS.map((col) => escapeCsvField(r[col], delimiter, protect, excel)).join(delimiter));
  }
  return (opts.bom === false ? '' : '﻿') + lines.join('\r\n') + '\r\n';
}

/** rosint_{username}_{YYYYMMDD_HHmm}.csv — helyi idő szerint */
export function buildCsvFilename(username: string, date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
  const safeUser = username.replace(/[^A-Za-z0-9_-]/g, '_');
  return `rosint_${safeUser}_${stamp}.csv`;
}

/** Letöltés a böngészőben (Blob + ideiglenes <a download>). */
export function downloadCsv(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
