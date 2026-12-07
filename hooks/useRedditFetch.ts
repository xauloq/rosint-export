'use client';

/**
 * Kliensoldali hook: meghívja a /api/fetch?stream=1 végpontot, olvassa az NDJSON eseményeket,
 * menet közben frissíti az előnézetet, kezeli az Abortot, és ha a szerver időkerete elfogy
 * (nextCursor), automatikusan folytatja a gyűjtést.
 */
import { useCallback, useRef, useState } from 'react';
import { sortByCreatedAsc } from '@/lib/normalize';
import type { FetchOrder, FetchWarning, RedditRecord, SourceApi, StreamEvent } from '@/lib/types';

export type RunStatus = 'idle' | 'running' | 'done' | 'aborted' | 'error';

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

function buildQuery(v: FormValues, cursor?: string): string {
  const sp = new URLSearchParams({
    username: v.username,
    includePosts: v.includePosts ? '1' : '0',
    includeComments: v.includeComments ? '1' : '0',
    maxItems: String(v.maxItems),
    order: v.order,
    stream: '1',
  });
  if (v.after) sp.set('after', v.after);
  if (v.before) sp.set('before', v.before);
  if (v.subreddit.trim()) sp.set('subreddit', v.subreddit.trim());
  if (v.keyword.trim()) sp.set('keyword', v.keyword.trim());
  if (cursor) sp.set('cursor', cursor);
  return sp.toString();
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

    setState({ ...INITIAL, status: 'running', username: values.username, progress: 'Indítás…' });

    let cursor: string | undefined;
    let chunk = 0;
    try {
      do {
        chunk++;
        const res = await fetch(`/api/fetch?${buildQuery(values, cursor)}`, { signal: ctrl.signal });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        if (!res.body) throw new Error('A szerver üres választ adott.');

        cursor = undefined;
        let gotDone = false;
        for await (const ev of readNdjson(res.body)) {
          if (ev.event === 'items') {
            for (const it of ev.items) {
              const key = `${it.type}:${it.id}`;
              if (!byKey.has(key)) byKey.set(key, it);
            }
            publish({ progress: `${byKey.size} elem letöltve…` });
          } else if (ev.event === 'progress') {
            setState((s) => ({ ...s, progress: chunk > 1 ? `[${chunk}. rész] ${ev.message}` : ev.message }));
          } else if (ev.event === 'warning') {
            warnings.push(ev.warning);
            if (ev.warning.level === 'error') partial = true;
            setState((s) => ({ ...s, warnings: [...warnings] }));
          } else if (ev.event === 'done') {
            gotDone = true;
            ev.summary.sourcesUsed.forEach((s) => sources.add(s));
            cursor = ev.summary.nextCursor;
            if (ev.summary.partial && !ev.summary.nextCursor) partial = true;
          } else if (ev.event === 'error') {
            throw new Error(ev.message);
          }
        }
        if (!gotDone) {
          // pl. a szerverfüggvény időtúllépés miatt leállt
          partial = true;
          warnings.push({ code: 'api_error', level: 'error', message: 'A kapcsolat a szerverrel váratlanul megszakadt; az adatok részlegesek.' });
          break;
        }
      } while (cursor && !ctrl.signal.aborted);

      const total = byKey.size;
      publish(
        {
          status: 'done',
          progress: '',
          partial,
          warnings: [...warnings],
          sourcesUsed: [...sources],
          message:
            total === 0
              ? 'Nincs találat a megadott feltételekkel (vagy a felhasználó nem szerepel az archívumokban).'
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
