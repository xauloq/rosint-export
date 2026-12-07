/**
 * HTTP-segédek: timeout, exponenciális retry 429/5xx esetén, Retry-After / X-RateLimit-Reset
 * fejlécek tiszteletben tartása, és megszakítás (AbortSignal) támogatása.
 */
import type { AppConfig } from './config';
import { getConfig } from './config';

/** API- vagy hálózati hiba. retryable = érdemes-e újrapróbálni. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    public readonly retryable: boolean,
    public readonly rateLimited = false,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A felhasználó (vagy a kliens kapcsolat bontása) megszakította a műveletet. */
export class AbortError extends Error {
  constructor(message = 'Megszakítva') {
    super(message);
    this.name = 'AbortError';
  }
}

/** Megszakítható várakozás. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Retry-After (mp vagy HTTP-dátum) és X-RateLimit-Reset (mp) fejlécek → ms. */
export function parseRetryAfterMs(headers: Headers, now = Date.now()): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  const reset = headers.get('x-ratelimit-reset');
  if (reset) {
    const secs = Number(reset);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  }
  return undefined;
}

/** Az API-k hibaüzenete jellemzően { "error": "..." } formában jön (néha 200-as státusszal). */
function extractApiErrorMessage(json: unknown): string | undefined {
  if (!json || typeof json !== 'object') return undefined;
  const obj = json as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error.trim() !== '') return obj.error.trim();
  if (obj.error && typeof obj.error === 'object') {
    const m = (obj.error as Record<string, unknown>).message;
    if (typeof m === 'string' && m.trim() !== '') return m.trim();
  }
  if (typeof obj.detail === 'string' && obj.detail.trim() !== '' && !('data' in obj)) return obj.detail.trim();
  return undefined;
}

export interface RetryInfo {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  reason: string;
  rateLimited: boolean;
}

export interface FetchJsonOptions {
  signal?: AbortSignal;
  onRetry?: (info: RetryInfo) => void;
  config?: Pick<AppConfig, 'maxRetries' | 'retryBaseMs' | 'retryMaxMs' | 'requestTimeoutMs' | 'userAgent'>;
  /** Teszteléshez felülírható */
  fetchImpl?: typeof fetch;
  sleepImpl?: typeof sleep;
}

type HttpConfig = NonNullable<FetchJsonOptions['config']>;

/** Egyetlen kérés timeouttal; hibánál ApiError-t vagy AbortError-t dob. */
async function fetchOnce(url: string, cfg: HttpConfig, opts: FetchJsonOptions): Promise<unknown> {
  const timeoutSignal = AbortSignal.timeout(cfg.requestTimeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;
  const doFetch = opts.fetchImpl ?? fetch;

  let res: Response;
  try {
    res = await doFetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': cfg.userAgent },
      signal,
      cache: 'no-store',
    });
  } catch (err) {
    if (opts.signal?.aborted) throw new AbortError();
    if (timeoutSignal.aborted) throw new ApiError(`Időtúllépés (${cfg.requestTimeoutMs} ms)`, null, true);
    throw new ApiError(`Hálózati hiba: ${err instanceof Error ? err.message : String(err)}`, null, true);
  }

  if (res.status === 429) {
    throw new ApiError('Rate limit (HTTP 429)', 429, true, true, parseRetryAfterMs(res.headers));
  }
  if (res.status >= 500) {
    throw new ApiError(`Szerverhiba (HTTP ${res.status})`, res.status, true, false, parseRetryAfterMs(res.headers));
  }

  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    if (opts.signal?.aborted) throw new AbortError();
    throw new ApiError(`A válasz olvasása megszakadt: ${err instanceof Error ? err.message : String(err)}`, res.status, true);
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // 2xx, de nem JSON → valószínűleg átmeneti hiba (pl. proxy-oldal); 4xx → nem próbáljuk újra
    throw new ApiError(`Érvénytelen JSON válasz (HTTP ${res.status})`, res.status, res.ok);
  }

  const apiMsg = extractApiErrorMessage(json);
  if (!res.ok) {
    throw new ApiError(apiMsg ? `HTTP ${res.status}: ${apiMsg}` : `HTTP ${res.status}`, res.status, false);
  }
  if (apiMsg) {
    // Az Arctic Shift pl. "Query timed out" üzenetet ad; ezt érdemes újrapróbálni.
    const retryable = /timed?\s*out|timeout|try again|busy|overload/i.test(apiMsg);
    throw new ApiError(`API hiba: ${apiMsg}`, res.status, retryable);
  }
  return json;
}

/**
 * JSON lekérése retry-jal. Csak a retryable hibákat próbálja újra
 * (429, 5xx, timeout, hálózati hiba, "Query timed out"), exponenciális backoff-fal.
 */
export async function fetchJsonWithRetry(url: string, opts: FetchJsonOptions = {}): Promise<unknown> {
  const cfg = opts.config ?? getConfig();
  const wait = opts.sleepImpl ?? sleep;
  let lastError: ApiError | undefined;

  for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
    if (opts.signal?.aborted) throw new AbortError();
    try {
      return await fetchOnce(url, cfg, opts);
    } catch (err) {
      if (err instanceof AbortError) throw err;
      const apiErr = err instanceof ApiError ? err : new ApiError(String(err), null, true);
      lastError = apiErr;
      if (!apiErr.retryable || attempt === cfg.maxRetries) throw apiErr;

      const backoff = cfg.retryBaseMs * 2 ** attempt;
      const jitter = Math.floor(Math.random() * 250);
      const delayMs = Math.min(cfg.retryMaxMs, Math.max(backoff, apiErr.retryAfterMs ?? 0)) + jitter;
      opts.onRetry?.({
        attempt: attempt + 1,
        maxRetries: cfg.maxRetries,
        delayMs,
        reason: apiErr.message,
        rateLimited: apiErr.rateLimited,
      });
      await wait(delayMs, opts.signal);
    }
  }
  throw lastError ?? new ApiError('Ismeretlen hiba', null, false);
}
