// deno test supabase/functions/send-sms — the AWS End User Messaging provider
// of the Send SMS Hook (AWS3), with AWS simulated (no network) and the SigV4
// signer checked against the published AWS test vectors.
import assert from 'node:assert/strict';

import { createLogger } from '../../../packages/shared/src/observability/logger.ts';
import {
  AWS_SMS_DEFAULT_CONFIGURATION_SET,
  AWS_SMS_DEFAULT_MAX_PRICE,
  handleSendSms,
  type Dependencies,
} from './handler.ts';
import { amzDate, signRequest } from './sigv4.ts';

const KEY = new Uint8Array(32).fill(7);
const SECRET = `v1,whsec_${btoa(String.fromCharCode(...KEY))}`;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const PHONE = '528110000002';
const CODE = '482913';
const ACCESS_KEY = 'AKIAIOSFODNN7EXAMPLE';
const SECRET_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

interface Sent {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
  rawBody: string;
}

async function sign(body: string, timestamp: string): Promise<string> {
  const hmac = await crypto.subtle.importKey('raw', KEY, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const bytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', hmac, new TextEncoder().encode(`msg_1.${timestamp}.${body}`)),
  );
  return `v1,${btoa(String.fromCharCode(...bytes))}`;
}

async function run(
  options: { env?: Record<string, string | undefined>; answer?: () => Response } = {},
) {
  const sent: Sent[] = [];
  const lines: string[] = [];
  const env: Record<string, string | undefined> = {
    SEND_SMS_HOOK_SECRETS: SECRET,
    SEND_SMS_PROVIDER: 'aws',
    AWS_SMS_ACCESS_KEY_ID: ACCESS_KEY,
    AWS_SMS_SECRET_ACCESS_KEY: SECRET_KEY,
    // Twilio's are ignored when the provider is aws.
    TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`,
    TWILIO_AUTH_TOKEN: 'token',
    TWILIO_FROM: '+15005550006',
    ...options.env,
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    now: () => NOW,
    log: createLogger({ service: 'test', sink: (_level, line) => lines.push(line) }),
    fetch: (url, init) => {
      const rawBody = String(init.body);
      sent.push({
        url,
        headers: new Headers(init.headers),
        body: url.includes('amazonaws.com')
          ? (JSON.parse(rawBody) as Record<string, unknown>)
          : Object.fromEntries(new URLSearchParams(rawBody)),
        rawBody,
      });
      return Promise.resolve(
        (options.answer ?? (() => new Response('{"MessageId":"m-1"}', { status: 200 })))(),
      );
    },
  };
  const body = JSON.stringify({ user: { id: 'u1', new_phone: PHONE }, sms: { otp: CODE } });
  const timestamp = String(NOW / 1000);
  const response = await handleSendSms(
    new Request('http://edge.test/send-sms', {
      method: 'POST',
      headers: {
        'webhook-id': 'msg_1',
        'webhook-timestamp': timestamp,
        'webhook-signature': await sign(body, timestamp),
      },
      body,
    }),
    deps,
  );
  return { response, sent, lines };
}

Deno.test('SigV4 matches the AWS test suite (get-vanilla, post-vanilla, query order)', async () => {
  const credentials = {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  };
  const base = {
    headers: {},
    body: '',
    region: 'us-east-1',
    service: 'service',
    credentials,
    now: new Date('2015-08-30T12:36:00Z'),
  };
  const signature = async (method: string, url: string) =>
    (await signRequest({ ...base, method, url: new URL(url) })).authorization?.split(
      'Signature=',
    )[1];

  const get = await signRequest({
    ...base,
    method: 'GET',
    url: new URL('https://example.amazonaws.com/'),
  });
  assert.equal(
    get.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
      'SignedHeaders=host;x-amz-date, ' +
      'Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
  );
  assert.equal(get['x-amz-date'], '20150830T123600Z');
  assert.equal(
    await signature('POST', 'https://example.amazonaws.com/'),
    '5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b',
  );
  assert.equal(
    await signature('GET', 'https://example.amazonaws.com/?Param2=value2&Param1=value1'),
    'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500',
  );
  assert.equal(amzDate(new Date(NOW)), '20261210T120000Z');
});

Deno.test(
  'sends the code with SendTextMessage, signed and through the configuration set',
  async () => {
    const { response, sent, lines } = await run();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {});
    assert.equal(sent.length, 1);
    const [request] = sent;
    assert.ok(request);
    assert.equal(request.url, 'https://sms-voice.us-east-1.amazonaws.com/');
    assert.equal(request.headers.get('x-amz-target'), 'PinpointSMSVoiceV2.SendTextMessage');
    assert.equal(request.headers.get('content-type'), 'application/x-amz-json-1.0');
    assert.equal(request.headers.get('x-amz-date'), '20261210T120000Z');
    assert.equal(request.headers.get('host'), null, 'fetch sets the host itself');
    assert.deepEqual(request.body, {
      DestinationPhoneNumber: `+${PHONE}`,
      MessageBody: request.body.MessageBody,
      MessageType: 'TRANSACTIONAL',
      ConfigurationSetName: AWS_SMS_DEFAULT_CONFIGURATION_SET,
      MaxPrice: AWS_SMS_DEFAULT_MAX_PRICE,
      TimeToLive: 600,
    });

    // The text: the 6 digits first, in Spanish, without links.
    const text = String(request.body.MessageBody);
    assert.match(text, new RegExp(`^${CODE} es tu código`, 'u'));
    assert.doesNotMatch(text, /https?:|www\.|\.com|\.mx/u);
    assert.equal(text.match(/\d+/gu)?.join(''), CODE);

    // The signature covers the exact body and headers that were sent.
    const expected = await signRequest({
      method: 'POST',
      url: new URL(request.url),
      headers: {
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': 'PinpointSMSVoiceV2.SendTextMessage',
      },
      body: request.rawBody,
      region: 'us-east-1',
      service: 'sms-voice',
      credentials: { accessKeyId: ACCESS_KEY, secretAccessKey: SECRET_KEY },
      now: new Date(NOW),
    });
    assert.equal(request.headers.get('authorization'), expected.authorization);
    assert.match(
      request.headers.get('authorization') ?? '',
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261210\/us-east-1\/sms-voice\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/u,
    );

    const log = lines.join('\n');
    for (const secret of [PHONE, CODE, SECRET_KEY, expected.authorization ?? '']) {
      assert.ok(!log.includes(secret), 'neither the phone, the code nor the keys are logged');
    }
    assert.match(log, /aws-sms/u);
  },
);

Deno.test('a sender ID or pool, another region, set, and price', async () => {
  const { sent } = await run({
    env: {
      AWS_SMS_ORIGINATION_IDENTITY: 'FULMIS',
      AWS_SMS_REGION: 'us-west-2',
      AWS_SMS_CONFIGURATION_SET: 'other-set',
      AWS_SMS_MAX_PRICE: '0.05',
    },
  });
  assert.equal(sent[0]?.url, 'https://sms-voice.us-west-2.amazonaws.com/');
  assert.equal(sent[0]?.body.OriginationIdentity, 'FULMIS');
  assert.equal(sent[0]?.body.ConfigurationSetName, 'other-set');
  assert.equal(sent[0]?.body.MaxPrice, '0.05');
  assert.match(sent[0]?.headers.get('authorization') ?? '', /\/us-west-2\/sms-voice\//u);
});

Deno.test('a missing or malformed AWS setting answers 503 and sends nothing', async () => {
  for (const env of [
    { AWS_SMS_ACCESS_KEY_ID: undefined },
    { AWS_SMS_ACCESS_KEY_ID: 'AKIA-short' },
    { AWS_SMS_SECRET_ACCESS_KEY: undefined },
    { AWS_SMS_SECRET_ACCESS_KEY: 'short' },
    // The region is part of the host: nothing that could point elsewhere.
    { AWS_SMS_REGION: 'evil.test/x' },
    { AWS_SMS_REGION: 'us-east-1.evil.test#' },
    { AWS_SMS_CONFIGURATION_SET: 'bad name' },
    { AWS_SMS_ORIGINATION_IDENTITY: 'bad"id' },
    { AWS_SMS_MAX_PRICE: '100' },
    { AWS_SMS_MAX_PRICE: '1.123456' },
    // WhatsApp only goes through Twilio.
    { SEND_SMS_CHANNEL: 'whatsapp', TWILIO_WHATSAPP_CONTENT_SID: 'HX1' },
    { SEND_SMS_PROVIDER: 'carrier-pigeon' },
  ]) {
    const { response, sent } = await run({ env });
    assert.equal(response.status, 503, JSON.stringify(env));
    assert.equal(sent.length, 0, JSON.stringify(env));
  }
});

Deno.test('without SEND_SMS_PROVIDER it still uses Twilio, as before AWS3', async () => {
  const { response, sent } = await run({ env: { SEND_SMS_PROVIDER: undefined } });
  assert.equal(response.status, 200);
  assert.match(sent[0]?.url ?? '', /^https:\/\/api\.twilio\.com\//u);
});

Deno.test('an AWS refusal is an error for Auth, logged by type only', async () => {
  const { response, lines } = await run({
    answer: () =>
      new Response(`{"message":"bad +${PHONE}","Fields":[{"Name":"DestinationPhoneNumber"}]}`, {
        status: 400,
        headers: {
          'x-amzn-errortype': 'ValidationException:http://internal.amazon.com/coral/',
        },
      }),
  });
  assert.equal(response.status, 502);
  const log = lines.join('\n');
  assert.match(log, /ValidationException/u);
  assert.ok(!log.includes(PHONE) && !log.includes(CODE) && !log.includes('coral'));

  const denied = await run({
    answer: () =>
      new Response('{}', { status: 400, headers: { 'x-amzn-errortype': 'AccessDeniedException' } }),
  });
  assert.equal(denied.response.status, 502);
  assert.match(denied.lines.join('\n'), /AccessDeniedException/u);

  const down = await run({
    answer: () => {
      throw new TypeError('network');
    },
  });
  assert.equal(down.response.status, 502);
});
