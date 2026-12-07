'use client';

import { useState, type FormEvent } from 'react';
import type { FormValues } from '@/hooks/useRedditFetch';
import { DEFAULT_MAX_ITEMS, KEYWORD_MAX_LENGTH, MAX_ITEMS_LIMIT, SUBREDDIT_RE } from '@/lib/limits';
import { cleanSubreddit, cleanUsername, isValidUsername } from '@/lib/validation';

interface Props {
  running: boolean;
  onSubmit: (values: FormValues) => void;
  onAbort: () => void;
}

const DEFAULTS: FormValues = {
  username: '',
  includePosts: true,
  includeComments: true,
  after: '',
  before: '',
  maxItems: DEFAULT_MAX_ITEMS,
  subreddit: '',
  keyword: '',
  order: 'newest',
  mode: 'direct',
};

/** Kliensoldali validálás (a szerver ugyanezt újra ellenőrzi). */
function validate(v: FormValues): Partial<Record<keyof FormValues | 'include', string>> {
  const errors: Partial<Record<keyof FormValues | 'include', string>> = {};
  if (!isValidUsername(cleanUsername(v.username))) {
    errors.username = '3–20 karakter, csak betű, szám, _ és - lehet.';
  }
  if (!v.includePosts && !v.includeComments) errors.include = 'Jelölj be legalább egyet.';
  if (v.after && v.before && v.after > v.before) errors.before = 'A záró dátum nem lehet korábbi a kezdőnél.';
  if (!Number.isInteger(v.maxItems) || v.maxItems < 1 || v.maxItems > MAX_ITEMS_LIMIT) {
    errors.maxItems = `1 és ${MAX_ITEMS_LIMIT} közötti egész szám.`;
  }
  const sub = cleanSubreddit(v.subreddit);
  if (sub && !SUBREDDIT_RE.test(sub)) errors.subreddit = 'Érvénytelen subreddit-név.';
  if (v.keyword.length > KEYWORD_MAX_LENGTH) errors.keyword = `Legfeljebb ${KEYWORD_MAX_LENGTH} karakter.`;
  return errors;
}

export function FetchForm({ running, onSubmit, onAbort }: Props) {
  const [values, setValues] = useState<FormValues>(DEFAULTS);
  const [touched, setTouched] = useState(false);
  const errors = validate(values);
  const hasErrors = Object.keys(errors).length > 0;
  const showErr = (k: keyof typeof errors) => (touched ? errors[k] : undefined);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (hasErrors || running) return;
    onSubmit({
      ...values,
      username: cleanUsername(values.username),
      subreddit: cleanSubreddit(values.subreddit),
      keyword: values.keyword.trim(),
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <label htmlFor="username" className="label">
            Reddit felhasználónév
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-400">u/</span>
            <input
              id="username"
              className="input pl-8"
              placeholder="pl. spez"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={values.username}
              disabled={running}
              onChange={(e) => set('username', e.target.value)}
              onBlur={() => values.username && setTouched(true)}
              aria-invalid={!!showErr('username')}
              aria-describedby="username-err"
            />
          </div>
          {showErr('username') && (
            <p id="username-err" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {showErr('username')}
            </p>
          )}
        </div>

        <fieldset className="flex gap-4 sm:pb-2">
          <legend className="sr-only">Tartalomtípus</legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-indigo-600"
              checked={values.includePosts}
              disabled={running}
              onChange={(e) => set('includePosts', e.target.checked)}
            />
            Posztok
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-indigo-600"
              checked={values.includeComments}
              disabled={running}
              onChange={(e) => set('includeComments', e.target.checked)}
            />
            Kommentek
          </label>
        </fieldset>
      </div>
      {showErr('include') && <p className="-mt-2 text-xs text-red-600 dark:text-red-400">{showErr('include')}</p>}

      <details className="group rounded-md border border-slate-200 bg-white/60 p-3 dark:border-slate-800 dark:bg-slate-900/40">
        <summary className="cursor-pointer select-none text-sm font-medium text-slate-700 dark:text-slate-300">
          Szűrők és beállítások (opcionális)
        </summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="after" className="label">
              Dátumtól (UTC)
            </label>
            <input id="after" type="date" className="input" value={values.after} disabled={running} onChange={(e) => set('after', e.target.value)} />
          </div>
          <div>
            <label htmlFor="before" className="label">
              Dátumig (UTC, a nap végéig)
            </label>
            <input id="before" type="date" className="input" value={values.before} disabled={running} onChange={(e) => set('before', e.target.value)} />
            {showErr('before') && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{showErr('before')}</p>}
          </div>
          <div>
            <label htmlFor="maxItems" className="label">
              Max. elemszám típusonként
            </label>
            <input
              id="maxItems"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_ITEMS_LIMIT}
              step={100}
              className="input"
              value={Number.isNaN(values.maxItems) ? '' : values.maxItems}
              disabled={running}
              onChange={(e) => set('maxItems', e.target.valueAsNumber)}
            />
            {showErr('maxItems') && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{showErr('maxItems')}</p>}
          </div>
          <div>
            <label htmlFor="subreddit" className="label">
              Subreddit-szűrő
            </label>
            <input
              id="subreddit"
              className="input"
              placeholder="pl. hungary"
              autoCapitalize="off"
              spellCheck={false}
              value={values.subreddit}
              disabled={running}
              onChange={(e) => set('subreddit', e.target.value)}
            />
            {showErr('subreddit') && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{showErr('subreddit')}</p>}
          </div>
          <div>
            <label htmlFor="keyword" className="label">
              Kulcsszó
            </label>
            <input
              id="keyword"
              className="input"
              placeholder="pl. budapest"
              value={values.keyword}
              disabled={running}
              onChange={(e) => set('keyword', e.target.value)}
            />
            {showErr('keyword') && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{showErr('keyword')}</p>}
          </div>
          <div>
            <label htmlFor="order" className="label">
              Gyűjtés iránya
            </label>
            <select
              id="order"
              className="input"
              value={values.order}
              disabled={running}
              onChange={(e) => set('order', e.target.value === 'oldest' ? 'oldest' : 'newest')}
            >
              <option value="newest">Legújabbaktól visszafelé</option>
              <option value="oldest">Legrégebbiektől előre</option>
            </select>
          </div>
          <div>
            <label htmlFor="mode" className="label">
              Lekérés módja
            </label>
            <select
              id="mode"
              className="input"
              value={values.mode}
              disabled={running}
              onChange={(e) => set('mode', e.target.value === 'server' ? 'server' : 'direct')}
            >
              <option value="direct">Közvetlenül a böngészőből (ajánlott)</option>
              <option value="server">Szerveren keresztül (proxy)</option>
            </select>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          A maximum a posztokra és a kommentekre külön-külön vonatkozik. A táblázat és a CSV mindig időrendben
          (legrégebbi elöl) mutatja az eredményt. Közvetlen módban a kérések a saját gépedről mennek az
          archívumokhoz (a PullPush a felhőszerverekről érkező kéréseket tiltja); ha ez nem működik, az app
          automatikusan a szerveres módra vált.
        </p>
      </details>

      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="submit" className="btn bg-indigo-600 text-white hover:bg-indigo-500" disabled={running || (touched && hasErrors)}>
          {running ? 'Gyűjtés folyamatban…' : 'Fetch'}
        </button>
        {running && (
          <button type="button" onClick={onAbort} className="btn bg-red-600 text-white hover:bg-red-500">
            Abort
          </button>
        )}
      </div>
    </form>
  );
}
