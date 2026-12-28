// Edge Function `import-sat-lists` (W1, D58): loads a public list of the SAT
// (69-B or "no localizados") into sat_listed_taxpayers, so the admin sees
// whether the RFC of a company is on it.
//
//   POST { "list": "69b" | "not_located" }, header
//   `x-dispatch-secret: $NOTIFICATIONS_DISPATCH_SECRET` (the one of the
//   functions pg_cron calls). invoke_sat_list_imports asks for both once a day.
//
// The file is read as a stream and saved in batches, never held whole, with a
// limit of bytes. Nobody reads the rows until the import ends well: if the
// SAT does not answer, the format changed or too many rows cannot be read,
// the import is recorded as failed and the list stays as it was. Neither the
// logs nor the table of imports carry the content of the file.
import { createLogger, type Logger } from '../../../packages/shared/src/observability/logger.ts';
import { SAT_LISTS, type SatList } from '../../../packages/shared/src/sat-lists.ts';
import { CsvFormatError, csvRecords } from './csv.ts';
import { listDateOf, SAT_LIST_SOURCES, type ListedRow } from './lists.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface Dependencies {
  env: (name: string) => string | undefined;
  fetch: FetchLike;
  log?: Logger;
  /** Limits, smaller in the tests. */
  maxBytes?: number;
  batchSize?: number;
}

/** The files weigh about 4.5 MB each (December 2026). */
export const MAX_BYTES = 30 * 1024 * 1024;
export const BATCH_SIZE = 2_000;
/** The header comes after at most a few lines of text. */
const HEADER_WITHIN = 10;
/** More unreadable rows than this share of the file: the format changed. */
const MAX_SKIPPED_SHARE = 0.1;
const DOWNLOAD_TIMEOUT_MS = 90_000;
const REQUEST_TIMEOUT_MS = 15_000;
const defaultLog = createLogger({ service: 'import-sat-lists' });

/** Why an import failed: what sat_list_imports.error keeps. */
type ImportFailure = 'download_failed' | 'too_large' | 'format_changed' | 'save_failed';

class ImportError extends Error {
  constructor(
    readonly reason: ImportFailure,
    detail: string,
  ) {
    super(detail);
    this.name = 'ImportError';
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Constant-time comparison of two secrets (through their SHA-256). */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Headers of a service-role call: new secret keys go only in `apikey`. */
function serviceHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_')
    ? { apikey: key, 'Content-Type': 'application/json' }
    : { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

function createRpc(supabaseUrl: string, key: string, fetch: FetchLike): Rpc {
  return async (fn, args) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: serviceHeaders(key),
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${fn} failed with ${response.status}`);
    }
    return (await response.json()) as unknown;
  };
}

/** The SAT writes windows-1252; UTF-8 only if the file says so with its byte order mark. */
const decoderFor = (head: Uint8Array) =>
  new TextDecoder(
    head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 'utf-8' : 'windows-1252',
  );

/** The text of the file in chunks; stops past `maxBytes`. */
async function* decoded(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): AsyncGenerator<string> {
  let decoder: TextDecoder | null = null;
  // The first bytes, until there are three to look for the mark: a chunk may
  // bring fewer.
  let head = new Uint8Array(0);
  let bytes = 0;
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new ImportError('too_large', `more than ${maxBytes} bytes`);
    if (decoder) {
      yield decoder.decode(chunk, { stream: true });
      continue;
    }
    const joined = new Uint8Array(head.length + chunk.length);
    joined.set(head);
    joined.set(chunk, head.length);
    head = joined;
    if (head.length < 3) continue;
    decoder = decoderFor(head);
    yield decoder.decode(head, { stream: true });
  }
  yield decoder ? decoder.decode() : decoderFor(head).decode(head);
}

interface Loaded {
  rows: number;
  skipped: number;
  listDate: string | null;
}

async function load(
  list: SatList,
  importId: string,
  rpc: Rpc,
  deps: Dependencies,
): Promise<Loaded> {
  const source = SAT_LIST_SOURCES[list];
  const maxBytes = deps.maxBytes ?? MAX_BYTES;
  const batchSize = deps.batchSize ?? BATCH_SIZE;

  let response: Response;
  try {
    response = await deps.fetch(deps.env(source.urlVariable) || source.url, {
      headers: { Accept: 'text/csv, application/octet-stream' },
      redirect: 'error',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ImportError('download_failed', error instanceof Error ? error.name : 'fetch failed');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new ImportError('download_failed', `status ${response.status}`);
  }

  // When the file changed, unless the file itself says its date.
  const modified = Date.parse(response.headers.get('last-modified') ?? '');
  let listDate = Number.isNaN(modified) ? null : new Date(modified).toISOString().slice(0, 10);
  let read: ((record: readonly string[]) => ListedRow | null) | null = null;
  let seen = 0;
  let rows = 0;
  let skipped = 0;
  let batch: ListedRow[] = [];

  const save = async () => {
    if (batch.length === 0) return;
    const p_rows = batch;
    batch = [];
    try {
      await rpc('add_sat_list_rows_service', { p_import_id: importId, p_rows });
    } catch (error) {
      throw new ImportError('save_failed', error instanceof Error ? error.message : 'rpc failed');
    }
    rows += p_rows.length;
  };

  try {
    for await (const record of csvRecords(decoded(response.body, maxBytes))) {
      if (!read) {
        seen += 1;
        read = source.columns(record);
        if (!read) {
          listDate = listDateOf(record.join(' ')) ?? listDate;
          if (seen >= HEADER_WITHIN) throw new ImportError('format_changed', 'no known header');
        }
        continue;
      }
      const row = read(record);
      if (!row) {
        skipped += 1;
        continue;
      }
      batch.push(row);
      if (batch.length >= batchSize) await save();
    }
  } catch (error) {
    if (error instanceof ImportError) throw error;
    if (error instanceof CsvFormatError) throw new ImportError('format_changed', error.message);
    // The connection dropped halfway.
    throw new ImportError('download_failed', error instanceof Error ? error.name : 'read failed');
  }
  if (!read) throw new ImportError('format_changed', 'no known header');
  if (skipped > (rows + batch.length + skipped) * MAX_SKIPPED_SHARE) {
    throw new ImportError('format_changed', `${skipped} rows without an RFC`);
  }
  await save();
  return { rows, skipped, listDate };
}

export async function handleImport(request: Request, deps: Dependencies): Promise<Response> {
  const log = deps.log ?? defaultLog;
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const secret = deps.env('NOTIFICATIONS_DISPATCH_SECRET');
  const supabaseUrl = deps.env('SUPABASE_URL');
  const serviceKey = deps.env('SUPABASE_SERVICE_ROLE_KEY');
  // Fail closed: without its secrets nobody can call it.
  if (!secret || !supabaseUrl || !serviceKey) return json({ error: 'not_configured' }, 503);
  if (!(await sameSecret(request.headers.get('x-dispatch-secret') ?? '', secret))) {
    return json({ error: 'unauthorized' }, 401);
  }

  const body = (await request.json().catch(() => null)) as { list?: unknown } | null;
  const list = SAT_LISTS.find((candidate) => candidate === body?.list);
  if (!list) return json({ error: 'invalid_list' }, 400);

  const rpc = createRpc(supabaseUrl, serviceKey, deps.fetch);
  let importId: string;
  try {
    const retryAfter = await rpc('consume_service_rate_limit', {
      p_bucket: 'import-sat-lists',
      p_subject: 'import-sat-lists',
    });
    if (typeof retryAfter !== 'number') throw new Error('malformed rate limit answer');
    if (retryAfter > 0) return json({ error: 'rate_limited', retryAfter }, 429);
    const id = await rpc('begin_sat_list_import_service', { p_list: list });
    if (typeof id !== 'string') throw new Error('malformed import id');
    importId = id;
  } catch (error) {
    log.error('import not started', { list, error });
    return json({ error: 'upstream_error' }, 502);
  }

  let loaded: Loaded | null = null;
  let failure: ImportFailure | null = null;
  try {
    loaded = await load(list, importId, rpc, deps);
  } catch (error) {
    failure = error instanceof ImportError ? error.reason : 'save_failed';
    log.error('import failed, the list stays as it was', { list, reason: failure, error });
  }

  try {
    const outcome = await rpc('finish_sat_list_import_service', {
      p_import_id: importId,
      p_list_date: loaded?.listDate ?? null,
      p_skipped_count: loaded?.skipped ?? 0,
      p_error: failure,
    });
    if (failure) return json({ error: failure, list }, 502);
    if (outcome !== 'completed') {
      // Empty, or less than half of the list it would replace.
      log.error('import refused, the list stays as it was', { list, rows: loaded?.rows });
      return json({ error: 'too_few_rows', list }, 502);
    }
  } catch (error) {
    // The import is left running and the next one closes it as abandoned.
    log.error('import not finished, the list stays as it was', { list, error });
    return json({ error: 'upstream_error', list }, 502);
  }

  log.info('list imported', { list, rows: loaded?.rows, skipped: loaded?.skipped });
  return json({ list, rows: loaded?.rows, skipped: loaded?.skipped, listDate: loaded?.listDate });
}
