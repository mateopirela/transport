// deno test supabase/functions/import-sat-lists — Edge Function
// `import-sat-lists` (W1) with a simulated SAT and PostgREST (no network).
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { csvRecords, CsvFormatError, MAX_RECORD_CHARS } from './csv.ts';
import { CSV_69B, CSV_NOT_LOCATED, windows1252 } from './fixtures.ts';
import { handleImport, type Dependencies } from './handler.ts';
import { listDateOf, parseSatDate, SAT_LIST_SOURCES, type ListedRow } from './lists.ts';

const SECRET = 'cron-secret';
const IMPORT = 'c8200000-0000-4000-8000-000000000001';

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A body that arrives in pieces of `size` bytes, so fields and accents are cut anywhere. */
const inPieces = (bytes: Uint8Array<ArrayBuffer>, size = 7, failAt = Infinity) => {
  let at = 0;
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (at >= failAt) return controller.error(new Error('connection reset'));
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
};

function setup(
  options: {
    env?: Record<string, string | undefined>;
    file?: () => Response | Promise<Response>;
    rpc?: Partial<Record<string, () => Response>>;
    maxBytes?: number;
    batchSize?: number;
  } = {},
) {
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const downloads: { url: string; init: RequestInit }[] = [];
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: 'http://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    NOTIFICATIONS_DISPATCH_SECRET: SECRET,
    ...options.env,
  };
  const answers: Record<string, () => Response> = {
    consume_service_rate_limit: () => ok(0),
    begin_sat_list_import_service: () => ok(IMPORT),
    add_sat_list_rows_service: () => ok(1),
    finish_sat_list_import_service: () => ok('completed'),
    ...(options.rpc as Record<string, () => Response>),
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}),
    batchSize: options.batchSize ?? 5,
    fetch: async (url, init) => {
      const fn = /\/rest\/v1\/rpc\/(\w+)$/u.exec(url)?.[1];
      if (fn) {
        rpcs.push({ fn, args: JSON.parse(String(init.body)) as Record<string, unknown> });
        const answer = answers[fn];
        assert.ok(answer, `unexpected rpc ${fn}`);
        return answer();
      }
      downloads.push({ url, init });
      return await (options.file ?? (() => new Response(inPieces(windows1252(CSV_69B)))))();
    },
  };
  const call = (
    body: unknown = { list: '69b' },
    headers: Record<string, string> = { 'x-dispatch-secret': SECRET },
    method = 'POST',
  ) =>
    handleImport(
      new Request('http://edge.test/import-sat-lists', {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      }),
      deps,
    );
  const saved = () =>
    rpcs
      .filter(({ fn }) => fn === 'add_sat_list_rows_service')
      .flatMap(({ args }) => args.p_rows as ListedRow[]);
  const finished = () => rpcs.find(({ fn }) => fn === 'finish_sat_list_import_service')?.args;
  return { call, rpcs, downloads, lines, saved, finished };
}

async function records(text: string, size = 3) {
  const chunks = (async function* () {
    for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
  })();
  const out: string[][] = [];
  for await (const record of csvRecords(chunks)) out.push(record);
  return out;
}

Deno.test('csvRecords reads quotes, doubled quotes, line breaks and blank lines', async () => {
  const text = 'a,"b, ""c""",\r\n\r\n"line\nbreak",,x"y\nlast,"q"';
  const expected = [
    ['a', 'b, "c"', ''],
    ['line\nbreak', '', 'x"y'],
    ['last', 'q'],
  ];
  for (const size of [1, 2, 3, 100]) assert.deepEqual(await records(text, size), expected);
});

Deno.test('csvRecords refuses a quote that never closes', async () => {
  await assert.rejects(records('a,"b\nc,d\n'), CsvFormatError);
  await assert.rejects(records(`"${'x'.repeat(MAX_RECORD_CHARS + 1)}`, 5000), CsvFormatError);
});

Deno.test('dates of the SAT', () => {
  assert.equal(parseSatDate('01/06/2018'), '2018-06-01');
  assert.equal(parseSatDate(' 5/3/2019 '), '2019-03-05');
  for (const bad of ['', undefined, '31/02/2025', '2025-01-01', '01/13/2025', '01/01/0018']) {
    assert.equal(parseSatDate(bad), null);
  }
  assert.equal(
    listDateOf('Información actualizada al 31 de diciembre de 2025; los listados'),
    '2025-12-31',
  );
  assert.equal(listDateOf('Información actualizada al 1o de marzo del 2026'), '2026-03-01');
  assert.equal(listDateOf('Listado completo'), null);
});

Deno.test('loads the 69-B list in batches, without names', async () => {
  const { call, rpcs, downloads, saved, finished, lines } = setup();
  const response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    list: '69b',
    rows: 18,
    skipped: 1,
    listDate: '2025-12-31',
  });
  assert.equal(downloads[0]?.url, SAT_LIST_SOURCES['69b'].url);
  assert.equal(downloads[0]?.init.redirect, 'error');
  assert.deepEqual(saved().slice(0, 6), [
    { rfc: 'AAA010101AA1', status: 'favorable_ruling', publishedOn: '2019-03-05' },
    { rfc: 'BBB020202BB2', status: 'cleared', publishedOn: '2017-10-13' },
    { rfc: 'ÑCC030303CC3', status: 'definitive', publishedOn: '2018-09-27' },
    { rfc: 'DDD040404DD4', status: 'presumed', publishedOn: '2025-08-15' },
    { rfc: 'EEE050505EE5', status: 'other', publishedOn: null },
    { rfc: 'FFF060606FF6', status: 'definitive', publishedOn: null },
  ]);
  assert.equal(saved().length, 18);
  assert.equal(rpcs.filter(({ fn }) => fn === 'add_sat_list_rows_service').length, 4);
  assert.deepEqual(finished(), {
    p_import_id: IMPORT,
    p_list_date: '2025-12-31',
    p_skipped_count: 1,
    p_error: null,
  });
  assert.ok(!JSON.stringify([rpcs, lines]).includes('EJEMPLO'), 'no name leaves the function');
});

Deno.test('loads the list of taxpayers that were not located, dated by the file', async () => {
  const { call, saved, finished } = setup({
    file: () =>
      new Response(inPieces(windows1252(CSV_NOT_LOCATED), 64), {
        headers: { 'Last-Modified': 'Sat, 17 Jan 2026 00:59:50 GMT' },
      }),
  });
  assert.equal((await call({ list: 'not_located' })).status, 200);
  assert.deepEqual(saved(), [
    { rfc: 'HHH080808HH8', status: 'not_located', publishedOn: '2014-01-01' },
    { rfc: '&II090909II9', status: 'not_located', publishedOn: '2024-08-16' },
  ]);
  assert.equal(finished()?.p_list_date, '2026-01-17');
});

Deno.test('a file in UTF-8 is read as such, however its byte order mark is cut', async () => {
  const bytes = new TextEncoder().encode(`\ufeff${CSV_69B}`);
  for (const size of [1, 2, 3, 64]) {
    const { call, saved } = setup({ file: () => new Response(inPieces(bytes, size)) });
    assert.equal((await call()).status, 200, `pieces of ${size}`);
    assert.equal(saved()[2]?.rfc, 'ÑCC030303CC3');
  }
  // The header on the first line, right after the mark.
  const other = new TextEncoder().encode(`\ufeff${CSV_NOT_LOCATED}`);
  const { call, saved } = setup({ file: () => new Response(inPieces(other, 1)) });
  assert.equal((await call({ list: 'not_located' })).status, 200);
  assert.equal(saved().length, 2);
});

Deno.test('an address in the environment replaces the one of the SAT', async () => {
  const { call, downloads } = setup({ env: { SAT_69B_CSV_URL: 'https://mirror.test/69b.csv' } });
  await call();
  assert.equal(downloads[0]?.url, 'https://mirror.test/69b.csv');
});

Deno.test('a failed download is recorded and the import does not become the list', async () => {
  const bytes = windows1252(CSV_69B);
  for (const file of [
    () => Promise.reject(new TypeError('network')),
    () => new Response('no', { status: 503 }),
    () => new Response(inPieces(bytes, 64, bytes.length - 640)),
  ]) {
    const { call, finished } = setup({ file });
    const response = await call();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'download_failed', list: '69b' });
    assert.equal(finished()?.p_error, 'download_failed');
  }
});

Deno.test('a file over the limit is cut', async () => {
  const { call, finished } = setup({ maxBytes: 2000 });
  assert.equal((await call()).status, 502);
  assert.equal(finished()?.p_error, 'too_large');
});

Deno.test('a change of format is recorded, not loaded', async () => {
  const html = '<!DOCTYPE html>\n<html><body>Sitio en mantenimiento</body></html>';
  const renamed = CSV_69B.replace('Situación del contribuyente', 'Estatus');
  const noRfcs = CSV_69B.replace(/GGG07/gu, '0');
  for (const text of [html, renamed, noRfcs, '', 'RFC,"abierto']) {
    const { call, finished } = setup({
      file: () => new Response(windows1252(text)),
      batchSize: 99,
    });
    assert.equal((await call()).status, 502, text.slice(0, 30));
    assert.equal(finished()?.p_error, 'format_changed', text.slice(0, 30));
  }
});

Deno.test('a batch that cannot be saved ends the import as failed', async () => {
  const { call, finished } = setup({
    rpc: { add_sat_list_rows_service: () => ok({ message: 'x' }, 500) },
  });
  assert.equal((await call()).status, 502);
  assert.equal(finished()?.p_error, 'save_failed');
});

Deno.test('the database may refuse the import (too few rows)', async () => {
  const { call } = setup({ rpc: { finish_sat_list_import_service: () => ok('failed') } });
  const response = await call();
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'too_few_rows', list: '69b' });
});

Deno.test('fails closed: method, secrets, caller, list and rate limit', async () => {
  const cases: [Parameters<typeof setup>[0], unknown, Record<string, string>, string, number][] = [
    [{}, {}, { 'x-dispatch-secret': SECRET }, 'GET', 405],
    [{ env: { NOTIFICATIONS_DISPATCH_SECRET: '' } }, {}, { 'x-dispatch-secret': '' }, 'POST', 503],
    [{ env: { SUPABASE_SERVICE_ROLE_KEY: undefined } }, {}, {}, 'POST', 503],
    [{}, { list: '69b' }, {}, 'POST', 401],
    [{}, { list: '69b' }, { 'x-dispatch-secret': `${SECRET}x` }, 'POST', 401],
    [{}, { list: 'toString' }, { 'x-dispatch-secret': SECRET }, 'POST', 400],
    [{}, null, { 'x-dispatch-secret': SECRET }, 'POST', 400],
    [
      { rpc: { consume_service_rate_limit: () => ok(120) } },
      { list: '69b' },
      { 'x-dispatch-secret': SECRET },
      'POST',
      429,
    ],
    [
      { rpc: { begin_sat_list_import_service: () => ok({}, 500) } },
      { list: '69b' },
      { 'x-dispatch-secret': SECRET },
      'POST',
      502,
    ],
  ];
  for (const [options, body, headers, method, status] of cases) {
    const { call, downloads } = setup(options);
    assert.equal((await call(body, headers, method)).status, status);
    assert.equal(downloads.length, 0);
  }
});
