'use client';

import { useState } from 'react';
import { buildCsvFilename, downloadCsv, toCsv, type CsvDelimiter } from '@/lib/csv';
import type { RedditRecord } from '@/lib/types';

interface Props {
  records: RedditRecord[];
  username: string;
  partial: boolean;
  running: boolean;
}

/** CSV-export: kliensoldali generálás, elválasztó-választás, részleges adat figyelmeztetés. */
export function ExportBar({ records, username, partial, running }: Props) {
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(',');
  const [protectFormulas, setProtectFormulas] = useState(true);
  const [excelFriendly, setExcelFriendly] = useState(true);
  const disabled = records.length === 0;

  const handleExport = () => {
    const csv = toCsv(records, { delimiter, protectFormulas, excelFriendly, bom: true });
    downloadCsv(csv, buildCsvFilename(username));
  };

  return (
    <section className="space-y-2 rounded-md border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:gap-4">
          <label className="flex items-center gap-2">
            Elválasztó:
            <select className="input w-auto py-1" value={delimiter} onChange={(e) => setDelimiter(e.target.value === ';' ? ';' : ',')}>
              <option value=",">vessző (,) — szabványos</option>
              <option value=";">pontosvessző (;) — magyar Excel</option>
            </select>
          </label>
          <label className="flex items-center gap-2" title="Az =, +, -, @ karakterrel kezdődő cellák elé aposztróf kerül, hogy az Excel ne értelmezze képletként.">
            <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={protectFormulas} onChange={(e) => setProtectFormulas(e.target.checked)} />
            Excel-képletvédelem
          </label>
          <label
            className="flex items-center gap-2"
            title="A sortörések szóközzé alakulnak, így Excelben minden elem egyetlen, normál magasságú sor. A 32 000 karakternél hosszabb szövegek csonkolódnak (Excel-korlát). Kikapcsolva a szöveg változatlan marad."
          >
            <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={excelFriendly} onChange={(e) => setExcelFriendly(e.target.checked)} />
            Egy elem = egy sor (Excel-barát)
          </label>
        </div>
        <button type="button" onClick={handleExport} disabled={disabled} className="btn bg-emerald-600 text-white hover:bg-emerald-500">
          Export CSV{records.length > 0 ? ` (${records.length})` : ''}
        </button>
      </div>
      {!disabled && (partial || running) && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          ⚠ {running ? 'A gyűjtés még fut — ' : ''}az adatok részlegesek; a CSV csak az eddig letöltött elemeket tartalmazza.
        </p>
      )}
    </section>
  );
}
