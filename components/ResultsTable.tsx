'use client';

import { useEffect, useState } from 'react';
import type { RedditRecord } from '@/lib/types';

const PAGE_SIZE = 50;
const SOURCE_LABEL = { arctic_shift: 'Arctic Shift', pullpush: 'PullPush' } as const;

function formatDate(iso: string): string {
  // Egyértelmű, időzóna-független megjelenítés: "2024-05-01 12:34 UTC"
  return iso.replace('T', ' ').replace(/:\d{2}Z$/, ' UTC');
}

function TypeBadge({ type }: { type: RedditRecord['type'] }) {
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${
        type === 'post'
          ? 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200'
          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
      }`}
    >
      {type === 'post' ? 'poszt' : 'komment'}
    </span>
  );
}

/** Hosszú szöveg rövidítve, kattintásra kibontható. */
function ExpandableText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return <span className="text-slate-400">—</span>;
  const isMarker = text === '[deleted]' || text === '[removed]';
  if (isMarker) return <span className="italic text-slate-500">{text}</span>;
  const short = text.length > 220 ? `${text.slice(0, 220)}…` : text;
  return (
    <span className="whitespace-pre-wrap break-words">
      {open ? text : short}
      {text.length > 220 && (
        <button type="button" onClick={() => setOpen((o) => !o)} className="ml-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          {open ? 'kevesebb' : 'több'}
        </button>
      )}
    </span>
  );
}

function PermalinkCell({ href }: { href: string }) {
  if (!href) return <span className="text-slate-400">—</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 hover:underline dark:text-indigo-400">
      megnyitás ↗
    </a>
  );
}

/** Előnézet: asztali nézetben táblázat, mobilon kártyák; kliensoldali lapozással. */
export function ResultsTable({ records }: { records: RedditRecord[] }) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE));

  // Ha az adatok száma csökken (új lekérés), ne maradjunk érvénytelen oldalon.
  useEffect(() => {
    if (page > pageCount - 1) setPage(0);
  }, [page, pageCount]);

  if (records.length === 0) return null;
  const slice = records.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const pager = (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-slate-600 dark:text-slate-400">
        {page * PAGE_SIZE + 1}–{Math.min(records.length, (page + 1) * PAGE_SIZE)} / {records.length}
      </span>
      <div className="flex gap-2">
        <button type="button" className="btn border border-slate-300 bg-white px-3 py-1 dark:border-slate-700 dark:bg-slate-900" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
          ← Előző
        </button>
        <button
          type="button"
          className="btn border border-slate-300 bg-white px-3 py-1 dark:border-slate-700 dark:bg-slate-900"
          disabled={page >= pageCount - 1}
          onClick={() => setPage((p) => p + 1)}
        >
          Következő →
        </button>
      </div>
    </div>
  );

  return (
    <section className="space-y-3">
      {pager}

      {/* Asztali nézet */}
      <div className="hidden overflow-x-auto rounded-md border border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-900">
        <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
          <thead className="bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-400">
            <tr>
              <th className="px-3 py-2">Típus</th>
              <th className="px-3 py-2">Subreddit</th>
              <th className="px-3 py-2">Dátum</th>
              <th className="px-3 py-2">Cím</th>
              <th className="px-3 py-2">Szöveg</th>
              <th className="px-3 py-2 text-right">Score</th>
              <th className="px-3 py-2">Permalink</th>
              <th className="px-3 py-2">Forrás</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top dark:divide-slate-800">
            {slice.map((r) => (
              <tr key={`${r.type}:${r.id}`}>
                <td className="px-3 py-2">
                  <TypeBadge type={r.type} />
                </td>
                <td className="whitespace-nowrap px-3 py-2">r/{r.subreddit}</td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{formatDate(r.created_utc)}</td>
                <td className="max-w-[16rem] px-3 py-2 break-words">{r.title || <span className="text-slate-400">—</span>}</td>
                <td className="max-w-[28rem] px-3 py-2">
                  <ExpandableText text={r.body} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.score ?? '—'}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  <PermalinkCell href={r.permalink} />
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{SOURCE_LABEL[r.source_api]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobil nézet */}
      <ul className="space-y-3 md:hidden">
        {slice.map((r) => (
          <li key={`${r.type}:${r.id}`} className="rounded-md border border-slate-200 bg-white p-3 text-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <TypeBadge type={r.type} />
              <span>r/{r.subreddit}</span>
              <span className="font-mono">{formatDate(r.created_utc)}</span>
              <span>score: {r.score ?? '—'}</span>
              <span>{SOURCE_LABEL[r.source_api]}</span>
            </div>
            {r.title && <p className="mt-2 font-semibold break-words">{r.title}</p>}
            <p className="mt-1">
              <ExpandableText text={r.body} />
            </p>
            <p className="mt-2">
              <PermalinkCell href={r.permalink} />
            </p>
          </li>
        ))}
      </ul>

      {pageCount > 1 && pager}
    </section>
  );
}
