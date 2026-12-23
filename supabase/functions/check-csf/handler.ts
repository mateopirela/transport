// Edge Function `check-csf` (M3, M-D3): checks one Constancia de Situación
// Fiscal that waits for review against the SAT.
//
//   POST {}, header `x-dispatch-secret: $NOTIFICATIONS_DISPATCH_SECRET` (the
//   one of the functions pg_cron calls; invoke_csf_checks asks for it, and only
//   while the switch verification.csf_check is not `off`).
//
// It takes no argument: Postgres picks the document (claim_csf_check_service)
// and hands a one-use token. This reads the stored file itself (its QR and its
// text), asks the SAT and gives Postgres what it found. It approves nothing:
// finish_csf_check_service adds its own conditions on the locked rows and
// decides. Logs carry the document's id and codes, never an RFC, a name, an
// address of the SAT or the content of the file.
import {
  compareCsf,
  csfValidatorQuery,
  readPrintedCsf,
  type CsfValidatorQuery,
  type CsfVerdict,
  type SatValidatorAnswer,
} from '../../../packages/shared/src/csf-check.ts';
import { createLogger, type Logger } from '../../../packages/shared/src/observability/logger.ts';
import { fileKind, MAX_FILE_BYTES, readFile, type FileContent, type FileKind } from './file.ts';
import { askSat, SatUnreachable, type FetchLike } from './sat.ts';

export interface Dependencies {
  env: (name: string) => string | undefined;
  fetch: FetchLike;
  log?: Logger;
  now?: () => Date;
  /** Reads the file; replaced in the tests that are not about files. */
  read?: (bytes: Uint8Array, kind: FileKind) => Promise<FileContent>;
}

interface Claim {
  document_id: string;
  token: string;
  storage_path: string;
  rfc: string;
  legal_name: string;
}

const REQUEST_TIMEOUT_MS = 15_000;
const defaultLog = createLogger({ service: 'check-csf' });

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
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

function parseClaim(raw: unknown): Claim | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const fields = ['document_id', 'token', 'storage_path', 'rfc', 'legal_name'] as const;
  return fields.every((field) => typeof row[field] === 'string') ? (row as unknown as Claim) : null;
}

/** The stored file, or `too_large`. Throws when Storage does not answer. */
async function download(
  supabaseUrl: string,
  key: string,
  path: string,
  fetch: FetchLike,
): Promise<Uint8Array | 'too_large'> {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${supabaseUrl}/storage/v1/object/documents/${encoded}`, {
    headers: serviceHeaders(key),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`storage answered ${response.status}`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_FILE_BYTES) return 'too_large';
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/** `YYYY-MM-DD` in Mexico City. */
const dayInMexico = (now: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(now);

interface Finding extends CsfVerdict {
  query?: CsfValidatorQuery;
}

const unreadable = (reason: CsfVerdict['reasons'][number]): Finding => ({
  state: 'unreadable',
  reasons: [reason],
});

/** The one validator address of the file; a second, different one makes it ambiguous. */
function queryOf(qrs: readonly string[]): CsfValidatorQuery | Finding {
  if (qrs.length === 0) return unreadable('qr_not_found');
  const queries = qrs.flatMap((qr) => csfValidatorQuery(qr) ?? []);
  const [first] = queries;
  if (!first) return unreadable('qr_not_validator');
  return queries.some(({ url }) => url !== first.url) ? unreadable('qr_ambiguous') : first;
}

async function inspect(
  claim: Claim,
  bytes: Uint8Array | 'too_large',
  deps: Dependencies,
  log: Logger,
): Promise<Finding> {
  if (bytes === 'too_large') return unreadable('file_too_large');
  const kind = fileKind(bytes);
  if (!kind) return unreadable('file_unsupported');
  let content: FileContent;
  try {
    content = await (deps.read ?? readFile)(bytes, kind);
  } catch {
    // The message of the parser may quote the file: it is not logged.
    log.warn('file not readable', { documentId: claim.document_id, kind });
    return unreadable('file_unreadable');
  }
  const query = queryOf(content.qrs);
  if ('state' in query) return query;

  const company = { rfc: claim.rfc, legalName: claim.legal_name };
  // The QR is of another taxpayer: the SAT is not asked about them.
  if (query.rfc !== company.rfc) return { state: 'mismatch', reasons: ['qr_rfc_mismatch'], query };

  let sat: SatValidatorAnswer;
  try {
    sat = await askSat(query.url, deps.fetch);
  } catch (error) {
    const detail = error instanceof SatUnreachable ? error.message : 'failed';
    log.warn('the SAT did not answer', { documentId: claim.document_id, detail });
    return { state: 'unreachable', reasons: ['sat_unreachable'], query };
  }
  const printed = readPrintedCsf(content.text);
  // Another QR next to the validator's may be the one a person scans.
  const doubtful = content.doubtful || content.qrs.some((qr) => !csfValidatorQuery(qr));
  const today = dayInMexico(deps.now?.() ?? new Date());
  return { ...compareCsf({ company, query, sat, printed, doubtful, today }), query };
}

export async function handleCheckCsf(request: Request, deps: Dependencies): Promise<Response> {
  const log = deps.log ?? defaultLog;
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const secret = deps.env('NOTIFICATIONS_DISPATCH_SECRET');
  const supabaseUrl = deps.env('SUPABASE_URL');
  const key = deps.env('SUPABASE_SERVICE_ROLE_KEY');
  // Fail closed: without its secrets nobody can call it.
  if (!secret || !supabaseUrl || !key) return json({ error: 'not_configured' }, 503);
  if (!(await sameSecret(request.headers.get('x-dispatch-secret') ?? '', secret))) {
    return json({ error: 'unauthorized' }, 401);
  }

  const rpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const response = await deps.fetch(`${supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { ...serviceHeaders(key), 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${fn} failed with ${response.status}`);
    }
    return (await response.json()) as unknown;
  };

  let claim: Claim | null;
  try {
    const retryAfter = await rpc('consume_service_rate_limit', {
      p_bucket: 'check-csf',
      p_subject: 'check-csf',
    });
    if (typeof retryAfter !== 'number') throw new Error('malformed rate limit answer');
    if (retryAfter > 0) return json({ error: 'rate_limited', retryAfter }, 429);
    const raw = await rpc('claim_csf_check_service', {});
    // The switch is off or nothing waits.
    if (raw === null) return json({ checked: 0 });
    claim = parseClaim(raw);
    if (!claim) throw new Error('malformed claim');
  } catch (error) {
    log.error('check not started', { error });
    return json({ error: 'upstream_error' }, 502);
  }

  try {
    const bytes = await download(supabaseUrl, key, claim.storage_path, deps.fetch);
    const finding = await inspect(claim, bytes, deps, log);
    const outcome = await rpc('finish_csf_check_service', {
      p_document_id: claim.document_id,
      p_token: claim.token,
      p_state: finding.state,
      p_reasons: finding.reasons,
      p_qr_url: finding.query?.url ?? null,
    });
    log.info('constancia checked', {
      documentId: claim.document_id,
      state: finding.state,
      reasons: finding.reasons,
      outcome,
    });
    return json({ checked: 1, state: finding.state, outcome });
  } catch (error) {
    // The claim expires and the document is tried again, or left to the reviewers.
    log.error('check not finished', { documentId: claim.document_id, error });
    return json({ error: 'upstream_error' }, 502);
  }
}
