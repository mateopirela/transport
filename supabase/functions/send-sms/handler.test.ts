// deno test supabase/functions/send-sms — Edge Function `send-sms` (W1), the
// Send SMS Hook of Supabase Auth, with a simulated provider (no network).
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import { handleSendSms, hookKeys, smsRequestOf, type Dependencies } from './handler.ts';

const KEY = new Uint8Array(32).fill(7);
const SECRET = `v1,whsec_${btoa(String.fromCharCode(...KEY))}`;
const SID = `AC${'0'.repeat(32)}`;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const PHONE = '528110000002';
const CODE = '482913';

const PAYLOAD = { user: { id: 'u1', phone: '', new_phone: PHONE }, sms: { otp: CODE } };

async function sign(body: string, timestamp: string, key = KEY): Promise<string> {
  const hmac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const bytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(`msg_1.${timestamp}.${body}`)),
  );
  return `v1,${btoa(String.fromCharCode(...bytes))}`;
}

async function run(
  options: {
    env?: Record<string, string | undefined>;
    payload?: unknown;
    headers?: (headers: Record<string, string>) => Record<string, string>;
    timestamp?: number;
    key?: Uint8Array<ArrayBuffer>;
    answer?: () => Response;
    method?: string;
  } = {},
) {
  const sent: { url: string; form: Record<string, string>; auth: string | null }[] = [];
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    SEND_SMS_HOOK_SECRETS: SECRET,
    TWILIO_ACCOUNT_SID: SID,
    TWILIO_AUTH_TOKEN: 'token',
    TWILIO_FROM: '+15005550006',
    ...options.env,
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    now: () => NOW,
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    fetch: (url, init) => {
      sent.push({
        url,
        form: Object.fromEntries(new URLSearchParams(String(init.body))),
        auth: new Headers(init.headers).get('authorization'),
      });
      return Promise.resolve((options.answer ?? (() => new Response('{}', { status: 201 })))());
    },
  };
  const body = JSON.stringify('payload' in options ? options.payload : PAYLOAD);
  const timestamp = String(options.timestamp ?? NOW / 1000);
  const headers = {
    'webhook-id': 'msg_1',
    'webhook-timestamp': timestamp,
    'webhook-signature': await sign(body, timestamp, options.key),
  };
  const method = options.method ?? 'POST';
  const response = await handleSendSms(
    new Request('http://edge.test/send-sms', {
      method,
      headers: options.headers ? options.headers(headers) : headers,
      ...(method === 'POST' ? { body } : {}),
    }),
    deps,
  );
  return { response, sent, lines };
}

Deno.test('sends the code to the new phone, in Spanish and without links', async () => {
  const { response, sent, lines } = await run();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.url, `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
  assert.equal(sent[0]?.auth, `Basic ${btoa(`${SID}:token`)}`);
  assert.equal(sent[0]?.form.To, `+${PHONE}`);
  assert.equal(sent[0]?.form.From, '+15005550006');
  assert.match(sent[0]?.form.Body ?? '', new RegExp(`^${CODE} es tu código`, 'u'));
  assert.doesNotMatch(sent[0]?.form.Body ?? '', /https?:|www\./u);
  const log = lines.join('\n');
  assert.ok(
    !log.includes(PHONE) && !log.includes(CODE),
    'neither the phone nor the code is logged',
  );
});

Deno.test('a messaging service and WhatsApp with its template', async () => {
  const service = await run({ env: { TWILIO_FROM: 'MG123' } });
  assert.equal(service.sent[0]?.form.MessagingServiceSid, 'MG123');
  assert.equal(service.sent[0]?.form.From, undefined);

  const whatsapp = await run({
    env: { SEND_SMS_CHANNEL: 'whatsapp', TWILIO_WHATSAPP_CONTENT_SID: 'HX1' },
  });
  assert.deepEqual(whatsapp.sent[0]?.form, {
    To: `whatsapp:+${PHONE}`,
    From: 'whatsapp:+15005550006',
    ContentSid: 'HX1',
    ContentVariables: JSON.stringify({ 1: CODE }),
  });
});

Deno.test('without its secrets it answers 503 and sends nothing', async () => {
  for (const env of [
    { SEND_SMS_HOOK_SECRETS: undefined },
    { SEND_SMS_HOOK_SECRETS: 'v1,whsec_' },
    { SEND_SMS_HOOK_SECRETS: `v1,whsec_${btoa('short')}` },
    { TWILIO_ACCOUNT_SID: undefined },
    { TWILIO_ACCOUNT_SID: 'AC/../evil' },
    { TWILIO_AUTH_TOKEN: undefined },
    { TWILIO_FROM: undefined },
    { SEND_SMS_CHANNEL: 'fax' },
    { SEND_SMS_CHANNEL: 'whatsapp' },
  ]) {
    const { response, sent } = await run({ env });
    assert.equal(response.status, 503, JSON.stringify(env));
    assert.deepEqual(await response.json(), {
      error: { http_code: 503, message: 'sms hook not configured' },
    });
    assert.equal(sent.length, 0);
  }
});

Deno.test('only what Auth signed, and recently', async () => {
  const refused: Parameters<typeof run>[0][] = [
    { key: new Uint8Array(32).fill(8) },
    { timestamp: NOW / 1000 - 301 },
    { timestamp: NOW / 1000 + 301 },
    { headers: () => ({}) },
    { headers: (h) => ({ ...h, 'webhook-id': 'msg_2' }) },
    { headers: (h) => ({ ...h, 'webhook-timestamp': String(NOW / 1000 - 1) }) },
    { headers: (h) => ({ ...h, 'webhook-timestamp': 'NaN' }) },
    { headers: (h) => ({ ...h, 'webhook-signature': 'v1,???' }) },
    { headers: (h) => ({ ...h, 'webhook-signature': h['webhook-signature']!.slice(3) }) },
    { headers: (h) => ({ ...h, 'webhook-signature': `v2${h['webhook-signature']!.slice(2)}` }) },
  ];
  for (const options of refused) {
    const { response, sent } = await run(options);
    assert.equal(response.status, 401);
    assert.equal(sent.length, 0);
  }
});

Deno.test('a rotated secret: any of the keys, any of the signatures', async () => {
  const old = `v1,whsec_${btoa('o'.repeat(32))}`;
  const { response } = await run({
    env: { SEND_SMS_HOOK_SECRETS: `${old}|${SECRET}` },
    headers: (h) => ({ ...h, 'webhook-signature': `v1,AAAA ${h['webhook-signature']}` }),
  });
  assert.equal(response.status, 200);
  assert.equal(hookKeys(`${old}|${SECRET}`).length, 2);
});

Deno.test('a payload without a phone or a code is refused', async () => {
  for (const payload of [
    {},
    null,
    [],
    { user: { phone: PHONE }, sms: {} },
    { user: {}, sms: { otp: CODE } },
    { user: { phone: 'x' }, sms: { otp: CODE } },
    { user: { phone: PHONE }, sms: { otp: 'https://evil.test' } },
  ]) {
    const { response, sent } = await run({ payload });
    assert.equal(response.status, 400);
    assert.equal(sent.length, 0);
  }
});

Deno.test('the phone being confirmed goes before the one the account had', () => {
  const of = (payload: unknown) => smsRequestOf(JSON.stringify(payload))?.phone;
  assert.equal(
    of({ user: { phone: '528111111111', new_phone: PHONE }, sms: { otp: CODE } }),
    `+${PHONE}`,
  );
  assert.equal(
    of({ user: { phone: '528111111111' }, sms: { otp: CODE, phone: `+${PHONE}` } }),
    `+${PHONE}`,
  );
  assert.equal(of({ user: { phone: PHONE }, sms: { otp: CODE } }), `+${PHONE}`);
  assert.equal(smsRequestOf('not json'), null);
});

Deno.test('only to the allowed countries: Mexico unless configured', async () => {
  const payload = { user: { new_phone: '14155550100' }, sms: { otp: CODE } };
  const abroad = await run({ payload });
  assert.equal(abroad.response.status, 422);
  assert.equal(abroad.sent.length, 0);
  const allowed = await run({ payload, env: { SEND_SMS_ALLOWED_PREFIXES: '+52, +1' } });
  assert.equal(allowed.response.status, 200);
});

Deno.test('a provider that refuses or fails is an error for Auth', async () => {
  for (const answer of [
    () => new Response(`{"to":"+${PHONE}"}`, { status: 400 }),
    () => {
      throw new TypeError('network');
    },
  ]) {
    const { response, lines } = await run({ answer });
    assert.equal(response.status, 502);
    assert.ok(!lines.join('\n').includes(PHONE));
  }
  assert.equal((await run({ method: 'GET' })).response.status, 405);
});

Deno.test('stops reading a body over the limit, with or without its length', async () => {
  for (const declared of [true, false]) {
    let pulled = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
      {
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(16 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const response = await handleSendSms(
      new Request('http://edge.test/send-sms', {
        method: 'POST',
        body,
        headers: declared ? { 'content-length': String(10 ** 9) } : {},
      }),
      {
        env: (name) =>
          ({
            SEND_SMS_HOOK_SECRETS: SECRET,
            TWILIO_ACCOUNT_SID: SID,
            TWILIO_AUTH_TOKEN: 'token',
            TWILIO_FROM: '+15005550006',
          })[name],
        fetch: () => Promise.reject(new Error('nothing is sent')),
      },
    );
    assert.equal(response.status, 413);
    assert.ok(cancelled);
    assert.ok(pulled <= 6, `${pulled} pieces read`);
  }
});
