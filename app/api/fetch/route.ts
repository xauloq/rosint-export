/**
 * GET /api/fetch — szerveroldali proxy az Arctic Shift / PullPush API-khoz.
 * A böngésző sosem hívja közvetlenül a külső API-kat, így nincs CORS-probléma.
 * Nincs adatbázis, nincs szerveroldali tárolás: minden kérés eredménye csak a válaszban él.
 *
 * Paraméterek: username, includePosts, includeComments, after, before, maxItems,
 *              subreddit, keyword, order (newest|oldest), cursor, stream (1 = NDJSON)
 *
 * Válaszok:
 *  - 400 + { error } érvénytelen bemenetnél
 *  - stream=1: application/x-ndjson, soronként egy StreamEvent (progress/items/warning/done)
 *  - egyébként: 200 + { items, count, partial, message, warnings, nextCursor, sourcesUsed }
 *    (üres találatnál is 200, üres listával és üzenettel)
 */
import type { NextRequest } from 'next/server';
import { collect } from '@/lib/collector';
import { getConfig } from '@/lib/config';
import { decodeCursor, type CollectorCursor } from '@/lib/cursor';
import { sortByCreatedAsc, dedupeRecords } from '@/lib/normalize';
import type { FetchSummary, RedditRecord, StreamEvent } from '@/lib/types';
import { parseFetchParams } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Vercel függvény max. futásideje (mp). A TIME_BUDGET_MS legyen ennél kisebb (alapból 50 s). */
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest): Promise<Response> {
  const cfg = getConfig();
  const sp = req.nextUrl.searchParams;
  const parsed = parseFetchParams(sp, cfg.maxItemsLimit);
  if (!parsed.ok) {
    return Response.json({ error: parsed.error, field: parsed.field }, { status: 400, headers: NO_STORE });
  }

  let cursor: CollectorCursor | null = null;
  const cursorRaw = sp.get('cursor');
  if (cursorRaw) {
    cursor = decodeCursor(cursorRaw);
    if (!cursor) return Response.json({ error: 'Érvénytelen cursor paraméter.' }, { status: 400, headers: NO_STORE });
  }

  // A kliens megszakítása (Abort gomb / bezárt lap) leállítja a külső kéréseket is.
  const controller = new AbortController();
  req.signal.addEventListener('abort', () => controller.abort(), { once: true });

  const generator = collect(parsed.params, { signal: controller.signal, cursor, config: cfg });

  if (sp.get('stream') === '1') {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        try {
          const { value, done } = await generator.next();
          if (done) {
            ctrl.close();
            return;
          }
          ctrl.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
        } catch (err) {
          const ev: StreamEvent = { event: 'error', message: err instanceof Error ? err.message : String(err) };
          ctrl.enqueue(encoder.encode(JSON.stringify(ev) + '\n'));
          ctrl.close();
        }
      },
      async cancel() {
        controller.abort();
        await generator.return(undefined);
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'X-Accel-Buffering': 'no',
        ...NO_STORE,
      },
    });
  }

  // Nem-stream mód: minden eseményt összegyűjtünk, és egyetlen JSON-t adunk vissza.
  const items: RedditRecord[] = [];
  let summary: FetchSummary | undefined;
  try {
    for await (const ev of generator) {
      if (ev.event === 'items') items.push(...ev.items);
      else if (ev.event === 'done') summary = ev.summary;
    }
  } catch (err) {
    return Response.json(
      { error: `Belső hiba: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500, headers: NO_STORE },
    );
  }

  const sorted = sortByCreatedAsc(dedupeRecords(items));
  return Response.json(
    {
      items: sorted,
      count: sorted.length,
      partial: summary?.partial ?? true,
      message: summary?.message ?? '',
      warnings: summary?.warnings ?? [],
      nextCursor: summary?.nextCursor ?? null,
      sourcesUsed: summary?.sourcesUsed ?? [],
    },
    { headers: NO_STORE },
  );
}
