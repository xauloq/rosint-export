'use client';

/**
 * Kliensoldali hook — két lekérési mód, ugyanazzal a gyűjtőkóddal (lib/collector.ts):
 *
 *  - 'direct' (alapértelmezett): a gyűjtés a böngészőben fut, és közvetlenül hívja az
 *    Arctic Shift / PullPush API-kat. Mindkét API engedélyezi a CORS-t (élesben ellenőrizve,
 *    2026-12). Előnye: a kérések a felhasználó IP-címéről mennek (a PullPush a felhőszolgáltatók,
 *    pl. a Vercel IP-címeit 403-mal tiltja), és nincs szerveroldali időkorlát.
 *  - 'server': a /api/fetch?stream=1 proxy végzi a gyűjtést (NDJSON stream, automatikus
 *    folytatás nextCursor-ral). Ez a tartalék, ha a közvetlen elérés nem működik.
 *
 * Közvetlen módban, ha egyetlen kérés sem jut át (pl. egy API visszavonná a CORS-engedélyt),
 * a hook automatikusan átvált szerveroldali módra.
 */
import { useCallback, useRef, useState } from 'react';
import { collect } from '@/lib/collector';
import { getBrowserConfig } from '@/lib/config';
import { ApiError, fetchJsonWithRetry, type RetryInfo } from '@/lib/http';
import { sortByCreatedAsc } from '@/lib/normalize';
import type { FetchOrder, FetchWarning, RedditRecord, SourceApi, StreamEvent } from '@/lib/types';
import { parseFetchParams } from '@/lib/validation';

export type RunStatus = 'idle' | 'running' | 'done' | 'aborted' | 'error';
export type FetchMode = 'direct' | 'server';

export interface FormValues {
  username: string;
  includePosts: boolean;
  includeComments: boolean;
  after: string;
  before: string;
  maxItems: number;
  subreddit: string;
  keyword: string;
  order: FetchOrder;
  mode: FetchMode;
}

export interface FetchState {
  status: RunStatus;
  records: RedditRecord[];
  progress: string;
  message: string;
  warnings: FetchWarning[];
  partial: boolean;
  sourcesUsed: SourceApi[];
  /** A legutóbbi futás felhasználóneve (a CSV fájlnévhez) */
  username: string;
  /** Ténylegesen használt mód (automatikus tartalék után 'server' lehet) */
  modeUsed?: FetchMode;
}

const INITIAL: FetchState = {
  status: 'idle',
  records: [],
  progress: '',
  message: '',
  warnings: [],
  partial: false,
  sourcesUsed: [],
  username: '',
};

/** NDJSON stream soronkénti olvasása. */
async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) yield JSON.parse(line) as StreamEvent;
      }
    }
    const rest = (buffer + decoder.decode()).trim();
    if (rest) yield JSON.parse(rest) as StreamEvent;
  } finally {
    reader.releaseLock();
  }
}

function toSearchParams(v: FormValues): URLSearchParams {
  const sp = new URLSearchParams({
    username: v.username,
    includePosts: v.includePosts ? '1' : '0',
    includeComments: v.includeComments ? '1' : '0',
    maxItems: String(v.maxItems),
    order: v.order,
  });
  if (v.after) sp.set('after', v.after);
  if (v.before) sp.set('before', v.before);
  if (v.subreddit.trim()) sp.set('subreddit', v.subreddit.trim());
  if (v.keyword.trim()) sp.set('keyword', v.keyword.trim());
  return sp;
}

export function useRedditFetch() {
  const [state, setState] = useState<FetchState>(INITIAL);
  const controllerRef = useRef<AbortController | null>(null);

  const start = useCallback(async (values: FormValues) => {
    controllerRef.current?.abort();
    const ctrl = new AbortController();
    controllerRef.current = ctrl;

    const byKey = new Map<string, RedditRecord>(); // deduplikáció típus+id alapján
    const warnings: FetchWarning[] = [];
    const sources = new Set<SourceApi>();
    let partial = false;
    let lastPublished = 0;
    let modeUsed: FetchMode = values.mode;

    const publish = (patch: Partial<FetchState>, force = false) => {
      // Az előnézetet legfeljebb ~4x/mp rendezzük újra, hogy nagy listánál se akadjon.
      const now = Date.now();
      if (!force && now - lastPublished < 250) {
        setState((s) => ({ ...s, ...patch }));
        return;
      }
      lastPublished = now;
      setState((s) => ({ ...s, ...patch, records: sortByCreatedAsc([...byKey.values()]) }));
    };

    /** Egy esemény feldolgozása — mindkét mód ugyanezt használja. Visszaadja a done-összesítőt. */
    const handleEvent = (ev: StreamEvent, prefix = '') => {
      if (ev.event === 'items') {
        for (const it of ev.items) {
          const key = `${it.type}:${it.id}`;
          if (!byKey.has(key)) byKey.set(key, it);
        }
        publish({ progress: `${byKey.size} elem letöltve…` });
      } else if (ev.event === 'progress') {
        setState((s) => ({ ...s, progress: prefix + ev.message }));
      } else if (ev.event === 'warning') {
        warnings.push(ev.warning);
        if (ev.warning.level === 'error') partial = true;
        setState((s) => ({ ...s, warnings: [...warnings] }));
      } else if (ev.event === 'done') {
        ev.summary.sourcesUsed.forEach((s) => sources.add(s));
        if (ev.summary.partial && !ev.summary.nextCursor) partial = true;
        return ev.summary;
      } else if (ev.event === 'error') {
        throw new Error(ev.message);
      }
      return undefined;
    };

    // --- Közvetlen mód: a gyűjtőkód a böngészőben fut ---
    const runDirect = async (): Promise<{ unreachable: boolean }> => {
      const parsed = parseFetchParams(toSearchParams(values));
      if (!parsed.ok) throw new Error(parsed.error);
      const config = getBrowserConfig();
      // Saját megszakító a közvetlen futáshoz (a felhasználói Abort is ide fut be).
      const directCtrl = new AbortController();
      const onUserAbort = () => directCtrl.abort();
      ctrl.signal.addEventListener('abort', onUserAbort, { once: true });
      // Számoljuk, hány kérésre jött HTTP-válasz (akár hibával is). Ha a legelső kérés
      // hálózati hibát ad (pl. CORS-tiltás), nem várjuk végig az újrapróbálásokat:
      // azonnal leállítjuk a közvetlen futást, és jöhet a szerveroldali tartalék.
      let reached = 0;
      let unreachable = false;
      const fetchJson = async (url: string, o: { signal?: AbortSignal; onRetry?: (i: RetryInfo) => void }) => {
        try {
          const json = await fetchJsonWithRetry(url, {
            ...o,
            config,
            onRetry: (i) => {
              if (reached === 0 && i.reason.startsWith('Hálózati hiba')) {
                unreachable = true;
                directCtrl.abort();
              }
              o.onRetry?.(i);
            },
          });
          reached++;
          return json;
        } catch (err) {
          if (err instanceof ApiError && err.status !== null) reached++;
          throw err;
        }
      };
      const warningsBefore = warnings.length;
      try {
        for await (const ev of collect(parsed.params, { signal: directCtrl.signal, config, deps: { fetchJson } })) {
          handleEvent(ev);
        }
      } finally {
        ctrl.signal.removeEventListener('abort', onUserAbort);
      }
      if (unreachable && !ctrl.signal.aborted) {
        // A közvetlen futás "megszakítva" üzeneteit eldobjuk — nem a felhasználó szakította meg.
        warnings.length = warningsBefore;
        partial = false;
      }
      return { unreachable: unreachable && !ctrl.signal.aborted };
    };

    // --- Szerveroldali mód: /api/fetch?stream=1, automatikus folytatással ---
    const runServer = async () => {
      let cursor: string | undefined;
      let chunk = 0;
      do {
        chunk++;
        const sp = toSearchParams(values);
        sp.set('stream', '1');
        if (cursor) sp.set('cursor', cursor);
        const res = await fetch(`/api/fetch?${sp}`, { signal: ctrl.signal });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        if (!res.body) throw new Error('A szerver üres választ adott.');

        cursor = undefined;
        let gotDone = false;
        for await (const ev of readNdjson(res.body)) {
          const summary = handleEvent(ev, chunk > 1 ? `[${chunk}. rész] ` : '');
          if (summary) {
            gotDone = true;
            cursor = summary.nextCursor;
          }
        }
        if (!gotDone) {
          // pl. a szerverfüggvény időtúllépés miatt leállt
          partial = true;
          warnings.push({ code: 'api_error', level: 'error', message: 'A kapcsolat a szerverrel váratlanul megszakadt; az adatok részlegesek.' });
          break;
        }
      } while (cursor && !ctrl.signal.aborted);
    };

    setState({ ...INITIAL, status: 'running', username: values.username, progress: 'Indítás…', modeUsed });

    try {
      if (values.mode === 'direct') {
        const { unreachable } = await runDirect();
        if (unreachable && byKey.size === 0) {
          // Egyetlen API sem volt elérhető a böngészőből → tartalék: szerveroldali proxy
          warnings.push({
            code: 'fallback_used',
            level: 'warning',
            message: 'A böngészőből egyik API sem volt elérhető, átváltás szerveroldali lekérésre.',
          });
          partial = false;
          modeUsed = 'server';
          setState((s) => ({ ...s, warnings: [...warnings], modeUsed }));
          await runServer();
        }
      } else {
        await runServer();
      }
      // A gyűjtő az Abortot nem hibaként, hanem lezárt eseményként jelzi → itt kezeljük
      if (ctrl.signal.aborted) throw new Error('aborted');

      const total = byKey.size;
      publish(
        {
          status: 'done',
          progress: '',
          partial,
          warnings: [...warnings],
          sourcesUsed: [...sources],
          modeUsed,
          message:
            total === 0 && !partial
              ? 'Nincs találat a megadott feltételekkel (vagy a felhasználó nem szerepel az archívumokban).'
              : total === 0
                ? 'Nem sikerült adatot letölteni — lásd a hibaüzeneteket lent.'
                : `Kész: ${total} elem.${partial ? ' Figyelem: az adatok részlegesek.' : ''}`,
        },
        true,
      );
    } catch (err) {
      const abortedByUser = ctrl.signal.aborted;
      publish(
        {
          status: abortedByUser ? 'aborted' : 'error',
          progress: '',
          partial: byKey.size > 0 || partial,
          warnings: [...warnings],
          sourcesUsed: [...sources],
          modeUsed,
          message: abortedByUser
            ? `Megszakítva. ${byKey.size} elem maradt meg — ezek exportálhatók.`
            : `Hiba: ${err instanceof Error ? err.message : String(err)}${byKey.size > 0 ? ` — ${byKey.size} elem letöltve, exportálható.` : ''}`,
        },
        true,
      );
    } finally {
      if (controllerRef.current === ctrl) controllerRef.current = null;
    }
  }, []);

  const abort = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  return { state, start, abort };
}
