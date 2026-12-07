'use client';

import type { FetchState } from '@/hooks/useRedditFetch';
import type { FetchWarning } from '@/lib/types';

const SOURCE_LABEL = { arctic_shift: 'Arctic Shift', pullpush: 'PullPush' } as const;

function levelClasses(level: FetchWarning['level']): string {
  switch (level) {
    case 'error':
      return 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200';
    case 'warning':
      return 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200';
    default:
      return 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300';
  }
}

/** Állapot, progress, figyelmeztetések (nincs találat, API-hiba, rate limit, részleges adat). */
export function StatusPanel({ state }: { state: FetchState }) {
  const { status, progress, message, warnings, partial, records, sourcesUsed } = state;
  if (status === 'idle') return null;

  const posts = records.filter((r) => r.type === 'post').length;
  const comments = records.length - posts;
  const important = warnings.filter((w) => w.level !== 'info');
  const info = warnings.filter((w) => w.level === 'info');
  const noResults = status === 'done' && records.length === 0;

  return (
    <section aria-live="polite" className="space-y-3">
      {status === 'running' && (
        <div className="flex items-center gap-3 rounded-md border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200">
          <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" aria-hidden />
          <span className="min-w-0 break-words">
            {progress || 'Folyamatban…'} <span className="opacity-70">({records.length} elem)</span>
          </span>
        </div>
      )}

      {status !== 'running' && message && (
        <div
          className={`rounded-md border px-4 py-3 text-sm ${
            status === 'error' || noResults || partial ? levelClasses(status === 'error' && records.length === 0 ? 'error' : 'warning') : levelClasses('info')
          }`}
        >
          <p className="font-medium">{message}</p>
          {records.length > 0 && (
            <p className="mt-1 text-xs opacity-80">
              {posts} poszt, {comments} komment
              {sourcesUsed.length > 0 && <> · forrás: {sourcesUsed.map((s) => SOURCE_LABEL[s]).join(', ')}</>}
              {state.modeUsed && <> · mód: {state.modeUsed === 'direct' ? 'közvetlen (böngésző)' : 'szerveres (proxy)'}</>}
            </p>
          )}
        </div>
      )}

      {important.length > 0 && (
        <ul className="space-y-2">
          {important.map((w, i) => (
            <li key={i} className={`rounded-md border px-3 py-2 text-sm ${levelClasses(w.level)}`}>
              {w.message}
            </li>
          ))}
        </ul>
      )}

      {info.length > 0 && (
        <details className="text-xs text-slate-600 dark:text-slate-400">
          <summary className="cursor-pointer select-none">Részletek ({info.length} tájékoztató üzenet)</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {info.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
