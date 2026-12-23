// deno test supabase/functions/check-csf — Edge Function `check-csf` (M3)
// with a simulated SAT, PostgREST and Storage (no network).
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { MAX_FILE_BYTES } from './file.ts';
import {
  MORAL,
  OTHER_RFC,
  pdfFile,
  pngFile,
  printedLines,
  qrPixels,
  SAT_NOT_FOUND,
  satPage,
  TODAY,
  validatorUrl,
} from './fixtures.ts';
import { handleCheckCsf, type Dependencies } from './handler.ts';
import { askSat, MAX_ANSWER_BYTES, SatUnreachable } from './sat.ts';

const SECRET = 'cron-secret';
const DOCUMENT = 'c8300000-0000-4000-8000-000000000001';
const TOKEN = 'c8300000-0000-4000-8000-000000000002';
const PATH = `c8300000/company/c8300000/${DOCUMENT}.pdf`;

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const html = (body: string, init: ResponseInit = {}) =>
  new Response(body, { headers: { 'Content-Type': 'text/html;charset=UTF-8' }, ...init });

const goodFile = () => pdfFile(printedLines(), [qrPixels(validatorUrl(), 3)]);

function setup(
  options: {
    env?: Record<string, string | undefined>;
    claim?: unknown;
    file?: Uint8Array<ArrayBuffer>;
    storage?: () => Response;
    sat?: (url: string) => Response | Promise<Response>;
    rpc?: Record<string, () => Response>;
  } = {},
) {
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const asked: { url: string; init: RequestInit }[] = [];
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: 'http://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    NOTIFICATIONS_DISPATCH_SECRET: SECRET,
    ...options.env,
  };
  const claim =
    options.claim === undefined
      ? {
          document_id: DOCUMENT,
          token: TOKEN,
          storage_path: PATH,
          rfc: MORAL.rfc,
          legal_name: MORAL.registered,
        }
      : options.claim;
  const answers: Record<string, () => Response> = {
    consume_service_rate_limit: () => ok(0),
    claim_csf_check_service: () => ok(claim),
    finish_csf_check_service: () => ok('approved'),
    ...options.rpc,
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    now: () => TODAY,
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    fetch: async (url, init) => {
      const fn = /\/rest\/v1\/rpc\/(\w+)$/u.exec(url)?.[1];
      if (fn) {
        rpcs.push({ fn, args: JSON.parse(String(init.body)) as Record<string, unknown> });
        const answer = answers[fn];
        assert.ok(answer, `unexpected rpc ${fn}`);
        return answer();
      }
      if (url.startsWith('http://supabase.test/storage/')) {
        assert.equal(url, `http://supabase.test/storage/v1/object/documents/${PATH}`);
        return options.storage?.() ?? new Response(options.file ?? goodFile());
      }
      asked.push({ url, init });
      return await (options.sat ?? (() => html(satPage())))(url);
    },
  };
  const call = (
    headers: Record<string, string> = { 'x-dispatch-secret': SECRET },
    method = 'POST',
  ) =>
    handleCheckCsf(
      new Request('http://edge.test/check-csf', {
        method,
        headers,
        ...(method === 'POST' ? { body: '{}' } : {}),
      }),
      deps,
    );
  const finished = () => rpcs.find(({ fn }) => fn === 'finish_csf_check_service')?.args;
  return { call, rpcs, asked, lines, finished };
}

Deno.test('only pg_cron calls it, and without its secrets nobody does', async () => {
  const t = setup();
  assert.equal((await t.call({}, 'GET')).status, 405);
  assert.equal((await t.call({})).status, 401);
  assert.equal((await t.call({ 'x-dispatch-secret': 'other' })).status, 401);
  const open = setup({ env: { NOTIFICATIONS_DISPATCH_SECRET: undefined } });
  assert.equal((await open.call()).status, 503);
  assert.deepEqual([...t.rpcs, ...open.rpcs], []);
});

Deno.test(
  'with the switch off or nothing waiting, no file is read and the SAT is not asked',
  async () => {
    const t = setup({ claim: null });
    assert.deepEqual(await (await t.call()).json(), { checked: 0 });
    assert.deepEqual(t.asked, []);
  },
);

Deno.test('a constancia that agrees with the SAT and the company passes', async () => {
  const t = setup();
  const response = await t.call();
  assert.deepEqual(await response.json(), { checked: 1, state: 'passed', outcome: 'approved' });
  assert.deepEqual(t.finished(), {
    p_document_id: DOCUMENT,
    p_token: TOKEN,
    p_state: 'passed',
    p_reasons: [],
    p_qr_url: validatorUrl(),
  });
  assert.deepEqual(
    t.asked.map(({ url }) => url),
    [validatorUrl()],
  );
  assert.equal(t.asked[0]?.init.redirect, 'manual');
  assert.deepEqual(t.asked[0]?.init.headers, { Accept: 'text/html' }, 'no key goes to the SAT');
});

Deno.test('the log carries no RFC, name or address', async () => {
  const t = setup();
  await t.call();
  const log = t.lines.join('\n');
  assert.ok(log.includes(DOCUMENT));
  for (const secret of [
    MORAL.rfc,
    MORAL.idCif,
    MORAL.name,
    MORAL.registered,
    'sat.gob.mx',
    TOKEN,
  ]) {
    assert.ok(!log.includes(secret), `the log has ${secret}`);
  }
});

const outcome = async (options: Parameters<typeof setup>[0]) => {
  const t = setup(options);
  await t.call();
  const { p_state: state, p_reasons: reasons } = t.finished() ?? {};
  return { state, reasons, asked: t.asked.map(({ url }) => url) };
};

Deno.test(
  'a QR of another taxpayer is a mismatch and the SAT is not asked about them',
  async () => {
    const file = pdfFile(printedLines(), [qrPixels(validatorUrl(MORAL.idCif, OTHER_RFC))]);
    assert.deepEqual(await outcome({ file }), {
      state: 'mismatch',
      reasons: ['qr_rfc_mismatch'],
      asked: [],
    });
  },
);

Deno.test('what the file prints must agree too', async () => {
  const qr = [qrPixels(validatorUrl())];
  const cases = [
    [{ rfc: OTHER_RFC }, 'printed_rfc_mismatch'],
    [{ idCif: '10000000002' }, 'printed_idcif_mismatch'],
    [{ name: 'OTRA EMPRESA INVENTADA' }, 'printed_name_mismatch'],
  ] as const;
  for (const [over, reason] of cases) {
    const { state, reasons } = await outcome({ file: pdfFile(printedLines(over), qr) });
    assert.deepEqual({ state, reasons }, { state: 'mismatch', reasons: [reason] });
  }
});

Deno.test('what may not be what a person sees is left to a person', async () => {
  const qr = qrPixels(validatorUrl(), 3);
  const cases: [Uint8Array<ArrayBuffer>, string][] = [
    [pdfFile(printedLines(), [qr], { before: 'BT 3 Tr ET' }), 'printed_doubtful'],
    [pdfFile(printedLines(), [qr, qrPixels('https://evil.test/', 3)]), 'printed_doubtful'],
    [pdfFile(printedLines({ issued: '09 DE OCTUBRE DE 2026' }), [qr]), 'issued_long_ago'],
    [pdfFile(printedLines({ issued: '11 DE ENERO DE 2027' }), [qr]), 'issued_long_ago'],
    [pdfFile(printedLines({ issued: '40 DE ENERO DE 2027' }), [qr]), 'issue_date_unread'],
  ];
  for (const [file, reason] of cases) {
    const { state, reasons } = await outcome({ file });
    assert.deepEqual({ state, reasons }, { state: 'partial', reasons: [reason] });
  }
});

Deno.test('an image never passes: what it prints cannot be read', async () => {
  const file = await pngFile(qrPixels(validatorUrl(), 5));
  const { state, reasons } = await outcome({ file });
  assert.deepEqual({ state, reasons }, { state: 'partial', reasons: ['printed_unreadable'] });
});

Deno.test(
  'files that cannot be checked go to the manual queue without asking the SAT',
  async () => {
    const cases: [Uint8Array<ArrayBuffer>, string][] = [
      [new TextEncoder().encode('GIF89a'), 'file_unsupported'],
      [new TextEncoder().encode('%PDF-1.4 nothing'), 'file_unreadable'],
      [new Uint8Array(MAX_FILE_BYTES + 1), 'file_too_large'],
      [pdfFile(printedLines(), []), 'qr_not_found'],
      [pdfFile([], [qrPixels('http://169.254.169.254/latest/meta-data/')]), 'qr_not_validator'],
      [pdfFile([], [qrPixels('https://siat.sat.gob.mx.evil.test/app/qr')]), 'qr_not_validator'],
      [
        pdfFile([], [qrPixels('https://sat.gob.mx/redirect?to=http://10.0.0.1')]),
        'qr_not_validator',
      ],
      [
        pdfFile([], [qrPixels(validatorUrl()), qrPixels(validatorUrl('10000000002'))]),
        'qr_ambiguous',
      ],
    ];
    for (const [file, reason] of cases) {
      assert.deepEqual(await outcome({ file }), {
        state: 'unreadable',
        reasons: [reason],
        asked: [],
      });
    }
  },
);

Deno.test(
  'a SAT that does not know it, is down or answers something else approves nothing',
  async () => {
    const cases: [() => Response, string, string][] = [
      [() => html(SAT_NOT_FOUND), 'mismatch', 'sat_not_found'],
      [() => html(satPage({ status: 'SUSPENDIDO' })), 'mismatch', 'sat_not_active'],
      [() => html(satPage({ rfc: OTHER_RFC })), 'mismatch', 'sat_rfc_mismatch'],
      [() => html('<h1>Verifica que no eres un robot</h1>'), 'unreachable', 'sat_unexpected'],
      [() => html('', { status: 503 }), 'unreachable', 'sat_unreachable'],
      [
        () => {
          throw new TypeError('connection refused');
        },
        'unreachable',
        'sat_unreachable',
      ],
    ];
    for (const [sat, state, reason] of cases) {
      const got = await outcome({ sat });
      assert.deepEqual([got.state, got.reasons], [state, [reason]]);
    }
  },
);

Deno.test('Storage or Postgres down: nothing is recorded and the claim expires', async () => {
  const storage = setup({ storage: () => new Response('no', { status: 500 }) });
  assert.equal((await storage.call()).status, 502);
  assert.equal(storage.finished(), undefined);
  const claim = setup({ rpc: { claim_csf_check_service: () => ok({ message: 'x' }, 500) } });
  assert.equal((await claim.call()).status, 502);
  const limited = setup({ rpc: { consume_service_rate_limit: () => ok(30) } });
  assert.equal((await limited.call()).status, 429);
});

const askWith = (answer: (url: string) => Response, urls: string[] = []) =>
  askSat(validatorUrl(), (url) => {
    urls.push(url);
    return Promise.resolve(answer(url));
  });
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

Deno.test('a redirect is followed only inside the SAT, over https and a few times', async () => {
  const urls: string[] = [];
  const inside = await askWith(
    (url) => (url.includes('/otra') ? html(satPage()) : redirect('/otra?x=1')),
    urls,
  );
  assert.equal(inside.kind, 'found');
  assert.deepEqual(urls, [validatorUrl(), 'https://siat.sat.gob.mx/otra?x=1']);

  for (const location of [
    'http://169.254.169.254/latest/meta-data/',
    'http://siat.sat.gob.mx/app/qr',
    'https://siat.sat.gob.mx:8443/',
    'https://sat.gob.mx.evil.test/',
    'https://sat.gob.mx@evil.test/',
    '//localhost/',
    'file:///etc/passwd',
  ]) {
    const seen: string[] = [];
    const answer = await askWith(() => redirect(location), seen);
    assert.deepEqual([answer.kind, seen.length], ['unexpected', 1], location);
  }
  const loop: string[] = [];
  assert.equal((await askWith(() => redirect('/otra'), loop)).kind, 'unexpected');
  assert.equal(loop.length, 4);
});

Deno.test('a long or slow answer is cut', async () => {
  const long = await askWith(() => html(satPage() + ' '.repeat(MAX_ANSWER_BYTES)));
  assert.equal(long.kind, 'unexpected');
  await assert.rejects(
    askSat(
      validatorUrl(),
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
      20,
    ),
    SatUnreachable,
  );
});
