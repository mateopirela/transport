// Upload of a freight CFDI (I5, D37), shared by `validate-carrier-cfdi` (the
// carrier's invoice to Fulmis) and `issue-client-cfdi` (Fulmis' invoice to
// the client, uploaded by the admin while the provider is `manual`).
//
//   POST multipart/form-data { tripId, xml, pdf? } with the user's JWT
//     → 200 { invoiceId, validation }
//     → 422 { error: 'invalid_cfdi', failures: [...] } (every failed rule)
//
// 1. The body is read with a hard limit (XML 1 MiB, PDF 5 MiB), never more.
// 2. The user comes from the JWT (Auth `/user`), never from the body, and is
//    rate limited (consume_rate_limit with the user's JWT). An upload only
//    admins make (Fulmis' CFDI to the client) also asks is_admin() with the
//    user's JWT, so the admin's session needs the second factor (R5, D46).
// 3. The XML is parsed without DTDs (packages/shared/src/freight/cfdi.ts) and
//    the PDF must start as a PDF.
// 4. check_freight_invoice_service (service role only) checks the uploader
//    and the rules that depend on the trip: issuer, receiver, total, MXN,
//    unique UUID, one invoice per side, not cancelled, client terms. It runs
//    also when the XML is a readable CFDI that breaks rules of form (or the PDF
//    is wrong), so every failed rule is told at once; an unreadable XML gets
//    only the parser's reason (and the PDF's).
// 5. Only then the files go to the private `invoices` bucket, under a random
//    name, and record_freight_invoice_service registers the invoice after
//    checking everything again under the ledger's lock. If it refuses, the
//    files are removed.
//
// AWS14: with STORAGE_BACKEND=aws (on Lambda) the files go straight from the
// client to S3, so a CFDI never hits Lambda's 6 MB request limit
// (./object-store.ts). Two JSON requests instead of the multipart one:
//
//   POST { step: 'sign', tripId, xmlSize, pdfSize? }
//     → 200 { xml: { path, url, headers }, pdf?: { … } }: presigned PUTs of
//       5 minutes under random names in `invoices/<trip>/<direction>/`, each
//       for that exact size and type, tagged as pending and owned by the
//       caller. Steps 1 and 2 above run first (the same limit is spent).
//   POST { step: 'submit', tripId, xmlPath, pdfPath? } after the PUTs
//     → the same answers as the multipart upload. The files must be the
//       caller's (owner metadata), within the limits, and are read from S3
//       for steps 3 and 4. Only then they are confirmed (the pending tag is
//       removed), get their storage.objects row
//       (storage_register_object_service) and record_freight_invoice_service
//       runs. A submit that stopped halfway can be repeated; one already
//       recorded answers with its invoice. A file uploaded and never
//       submitted, or refused by a rule, keeps the pending tag and the
//       bucket's lifecycle rule deletes it.
//
// Paths, tokens, URLs, RFCs and user ids never reach the logs.
import {
  CFDI_PDF_MAX_BYTES,
  CFDI_XML_MAX_BYTES,
  looksLikePdf,
  parseCfdi,
  type CfdiFields,
  type CfdiIssue,
} from '../../../packages/shared/src/freight/cfdi.ts';
import { createLogger, type Logger } from '../../../packages/shared/src/observability/logger.ts';
import {
  isAwsStorageBackend,
  objectKeyOf,
  type ObjectStore,
  type StoredFile,
} from './object-store.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type InvoiceDirection = 'fulmis_to_client' | 'carrier_to_fulmis';

export interface UploadDependencies {
  env: (name: string) => string | undefined;
  fetch: FetchLike;
  log?: Logger;
  /** Random object names (tests pass a fixed one). */
  randomUUID?: () => string;
  /** S3 (AWS14): only the Lambda entries pass it; used with STORAGE_BACKEND=aws. */
  files?: ObjectStore;
}

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-request-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'x-request-id',
};

/** Largest body accepted: both files plus the multipart overhead. */
export const MAX_BODY_BYTES = CFDI_XML_MAX_BYTES + CFDI_PDF_MAX_BYTES + 64 * 1024;

export const RATE_LIMIT_BUCKET = 'freight_invoice_upload';

/** The request-level failures; the rest come from the parser and the database. */
type RequestFailure = 'xml_missing' | 'pdf_missing' | 'pdf_invalid' | 'pdf_too_large';
export type UploadFailure = CfdiIssue | RequestFailure | string;

/**
 * The database's rule on a field the parser found invalid (and passed as
 * null): already told by the parser's reason, so it is not repeated.
 */
const REPEATED: readonly [keyof CfdiFields, string][] = [
  ['uuid', 'uuid_taken'],
  ['issuerRfc', 'issuer_mismatch'],
  ['receiverRfc', 'receiver_mismatch'],
  ['totalCents', 'total_mismatch'],
  ['currency', 'currency'],
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const FAILURE = /^[a-z_]{1,40}$/u;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      ...headers,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function invalid(failures: readonly UploadFailure[], status = 422): Response {
  return json({ error: 'invalid_cfdi', failures }, status);
}

/** PostgREST and Storage headers for a key: new secret keys go only in `apikey`. */
export function serviceHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

/**
 * The body, read up to `max` bytes. Null when it is larger: the read stops
 * there, so a huge or endless body is never buffered.
 */
export async function readLimitedBody(
  request: Request,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array(new ArrayBuffer(0));
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** The id of the JWT's user, or null when Auth does not accept the token. */
async function userIdOf(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
  fetch: FetchLike,
): Promise<string | null> {
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: 'GET',
    headers: { apikey: anonKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  const user = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return typeof user?.id === 'string' && UUID.test(user.id) ? user.id : null;
}

/**
 * Whether the JWT is an admin's session with the second factor: is_admin()
 * with the user's JWT (aal2, R5). Null when PostgREST fails.
 */
async function isAdminSession(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
  fetch: FetchLike,
): Promise<boolean | null> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: authorization, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) return response.status === 401 ? false : null;
  return (await response.json().catch(() => null)) === true;
}

/** One hit of the caller's limit; a Response when refused. */
async function consumeRateLimit(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
  fetch: FetchLike,
  log: Logger,
): Promise<Response | null> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/consume_rate_limit`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_bucket: RATE_LIMIT_BUCKET }),
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { code?: string };
    if (response.status === 401 || error.code === '42501') {
      return json({ error: 'unauthorized' }, 401);
    }
    log.error('consume_rate_limit failed', { status: response.status, code: error.code });
    return json({ error: 'upstream_error' }, 502);
  }
  const retryAfter: unknown = await response.json();
  if (typeof retryAfter !== 'number' || !Number.isInteger(retryAfter) || retryAfter < 0) {
    throw new Error('malformed rate limit answer');
  }
  return retryAfter > 0
    ? json({ error: 'rate_limited' }, 429, { 'Retry-After': String(retryAfter) })
    : null;
}

interface PostgrestError {
  code?: string;
  details?: string | null;
}

/** The failure codes in a PostgREST error's detail (`a,b,c`), if they look like codes. */
function failuresOf(error: PostgrestError): string[] {
  return (error.details ?? '').split(',').filter((code) => FAILURE.test(code));
}

export interface UploadOptions {
  direction: InvoiceDirection;
  /** Who issued it: `manual` for an uploaded CFDI. */
  provider: string;
  /** Whether the PDF is required (Fulmis' invoice: the client downloads it). */
  pdfRequired: boolean;
  /** Only an admin with the second factor uploads it (Fulmis' invoice, R5). */
  adminOnly?: boolean;
}

/** Seconds a presigned CFDI upload URL lives (S3, AWS14). */
export const DIRECT_UPLOAD_SECONDS = 300;

/** Largest JSON body of a direct-upload step (S3, AWS14). */
export const MAX_STEP_BYTES = 4096;

const CONTENT_TYPES = { xml: 'application/xml', pdf: 'application/pdf' } as const;

/** The files of one upload, as read from the form or from S3. */
interface UploadedFiles {
  xml: Uint8Array<ArrayBuffer> | 'missing' | 'too_large';
  pdf: Uint8Array<ArrayBuffer> | 'missing' | 'too_large';
}

/** What every request to the database during one upload shares. */
interface Context {
  deps: UploadDependencies;
  options: UploadOptions;
  log: Logger;
  userId: string;
  trip: string;
  dataUrl: string;
  /** The caller's own token: RLS decides what these requests see. */
  userHeaders: Record<string, string>;
  rpc: (name: string, args: Record<string, unknown>) => Promise<Response>;
}

/** A CFDI that passed every rule: what record_freight_invoice_service needs. */
interface Assessed {
  cfdi: CfdiFields & { issuedAt: string };
  fields: Record<string, unknown>;
  xml: Uint8Array<ArrayBuffer>;
  pdf: Uint8Array<ArrayBuffer> | null;
}

/**
 * Steps 3 and 4: the files' own rules, the parser and
 * check_freight_invoice_service. A Response tells every failed rule at once;
 * otherwise the CFDI is good to store.
 */
async function assess(ctx: Context, files: UploadedFiles): Promise<Response | Assessed> {
  const { options, log } = ctx;
  const failures: UploadFailure[] = [];
  if (files.xml === 'missing') failures.push('xml_missing');
  else if (files.xml === 'too_large') failures.push('too_large');
  let pdf: Uint8Array<ArrayBuffer> | null = null;
  if (files.pdf === 'missing') {
    if (options.pdfRequired) failures.push('pdf_missing');
  } else if (files.pdf === 'too_large') {
    failures.push('pdf_too_large');
  } else {
    pdf = files.pdf;
    if (!looksLikePdf(pdf)) failures.push('pdf_invalid');
  }

  if (typeof files.xml === 'string') return invalid(failures);
  const xml = files.xml;
  let parsed: ReturnType<typeof parseCfdi>;
  try {
    parsed = parseCfdi(new TextDecoder('utf-8', { fatal: true }).decode(xml));
  } catch {
    parsed = { ok: false, issues: ['malformed'] };
  }
  // An XML that is not a readable CFDI: its reason and the PDF's.
  if (!parsed.ok && !parsed.fields) return invalid([...parsed.issues, ...failures]);
  const read: CfdiFields = parsed.ok ? parsed.cfdi : (parsed.fields as CfdiFields);

  const fields = {
    p_user_id: ctx.userId,
    p_trip_id: ctx.trip,
    p_direction: options.direction,
    p_cfdi_uuid: read.uuid,
    p_issuer_rfc: read.issuerRfc,
    p_receiver_rfc: read.receiverRfc,
    p_total_cents: read.totalCents,
    p_currency: read.currency,
  };

  const checked = await ctx.rpc('check_freight_invoice_service', fields);
  if (!checked.ok) {
    const error = (await checked.json().catch(() => ({}))) as PostgrestError;
    // Unknown trip or no access to it: the same answer, nothing revealed.
    if (error.code === '42501') return json({ error: 'not_found' }, 404);
    log.error('check_freight_invoice_service failed', {
      status: checked.status,
      code: error.code,
    });
    return json({ error: 'upstream_error' }, 502);
  }
  const check = (await checked.json()) as { failures?: unknown };
  const ruleFailures = Array.isArray(check.failures)
    ? check.failures.filter((code): code is string => typeof code === 'string')
    : null;
  if (!ruleFailures) {
    log.error('check_freight_invoice_service returned an unexpected answer');
    return json({ error: 'upstream_error' }, 502);
  }
  // Every reason at once, each told once: the XML's, the trip's and the PDF's.
  const repeated = new Set(
    REPEATED.filter(([field]) => read[field] === null).map(([, failure]) => failure),
  );
  const all = new Set<UploadFailure>([
    ...(parsed.ok ? [] : parsed.issues),
    ...ruleFailures.filter((failure) => !repeated.has(failure)),
    ...failures,
  ]);
  if (!parsed.ok || all.size > 0) return invalid([...all]);
  return { cfdi: parsed.cfdi, fields, xml, pdf };
}

/**
 * Step 5's last call. `refused` runs when the database answered and did not
 * register the invoice (never when the call throws: it may have committed).
 */
async function record(
  ctx: Context,
  assessed: Assessed,
  xmlPath: string,
  pdfPath: string | null,
  refused: () => Promise<void>,
): Promise<Response> {
  const recorded = await ctx.rpc('record_freight_invoice_service', {
    ...assessed.fields,
    p_issued_at: assessed.cfdi.issuedAt,
    p_xml_path: xmlPath,
    p_pdf_path: pdfPath,
    p_provider: ctx.options.provider,
  });
  if (!recorded.ok) {
    const error = (await recorded.json().catch(() => ({}))) as PostgrestError;
    await refused();
    if (error.code === '42501') return json({ error: 'not_found' }, 404);
    if (error.code === '22023' || error.code === '23505') {
      const codes = failuresOf(error);
      return invalid(codes.length > 0 ? codes : ['uuid_taken']);
    }
    ctx.log.error('record_freight_invoice_service failed', {
      status: recorded.status,
      code: error.code,
    });
    return json({ error: 'upstream_error' }, 502);
  }
  const result = (await recorded.json().catch(() => null)) as {
    invoiceId?: unknown;
    validation?: unknown;
  } | null;
  const invoiceId = result?.invoiceId;
  if (typeof invoiceId !== 'string' || !UUID.test(invoiceId)) {
    ctx.log.error('record_freight_invoice_service returned an unexpected answer');
    return json({ error: 'upstream_error' }, 502);
  }
  return json({
    invoiceId,
    validation: result?.validation === 'validated' ? 'validated' : 'unvalidated',
  });
}

/** The multipart upload: the files come in the body and go to Supabase Storage. */
async function multipartUpload(
  base: Context,
  request: Request,
  contentType: string,
  serviceKey: string,
  supabaseUrl: string,
): Promise<Response> {
  const { deps, options, log } = base;
  const body = await readLimitedBody(request, MAX_BODY_BYTES);
  if (!body) return invalid(['too_large'], 413);
  let form: FormData;
  try {
    form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  const tripId = form.get('tripId');
  if (typeof tripId !== 'string' || !UUID.test(tripId)) {
    return json({ error: 'invalid_request' }, 400);
  }
  const ctx: Context = { ...base, trip: tripId.toLowerCase() };
  const xmlFile = form.get('xml');
  const pdfEntry = form.get('pdf');
  const pdfFile = pdfEntry instanceof File && pdfEntry.size > 0 ? pdfEntry : null;
  const files: UploadedFiles = {
    xml:
      !(xmlFile instanceof File) || xmlFile.size === 0
        ? 'missing'
        : xmlFile.size > CFDI_XML_MAX_BYTES
          ? 'too_large'
          : new Uint8Array(await xmlFile.arrayBuffer()),
    pdf: !pdfFile
      ? 'missing'
      : pdfFile.size > CFDI_PDF_MAX_BYTES
        ? 'too_large'
        : new Uint8Array(await pdfFile.arrayBuffer()),
  };
  const assessed = await assess(ctx, files);
  if (assessed instanceof Response) return assessed;

  // The files, under names nobody can guess or reuse.
  const name = deps.randomUUID ?? (() => crypto.randomUUID());
  const xmlPath = `${ctx.trip}/${options.direction}/${name()}.xml`;
  const pdfPath = assessed.pdf ? `${ctx.trip}/${options.direction}/${name()}.pdf` : null;
  const stored: string[] = [];
  const removeStored = async () => {
    if (stored.length === 0) return;
    const removed = await deps
      .fetch(`${supabaseUrl}/storage/v1/object/invoices`, {
        method: 'DELETE',
        headers: { ...serviceHeaders(serviceKey), 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: stored }),
      })
      .catch(() => null);
    if (!removed?.ok)
      log.warn('could not remove the stored invoice files', { count: stored.length });
  };
  // A failed or thrown upload is cleaned up with the files stored before it.
  // Storage may have kept the object of a request that threw: it is removed
  // too (by its unique name), since no invoice points to it yet.
  const store = async (path: string, bytes: Uint8Array<ArrayBuffer>, type: string) => {
    stored.push(path);
    try {
      const response = await deps.fetch(`${supabaseUrl}/storage/v1/object/invoices/${path}`, {
        method: 'POST',
        headers: { ...serviceHeaders(serviceKey), 'Content-Type': type, 'x-upsert': 'false' },
        body: bytes,
      });
      if (response.ok) return true;
      log.error('storage upload failed', { status: response.status });
    } catch (error) {
      log.error('storage upload failed', { error });
    }
    return false;
  };
  if (
    !(await store(xmlPath, assessed.xml, CONTENT_TYPES.xml)) ||
    (assessed.pdf && pdfPath && !(await store(pdfPath, assessed.pdf, CONTENT_TYPES.pdf)))
  ) {
    await removeStored();
    return json({ error: 'upstream_error' }, 502);
  }
  // If the call itself throws, the invoice may have been committed: its files
  // stay (an orphan file is harmless and unreadable; a lost one is not).
  return record(ctx, assessed, xmlPath, pdfPath, removeStored);
}

type DirectStep =
  | { step: 'sign'; xmlSize: number; pdfSize: number | null }
  | { step: 'submit'; xmlPath: string; pdfPath: string | null };

/** A direct-upload step of this trip, or null when it is malformed. */
function parseStep(raw: unknown, trip: string, direction: InvoiceDirection): DirectStep | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.tripId !== 'string' || body.tripId.toLowerCase() !== trip) return null;
  const size = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (body.step === 'sign') {
    const xmlSize = size(body.xmlSize);
    const pdfSize = body.pdfSize === undefined || body.pdfSize === null ? 0 : size(body.pdfSize);
    if (xmlSize === null || pdfSize === null) return null;
    return { step: 'sign', xmlSize, pdfSize: pdfSize > 0 ? pdfSize : null };
  }
  if (body.step === 'submit') {
    const folder = `${trip}/${direction}/`;
    const shape = (value: unknown, extension: 'xml' | 'pdf') =>
      typeof value === 'string' &&
      value.startsWith(folder) &&
      new RegExp(
        `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.${extension}$`,
        'u',
      ).test(value.slice(folder.length));
    if (!shape(body.xmlPath, 'xml')) return null;
    const pdfPath = body.pdfPath === undefined || body.pdfPath === null ? null : body.pdfPath;
    if (pdfPath !== null && !shape(pdfPath, 'pdf')) return null;
    return { step: 'submit', xmlPath: body.xmlPath as string, pdfPath: pdfPath as string | null };
  }
  return null;
}

/** `sign`: presigned PUTs for the files of the upload. */
async function signUpload(
  ctx: Context,
  files: ObjectStore,
  step: Extract<DirectStep, { step: 'sign' }>,
): Promise<Response> {
  const failures: UploadFailure[] = [];
  if (step.xmlSize === 0) failures.push('xml_missing');
  else if (step.xmlSize > CFDI_XML_MAX_BYTES) failures.push('too_large');
  if (step.pdfSize !== null && step.pdfSize > CFDI_PDF_MAX_BYTES) failures.push('pdf_too_large');
  if (failures.length > 0) return invalid(failures);

  const name = ctx.deps.randomUUID ?? (() => crypto.randomUUID());
  const sign = async (kind: 'xml' | 'pdf', size: number) => {
    const path = `${ctx.trip}/${ctx.options.direction}/${name()}.${kind}`;
    const upload = await files.presignPut({
      key: objectKeyOf('invoices', path),
      contentType: CONTENT_TYPES[kind],
      size,
      owner: ctx.userId,
      expiresIn: DIRECT_UPLOAD_SECONDS,
    });
    return { path, url: upload.url, headers: upload.headers };
  };
  const xml = await sign('xml', step.xmlSize);
  const pdf = step.pdfSize !== null ? await sign('pdf', step.pdfSize) : null;
  return json({ xml, ...(pdf ? { pdf } : {}), expiresIn: DIRECT_UPLOAD_SECONDS });
}

/** A file of a `submit`, read from S3 within its limit; null when it is not the caller's. */
async function readUploaded(
  ctx: Context,
  files: ObjectStore,
  path: string | null,
  kind: 'xml' | 'pdf',
): Promise<{ value: UploadedFiles['xml']; stored: StoredFile | null } | null> {
  if (path === null) return { value: 'missing', stored: null };
  const key = objectKeyOf('invoices', path);
  const stored = await files.head(key);
  if (!stored || stored.size === 0) return { value: 'missing', stored: null };
  // Someone else's file, or one not uploaded through `sign`: nothing revealed.
  if (stored.owner !== ctx.userId || stored.contentType !== CONTENT_TYPES[kind]) return null;
  const max = kind === 'xml' ? CFDI_XML_MAX_BYTES : CFDI_PDF_MAX_BYTES;
  if (stored.size > max) return { value: 'too_large', stored: null };
  const bytes = await files.read(key, max);
  if (!bytes) return { value: 'too_large', stored: null };
  return { value: bytes, stored };
}

/** `submit`: the uploaded files, checked, confirmed and recorded. */
async function submitUpload(
  ctx: Context,
  files: ObjectStore,
  step: Extract<DirectStep, { step: 'submit' }>,
): Promise<Response> {
  const xml = await readUploaded(ctx, files, step.xmlPath, 'xml');
  const pdf = await readUploaded(ctx, files, step.pdfPath, 'pdf');
  if (!xml || !pdf) return json({ error: 'not_found' }, 404);
  if (xml.stored) {
    const done = await recordedInvoice(ctx, step.xmlPath);
    if (done) return done;
  }
  const assessed = await assess(ctx, { xml: xml.value, pdf: pdf.value });
  if (assessed instanceof Response) return assessed;

  const kept: [string, StoredFile][] = [[step.xmlPath, xml.stored as StoredFile]];
  if (assessed.pdf && step.pdfPath && pdf.stored) kept.push([step.pdfPath, pdf.stored]);
  // The tag first: once a file has its row it must never be deleted by the
  // lifecycle rule. Removing the tag twice (a retried submit) is harmless.
  for (const [path] of kept) await files.confirm(objectKeyOf('invoices', path));
  for (const [path, stored] of kept) {
    const response = await ctx.rpc('storage_register_object_service', {
      p_bucket: 'invoices',
      p_name: path,
      p_owner: ctx.userId,
      p_size: stored.size,
      p_mimetype: stored.contentType,
      p_etag: stored.etag,
    });
    const outcome: unknown = response.ok ? await response.json().catch(() => null) : null;
    // 'exists': an earlier submit got this far and stopped. This one resumes.
    if (outcome !== 'registered' && outcome !== 'exists') {
      ctx.log.error('storage_register_object_service failed', { status: response.status });
      return json({ error: 'upstream_error' }, 502);
    }
  }
  // If the database refuses now, the files stay: the pending tag never goes
  // back on, because another submit of the same files may have recorded them.
  // Nobody can read a file that no invoice points to.
  return record(ctx, assessed, step.xmlPath, assessed.pdf ? step.pdfPath : null, () =>
    Promise.resolve(),
  );
}

/**
 * The invoice already recorded with this XML, as the answer of a `submit`
 * (its first answer was lost); null when there is none the caller can read.
 * Read with the user's token, so RLS applies their access of today: someone
 * who uploaded the file and left the company gets nothing here, and then
 * check_freight_invoice_service refuses them.
 */
async function recordedInvoice(ctx: Context, xmlPath: string): Promise<Response | null> {
  const response = await ctx.deps.fetch(
    `${ctx.dataUrl}/rest/v1/freight_invoices?select=id,validation&xml_path=eq.${encodeURIComponent(xmlPath)}`,
    { method: 'GET', headers: ctx.userHeaders },
  );
  const rows: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (!Array.isArray(rows)) {
    ctx.log.error('freight_invoices lookup failed', { status: response.status });
    return json({ error: 'upstream_error' }, 502);
  }
  const row = rows[0] as { id?: unknown; validation?: unknown } | undefined;
  if (!row) return null;
  return json({
    invoiceId: row.id,
    validation: row.validation === 'validated' ? 'validated' : 'unvalidated',
  });
}

/** The direct upload to S3 (AWS14): `sign` or `submit`. */
async function directUpload(ctx: Context, files: ObjectStore, raw: unknown): Promise<Response> {
  const step = parseStep(raw, ctx.trip, ctx.options.direction);
  if (!step) return json({ error: 'invalid_request' }, 400);
  return step.step === 'sign' ? signUpload(ctx, files, step) : submitUpload(ctx, files, step);
}

/** The trip of a request, read before the session checks; null when malformed. */
async function tripOf(
  request: Request,
  direct: boolean,
): Promise<{ trip: string; body: unknown } | null> {
  if (!direct) return { trip: '', body: null };
  const bytes = await readLimitedBody(request, MAX_STEP_BYTES);
  if (!bytes) return null;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const tripId = (body as { tripId?: unknown } | null)?.tripId;
  if (typeof tripId !== 'string' || !UUID.test(tripId)) return null;
  return { trip: tripId.toLowerCase(), body };
}

/** Takes a CFDI upload of the trip in `options.direction`. */
export async function handleCfdiUpload(
  request: Request,
  deps: UploadDependencies,
  options: UploadOptions,
): Promise<Response> {
  const log = deps.log ?? createLogger({ service: 'cfdi-upload' });
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);

  const supabaseUrl = deps.env('SUPABASE_URL');
  const anonKey = deps.env('SUPABASE_ANON_KEY');
  const serviceKey = deps.env('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: 'not_configured' }, 500);
  // S3 asked for but no store (the Deno runtime, or a misconfigured Lambda):
  // never fall back to Supabase Storage.
  const files = isAwsStorageBackend(deps.env('STORAGE_BACKEND')) ? (deps.files ?? null) : undefined;
  if (files === null) return json({ error: 'not_configured' }, 500);

  const contentType = request.headers.get('Content-Type') ?? '';
  const type = contentType.toLowerCase();
  // On S3 the files never travel in the request: only the JSON steps.
  if (files ? !type.startsWith('application/json') : !type.startsWith('multipart/form-data')) {
    return json({ error: files ? 'direct_upload_required' : 'invalid_request' }, 400);
  }
  const direct = await tripOf(request, Boolean(files));
  if (!direct) return json({ error: 'invalid_request' }, 400);

  // The session and the limit first: every request that reaches the body,
  // valid or not, spends one of the caller's uploads.
  try {
    const userId = await userIdOf(supabaseUrl, anonKey, authorization, deps.fetch);
    if (!userId) return json({ error: 'unauthorized' }, 401);
    if (options.adminOnly) {
      const admin = await isAdminSession(supabaseUrl, anonKey, authorization, deps.fetch);
      if (admin === null) {
        log.error('is_admin failed');
        return json({ error: 'upstream_error' }, 502);
      }
      // The same answer as a trip the caller cannot reach: nothing revealed.
      if (!admin) return json({ error: 'not_found' }, 404);
    }
    const refusal = await consumeRateLimit(supabaseUrl, anonKey, authorization, deps.fetch, log);
    if (refusal) return refusal;

    const ctx: Context = {
      deps,
      options,
      log,
      userId,
      trip: direct.trip,
      dataUrl: supabaseUrl,
      userHeaders: { apikey: anonKey, Authorization: authorization },
      rpc: (name, args) =>
        deps.fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
          method: 'POST',
          headers: { ...serviceHeaders(serviceKey), 'Content-Type': 'application/json' },
          body: JSON.stringify(args),
        }),
    };
    if (files) return await directUpload(ctx, files, direct.body);
    return await multipartUpload(ctx, request, contentType, serviceKey, supabaseUrl);
  } catch (error) {
    log.error('cfdi upload failed', { error });
    return json({ error: 'upstream_error' }, 502);
  }
}
