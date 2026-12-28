// deno test supabase/functions/validate-carrier-cfdi — the direct upload to S3
// of ../_shared/cfdi-upload.ts (AWS14, STORAGE_BACKEND=aws): `sign`, the PUTs
// (simulated in memory) and `submit`. No network, no keys.
import assert from 'node:assert/strict';

import { syntheticCfdi } from '../../../packages/shared/src/freight/cfdi-fixtures.ts';
import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { DIRECT_UPLOAD_SECONDS, type UploadDependencies } from '../_shared/cfdi-upload.ts';
import type { ObjectStore, StoredFile } from '../_shared/object-store.ts';
import { handleValidateCarrierCfdi } from './handler.ts';

const USER = 'a3600000-0000-4000-8000-000000000001';
const OTHER = 'a3600000-0000-4000-8000-000000000002';
const TRIP = 'b3600000-0000-4000-8000-000000000001';
const INVOICE = 'c3600000-0000-4000-8000-000000000001';
const XML_NAME = 'd3600000-0000-4000-8000-000000000001';
const PDF_NAME = 'd3600000-0000-4000-8000-000000000002';
const XML_PATH = `${TRIP}/carrier_to_fulmis/${XML_NAME}.xml`;
const PDF_PATH = `${TRIP}/carrier_to_fulmis/${PDF_NAME}.pdf`;
const XML = new TextEncoder().encode(syntheticCfdi());
const PDF = new TextEncoder().encode('%PDF-1.7\n%synthetic\n');

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Answer = () => Response | Promise<Response>;

/** An S3 folder in memory: objects with their owner, type and pending tag. */
function memoryStore() {
  const objects = new Map<
    string,
    StoredFile & { bytes: Uint8Array<ArrayBuffer>; pending: boolean }
  >();
  const signed: { key: string; contentType: string; size: number; owner: string }[] = [];
  const events: string[] = [];
  const store: ObjectStore = {
    presignGet: () => Promise.reject(new Error('not used')),
    presignPut: (input) => {
      signed.push(input);
      return Promise.resolve({
        url: `https://files.test/${input.key}?sig`,
        headers: { 'Content-Type': input.contentType, 'If-None-Match': '*', 'x-amz-tagging': 'p' },
      });
    },
    head: (key) => Promise.resolve(objects.get(key) ?? null),
    read: (key, max) => {
      const object = objects.get(key);
      return Promise.resolve(object && object.bytes.byteLength <= max ? object.bytes : null);
    },
    confirm: (key) => {
      events.push(`confirm ${key}`);
      const object = objects.get(key);
      if (object) object.pending = false;
      return Promise.resolve();
    },
  };
  /** What a client's PUT to a signed URL leaves in S3. */
  const put = (path: string, bytes: Uint8Array<ArrayBuffer>, contentType: string, owner = USER) =>
    objects.set(`invoices/${path}`, {
      bytes,
      size: bytes.byteLength,
      contentType,
      etag: 'etag',
      owner,
      pending: true,
    });
  return { store, objects, signed, events, put };
}

function setup(
  options: { check?: Answer; record?: Answer; register?: Answer; recorded?: Answer } = {},
) {
  const calls: { url: string; body: unknown; authorization: string | null }[] = [];
  const lines: string[] = [];
  const s3 = memoryStore();
  const names = [XML_NAME, PDF_NAME];
  let next = 0;
  const env: Record<string, string> = {
    SUPABASE_URL: 'http://data.test',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    STORAGE_BACKEND: 'aws',
  };
  const deps: UploadDependencies = {
    env: (name) => env[name],
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    randomUUID: () => names[next++ % names.length] as string,
    files: s3.store,
    fetch: async (url, init) => {
      calls.push({
        url,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
        authorization: new Headers(init.headers).get('Authorization'),
      });
      if (url.endsWith('/auth/v1/user')) return ok({ id: USER });
      if (url.endsWith('/rpc/consume_rate_limit')) return ok(0);
      if (url.endsWith('/rpc/check_freight_invoice_service')) {
        return (options.check ?? (() => ok({ failures: [] })))();
      }
      if (url.endsWith('/rpc/storage_register_object_service')) {
        return (options.register ?? (() => ok('registered')))();
      }
      if (url.includes('/rest/v1/freight_invoices?')) return (options.recorded ?? (() => ok([])))();
      if (url.endsWith('/rpc/record_freight_invoice_service')) {
        return (options.record ?? (() => ok({ invoiceId: INVOICE, validation: 'validated' })))();
      }
      throw new Error(`unexpected ${url}`);
    },
  };
  return { deps, calls, lines, s3 };
}

function step(body: unknown, contentType = 'application/json'): Request {
  return new Request('http://functions.test/validate-carrier-cfdi', {
    method: 'POST',
    headers: { Authorization: 'Bearer user-jwt', 'Content-Type': contentType },
    body: JSON.stringify(body),
  });
}

Deno.test('sign: presigned PUTs under random names of the trip, for the exact sizes', async () => {
  const { deps, s3, calls } = setup();
  const response = await handleValidateCarrierCfdi(
    step({ step: 'sign', tripId: TRIP, xmlSize: XML.byteLength, pdfSize: PDF.byteLength }),
    deps,
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.xml.path, XML_PATH);
  assert.equal(body.pdf.path, PDF_PATH);
  assert.equal(body.xml.url, `https://files.test/invoices/${XML_PATH}?sig`);
  assert.equal(body.xml.headers['x-amz-tagging'], 'p');
  assert.equal(body.expiresIn, DIRECT_UPLOAD_SECONDS);
  assert.deepEqual(s3.signed, [
    {
      key: `invoices/${XML_PATH}`,
      contentType: 'application/xml',
      size: XML.byteLength,
      owner: USER,
      expiresIn: DIRECT_UPLOAD_SECONDS,
    },
    {
      key: `invoices/${PDF_PATH}`,
      contentType: 'application/pdf',
      size: PDF.byteLength,
      owner: USER,
      expiresIn: DIRECT_UPLOAD_SECONDS,
    },
  ]);
  // The session and the limit, as for the multipart upload.
  assert.ok(calls.some((c) => c.url.endsWith('/auth/v1/user')));
  assert.ok(calls.some((c) => c.url.endsWith('/rpc/consume_rate_limit')));
});

Deno.test('sign: refuses files over the limits, an empty XML and another trip shape', async () => {
  const { deps, s3 } = setup();
  const big = await handleValidateCarrierCfdi(
    step({ step: 'sign', tripId: TRIP, xmlSize: 2_000_000, pdfSize: 6_000_000 }),
    deps,
  );
  assert.equal(big.status, 422);
  assert.deepEqual((await big.json()).failures, ['too_large', 'pdf_too_large']);
  const empty = await handleValidateCarrierCfdi(
    step({ step: 'sign', tripId: TRIP, xmlSize: 0 }),
    deps,
  );
  assert.deepEqual((await empty.json()).failures, ['xml_missing']);
  for (const body of [
    { step: 'sign', tripId: 'nope', xmlSize: 10 },
    { step: 'sign', tripId: TRIP, xmlSize: -1 },
    { step: 'sign', tripId: TRIP, xmlSize: 1.5 },
    { step: 'other', tripId: TRIP },
  ]) {
    assert.equal((await handleValidateCarrierCfdi(step(body), deps)).status, 400);
  }
  assert.equal(s3.signed.length, 0);
});

Deno.test('on S3 the multipart upload is refused: the files never travel to Lambda', async () => {
  const { deps, calls } = setup();
  const response = await handleValidateCarrierCfdi(
    step({ tripId: TRIP }, 'multipart/form-data; boundary=x'),
    deps,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'direct_upload_required' });
  assert.equal(calls.length, 0);
});

Deno.test(
  'submit: reads the files from S3, confirms, registers them and records the invoice',
  async () => {
    const { deps, s3, calls } = setup();
    s3.put(XML_PATH, XML, 'application/xml');
    s3.put(PDF_PATH, PDF, 'application/pdf');
    const response = await handleValidateCarrierCfdi(
      step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH, pdfPath: PDF_PATH }),
      deps,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { invoiceId: INVOICE, validation: 'validated' });
    assert.equal(s3.objects.get(`invoices/${XML_PATH}`)?.pending, false);
    assert.equal(s3.objects.get(`invoices/${PDF_PATH}`)?.pending, false);

    const registered = calls.filter((c) => c.url.endsWith('storage_register_object_service'));
    assert.deepEqual(
      registered.map((c) => c.body),
      [
        {
          p_bucket: 'invoices',
          p_name: XML_PATH,
          p_owner: USER,
          p_size: XML.byteLength,
          p_mimetype: 'application/xml',
          p_etag: 'etag',
        },
        {
          p_bucket: 'invoices',
          p_name: PDF_PATH,
          p_owner: USER,
          p_size: PDF.byteLength,
          p_mimetype: 'application/pdf',
          p_etag: 'etag',
        },
      ],
    );
    const recorded = calls.find((c) => c.url.endsWith('record_freight_invoice_service'))?.body as {
      p_xml_path: string;
      p_pdf_path: string;
      p_user_id: string;
    };
    assert.equal(recorded.p_xml_path, XML_PATH);
    assert.equal(recorded.p_pdf_path, PDF_PATH);
    assert.equal(recorded.p_user_id, USER);
    // The tag goes before the row, so a registered file is never deleted.
    const order = calls.map((c) => c.url.split('/').pop());
    assert.ok(
      order.indexOf('storage_register_object_service') >
        order.indexOf('check_freight_invoice_service'),
    );
    assert.deepEqual(s3.events, [`confirm invoices/${XML_PATH}`, `confirm invoices/${PDF_PATH}`]);
  },
);

Deno.test('submit: a broken rule leaves the files pending and records nothing', async () => {
  const { deps, s3, calls } = setup({ check: () => ok({ failures: ['issuer_mismatch'] }) });
  s3.put(XML_PATH, XML, 'application/xml');
  const response = await handleValidateCarrierCfdi(
    step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }),
    deps,
  );
  assert.equal(response.status, 422);
  assert.deepEqual((await response.json()).failures, ['issuer_mismatch']);
  assert.equal(s3.objects.get(`invoices/${XML_PATH}`)?.pending, true);
  assert.equal(
    calls.some((c) => c.url.endsWith('storage_register_object_service')),
    false,
  );
});

const submitXml = { step: 'submit', tripId: TRIP, xmlPath: XML_PATH };

Deno.test(
  'submit: if the database refuses the invoice, the files never go back to pending',
  async () => {
    // Another submit of the same files may have recorded them.
    const { deps, s3 } = setup({ record: () => ok({ code: '23505', details: 'uuid_taken' }, 409) });
    s3.put(XML_PATH, XML, 'application/xml');
    const response = await handleValidateCarrierCfdi(step(submitXml), deps);
    assert.equal(response.status, 422);
    assert.deepEqual((await response.json()).failures, ['uuid_taken']);
    assert.equal(s3.objects.get(`invoices/${XML_PATH}`)?.pending, false);
  },
);

Deno.test('submit: resumes an attempt that registered its files and stopped', async () => {
  const { deps, s3 } = setup({ register: () => ok('exists') });
  s3.put(XML_PATH, XML, 'application/xml');
  const response = await handleValidateCarrierCfdi(step(submitXml), deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { invoiceId: INVOICE, validation: 'validated' });
});

Deno.test('submit: repeated after it was recorded, answers with the same invoice', async () => {
  const { deps, s3, calls } = setup({
    recorded: () => ok([{ id: INVOICE, validation: 'validated' }]),
  });
  s3.put(XML_PATH, XML, 'application/xml');
  const response = await handleValidateCarrierCfdi(step(submitXml), deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { invoiceId: INVOICE, validation: 'validated' });
  assert.equal(
    calls.some((c) => c.url.includes('/rpc/check_') || c.url.includes('/rpc/record_')),
    false,
  );
  // With the caller's token: RLS applies the access they have today.
  assert.equal(
    calls.find((c) => c.url.includes('/rest/v1/freight_invoices?'))?.authorization,
    'Bearer user-jwt',
  );
  // Not for someone else's file, and never a guess when the lookup fails.
  s3.put(XML_PATH, XML, 'application/xml', OTHER);
  assert.equal((await handleValidateCarrierCfdi(step(submitXml), deps)).status, 404);
  const failing = setup({ recorded: () => ok({ code: '42501' }, 403) });
  failing.s3.put(XML_PATH, XML, 'application/xml');
  assert.equal((await handleValidateCarrierCfdi(step(submitXml), failing.deps)).status, 502);
});

Deno.test('submit: who uploaded the file and lost access to the trip learns nothing', async () => {
  // RLS hides the recorded invoice and the database refuses the caller.
  const { deps, s3 } = setup({ recorded: () => ok([]), check: () => ok({ code: '42501' }, 403) });
  s3.put(XML_PATH, XML, 'application/xml');
  const response = await handleValidateCarrierCfdi(step(submitXml), deps);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'not_found' });
});

Deno.test('submit: when the record call throws, the files stay confirmed', async () => {
  const { deps, s3 } = setup({
    record: () => {
      throw new Error('network down');
    },
  });
  s3.put(XML_PATH, XML, 'application/xml');
  const response = await handleValidateCarrierCfdi(
    step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }),
    deps,
  );
  assert.equal(response.status, 502);
  assert.equal(s3.objects.get(`invoices/${XML_PATH}`)?.pending, false);
});

Deno.test(
  "submit: another user's file, a wrong type or a foreign path is refused untouched",
  async () => {
    const { deps, s3, calls } = setup();
    s3.put(XML_PATH, XML, 'application/xml', OTHER);
    const foreign = await handleValidateCarrierCfdi(
      step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }),
      deps,
    );
    assert.equal(foreign.status, 404);
    s3.put(XML_PATH, XML, 'text/plain');
    const typed = await handleValidateCarrierCfdi(
      step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }),
      deps,
    );
    assert.equal(typed.status, 404);
    for (const xmlPath of [
      `${TRIP}/fulmis_to_client/${XML_NAME}.xml`,
      `b3600000-0000-4000-8000-000000000009/carrier_to_fulmis/${XML_NAME}.xml`,
      `${TRIP}/carrier_to_fulmis/../${XML_NAME}.xml`,
      `${TRIP}/carrier_to_fulmis/${XML_NAME}.pdf`,
    ]) {
      assert.equal(
        (await handleValidateCarrierCfdi(step({ step: 'submit', tripId: TRIP, xmlPath }), deps))
          .status,
        400,
      );
    }
    assert.equal(s3.events.length, 0);
    assert.equal(
      calls.some((c) => c.url.endsWith('check_freight_invoice_service')),
      false,
    );
  },
);

Deno.test('submit: a missing XML or a PDF that is not one is told with the rules', async () => {
  const { deps, s3 } = setup();
  const missing = await handleValidateCarrierCfdi(
    step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }),
    deps,
  );
  assert.equal(missing.status, 422);
  assert.deepEqual((await missing.json()).failures, ['xml_missing']);
  s3.put(XML_PATH, XML, 'application/xml');
  s3.put(PDF_PATH, new TextEncoder().encode('not a pdf'), 'application/pdf');
  const notPdf = await handleValidateCarrierCfdi(
    step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH, pdfPath: PDF_PATH }),
    deps,
  );
  assert.equal(notPdf.status, 422);
  assert.deepEqual((await notPdf.json()).failures, ['pdf_invalid']);
});

Deno.test('with STORAGE_BACKEND=aws but no S3 store, answers not_configured', async () => {
  const { deps } = setup();
  const { files: _files, ...withoutFiles } = deps;
  const response = await handleValidateCarrierCfdi(
    step({ step: 'sign', tripId: TRIP, xmlSize: 10 }),
    withoutFiles,
  );
  assert.equal(response.status, 500);
});

Deno.test('logs never carry paths, URLs or the token', async () => {
  const { deps, s3, lines } = setup({ register: () => ok({ code: 'XX000' }, 500) });
  s3.put(XML_PATH, XML, 'application/xml');
  await handleValidateCarrierCfdi(step({ step: 'submit', tripId: TRIP, xmlPath: XML_PATH }), deps);
  const logged = lines.join('\n');
  assert.ok(lines.length > 0);
  for (const secret of [XML_NAME, TRIP, USER, 'user-jwt', 'files.test']) {
    assert.equal(logged.includes(secret), false, secret);
  }
});
