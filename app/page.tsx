'use client';

import { Disclaimer } from '@/components/Disclaimer';
import { ExportBar } from '@/components/ExportBar';
import { FetchForm } from '@/components/FetchForm';
import { ResultsTable } from '@/components/ResultsTable';
import { StatusPanel } from '@/components/StatusPanel';
import { useRedditFetch } from '@/hooks/useRedditFetch';

export default function HomePage() {
  const { state, start, abort } = useRedditFetch();
  const running = state.status === 'running';

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-10">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Reddit archív CSV-export</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Egy felhasználó nyilvános, archivált posztjai és kommentjei az Arctic Shift és a PullPush archívumból
          (ugyanazok a források, amelyeket a rosint.dev is használ).
        </p>
      </header>

      <Disclaimer />

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <FetchForm running={running} onSubmit={start} onAbort={abort} />
      </section>

      <StatusPanel state={state} />

      {(state.records.length > 0 || state.status === 'done') && (
        <ExportBar records={state.records} username={state.username} partial={state.partial} running={running} />
      )}

      <ResultsTable records={state.records} />

      <footer className="pt-4 text-xs text-slate-500 dark:text-slate-500">
        Az adatok nem kerülnek tárolásra a szerveren; a CSV a böngésződben készül. Források:{' '}
        <a className="underline" href="https://github.com/ArthurHeitmann/arctic_shift" target="_blank" rel="noopener noreferrer">
          Arctic Shift
        </a>
        ,{' '}
        <a className="underline" href="https://pullpush.io" target="_blank" rel="noopener noreferrer">
          PullPush
        </a>
        .
      </footer>
    </main>
  );
}
