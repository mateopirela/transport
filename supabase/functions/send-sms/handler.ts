// Edge Function `send-sms` (W1, D15-E4): the optional "Send SMS Hook" of
// Supabase Auth. Auth makes the code and checks it; this only delivers it, so
// the platform can use WhatsApp or another provider without touching the web
// or the app. Twilio and Twilio Verify for plain SMS need no hook: they are
// set in the Supabase dashboard (docs/release.md).
//
// Providers (SEND_SMS_PROVIDER): `twilio` (the default, as in W1) or `aws`,
// AWS End User Messaging (AWS3, docs/plan-aws.md), signed with SigV4 by a
// send-only IAM user of infra/src/stacks/sms-stack.ts.
//
//   POST, signed by Auth (Standard Webhooks: webhook-id, webhook-timestamp and
//   webhook-signature, HMAC-SHA256 with SEND_SMS_HOOK_SECRETS).
//
// Without the hook secret or the provider's credentials it answers 503 and
// sends nothing. Neither the phone nor the code reach the logs.
import { phoneVerificationCopy } from '../../../packages/shared/src/copy/identity.ts';
import { createLogger, type Logger } from '../../../packages/shared/src/observability/logger.ts';
import { isE164Phone } from '../../../packages/shared/src/phone.ts';
import { signRequest } from './sigv4.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface Dependencies {
  env: (name: string) => string | undefined;
  fetch: FetchLike;
  log?: Logger;
  now?: () => number;
}

/** How old a signed request may be, in seconds (Standard Webhooks). */
export const TOLERANCE_SECONDS = 300;
/** Auth gives the hook 5 seconds. */
const REQUEST_TIMEOUT_MS = 4_000;
const MAX_BODY_BYTES = 64 * 1024;
const defaultLog = createLogger({ service: 'send-sms' });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The shape Auth expects of a hook that refuses. */
const fail = (status: number, message: string) =>
  json({ error: { http_code: status, message } }, status);

function fromBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The keys of SEND_SMS_HOOK_SECRETS: `v1,whsec_<base64>`, several separated by `|`. */
export function hookKeys(value: string | undefined): Uint8Array<ArrayBuffer>[] {
  return (value ?? '').split('|').flatMap((secret) => {
    const match = /^(?:v1,)?whsec_([A-Za-z0-9+/]+={0,2})$/u.exec(secret.trim());
    const key = match?.[1] ? fromBase64(match[1]) : null;
    // Standard Webhooks: 24 bytes or more.
    return key && key.length >= 24 ? [key] : [];
  });
}

/** Whether Auth signed this body, recently. crypto.subtle.verify compares in constant time. */
export async function isSignedByAuth(
  headers: Headers,
  body: string,
  keys: readonly Uint8Array<ArrayBuffer>[],
  nowMs: number,
): Promise<boolean> {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/u.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const bytes of keys) {
    const key = await crypto.subtle.importKey(
      'raw',
      bytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    for (const entry of signatures.split(' ')) {
      const signature = entry.startsWith('v1,') ? fromBase64(entry.slice(3)) : null;
      if (signature && (await crypto.subtle.verify('HMAC', key, signature, signed))) return true;
    }
  }
  return false;
}

/**
 * The body, or null past the limit. Anyone can call this address, so it stops
 * reading there instead of holding whatever is sent until the signature fails.
 */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    await request.body?.cancel();
    return null;
  }
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  // Leaving the loop cancels the rest of the body.
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BODY_BYTES) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

interface SmsRequest {
  phone: string;
  code: string;
}

/**
 * The code and where it goes. Confirming or changing a phone, the number is
 * the new one: `sms.phone` (recent versions of Auth) or `user.new_phone`;
 * `user.phone` is the one the account already had. Auth omits the plus sign.
 */
export function smsRequestOf(body: string): SmsRequest | null {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return null;
  }
  const { user, sms } = (payload ?? {}) as {
    user?: { phone?: unknown; new_phone?: unknown } | null;
    sms?: { otp?: unknown; phone?: unknown } | null;
  };
  const raw = [sms?.phone, user?.new_phone, user?.phone].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  const phone = raw === undefined ? null : `+${raw.replace(/^\+/u, '')}`;
  const code = sms?.otp;
  if (!isE164Phone(phone) || typeof code !== 'string' || !/^\d{6,10}$/u.test(code)) return null;
  return { phone, code };
}

export interface SmsProvider {
  readonly name: string;
  /** Sends the code; throws if the provider did not take it. */
  send(message: SmsRequest): Promise<void>;
}

/**
 * The provider of SEND_SMS_PROVIDER, or null when it is unknown or misses a
 * credential (the hook then answers 503 and sends nothing).
 */
export function providerFromEnv(deps: Dependencies): SmsProvider | null {
  const name = (deps.env('SEND_SMS_PROVIDER') ?? '').trim() || 'twilio';
  if (name === 'twilio') return twilioProvider(deps);
  if (name === 'aws') return awsProvider(deps);
  return null;
}

/**
 * Twilio Messages, by SMS or WhatsApp (SEND_SMS_CHANNEL). WhatsApp only takes
 * a template it approved (TWILIO_WHATSAPP_CONTENT_SID) whose variable 1 is
 * the code.
 */
function twilioProvider(deps: Dependencies): SmsProvider | null {
  const sid = deps.env('TWILIO_ACCOUNT_SID');
  const token = deps.env('TWILIO_AUTH_TOKEN');
  const from = deps.env('TWILIO_FROM');
  const channel = deps.env('SEND_SMS_CHANNEL') || 'sms';
  const contentSid = deps.env('TWILIO_WHATSAPP_CONTENT_SID');
  if (!sid || !/^AC[0-9a-f]{32}$/iu.test(sid) || !token || !from) return null;
  if (channel !== 'sms' && channel !== 'whatsapp') return null;
  if (channel === 'whatsapp' && !contentSid) return null;

  return {
    name: `twilio-${channel}`,
    async send({ phone, code }) {
      const form = new URLSearchParams();
      if (channel === 'whatsapp') {
        form.set('To', `whatsapp:${phone}`);
        form.set('From', `whatsapp:${from}`);
        form.set('ContentSid', contentSid ?? '');
        form.set('ContentVariables', JSON.stringify({ 1: code }));
      } else {
        form.set('To', phone);
        // A Messaging Service (MG…) or a number.
        form.set(from.startsWith('MG') ? 'MessagingServiceSid' : 'From', from);
        form.set('Body', phoneVerificationCopy.sms(code));
      }
      const response = await deps.fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${btoa(`${sid}:${token}`)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      // The answer repeats the phone and the text: it is never logged.
      await response.body?.cancel();
      if (!response.ok) throw new Error(`provider answered ${response.status}`);
    },
  };
}

/** Name of the configuration set that infra/src/stacks/sms-stack.ts creates. */
export const AWS_SMS_DEFAULT_CONFIGURATION_SET = 'transport-verification';
/**
 * Most it pays for one SMS, in US dollars. A text to Mexico costs a few cents
 * (por verificar in the AWS price list); above this End User Messaging does
 * not send it.
 */
export const AWS_SMS_DEFAULT_MAX_PRICE = '0.15';
/** The code expires in 10 minutes (docs/release.md §3.9): a later SMS is useless. */
const AWS_SMS_TIME_TO_LIVE_SECONDS = 600;
const AWS_NAME = /^[A-Za-z0-9_:/+-]{1,256}$/u;

/**
 * AWS End User Messaging SMS (`SendTextMessage`, API pinpoint-sms-voice-v2),
 * signed with SigV4. The keys are those of the send-only IAM user, which may
 * only send through the configuration set (the one that only allows Mexico).
 * SMS only: WhatsApp goes through Twilio.
 */
function awsProvider(deps: Dependencies): SmsProvider | null {
  const accessKeyId = deps.env('AWS_SMS_ACCESS_KEY_ID')?.trim();
  const secretAccessKey = deps.env('AWS_SMS_SECRET_ACCESS_KEY')?.trim();
  const region = deps.env('AWS_SMS_REGION')?.trim() || 'us-east-1';
  const configurationSet =
    deps.env('AWS_SMS_CONFIGURATION_SET')?.trim() || AWS_SMS_DEFAULT_CONFIGURATION_SET;
  const origination = deps.env('AWS_SMS_ORIGINATION_IDENTITY')?.trim() || undefined;
  const maxPrice = deps.env('AWS_SMS_MAX_PRICE')?.trim() || AWS_SMS_DEFAULT_MAX_PRICE;
  const channel = deps.env('SEND_SMS_CHANNEL') || 'sms';

  if (!accessKeyId || !/^(AKIA|ASIA)[A-Z0-9]{16}$/u.test(accessKeyId)) return null;
  if (!secretAccessKey || !/^[A-Za-z0-9/+]{40}$/u.test(secretAccessKey)) return null;
  // The region goes into the host name: nothing but a region shape.
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/u.test(region)) return null;
  if (!AWS_NAME.test(configurationSet)) return null;
  if (origination !== undefined && !AWS_NAME.test(origination)) return null;
  if (!/^\d{0,2}\.\d{1,5}$/u.test(maxPrice)) return null;
  if (channel !== 'sms') return null;

  const url = new URL(`https://sms-voice.${region}.amazonaws.com/`);
  return {
    name: 'aws-sms',
    async send({ phone, code }) {
      const body = JSON.stringify({
        DestinationPhoneNumber: phone,
        MessageBody: phoneVerificationCopy.sms(code),
        MessageType: 'TRANSACTIONAL',
        ConfigurationSetName: configurationSet,
        MaxPrice: maxPrice,
        TimeToLive: AWS_SMS_TIME_TO_LIVE_SECONDS,
        ...(origination ? { OriginationIdentity: origination } : {}),
      });
      const headers = await signRequest({
        method: 'POST',
        url,
        headers: {
          'content-type': 'application/x-amz-json-1.0',
          'x-amz-target': 'PinpointSMSVoiceV2.SendTextMessage',
        },
        body,
        region,
        service: 'sms-voice',
        credentials: { accessKeyId, secretAccessKey },
        now: new Date((deps.now ?? Date.now)()),
      });
      // `host` is set by fetch itself.
      delete headers.host;
      const response = await deps.fetch(url.toString(), {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // A validation error can repeat the phone: only the error type is kept.
      const type = (response.headers.get('x-amzn-errortype') ?? '')
        .split(':')[0]
        ?.replace(/[^A-Za-z]/gu, '')
        .slice(0, 64);
      await response.body?.cancel();
      if (!response.ok) {
        throw new Error(`provider answered ${response.status}${type ? ` ${type}` : ''}`);
      }
    },
  };
}

/** Country codes it sends to: an SMS abroad can cost many times more (toll fraud). */
function allowedPrefixes(deps: Dependencies): string[] {
  const configured = (deps.env('SEND_SMS_ALLOWED_PREFIXES') ?? '')
    .split(',')
    .map((prefix) => prefix.trim())
    .filter((prefix) => /^\+\d{1,6}$/u.test(prefix));
  return configured.length > 0 ? configured : ['+52'];
}

export async function handleSendSms(request: Request, deps: Dependencies): Promise<Response> {
  const log = deps.log ?? defaultLog;
  if (request.method !== 'POST') return fail(405, 'method not allowed');

  const keys = hookKeys(deps.env('SEND_SMS_HOOK_SECRETS'));
  const provider = providerFromEnv(deps);
  // Fail closed: without a secret nobody can be trusted, and without a
  // provider there is nothing to send with.
  if (keys.length === 0 || !provider) return fail(503, 'sms hook not configured');

  const body = await readBody(request);
  if (body === null) return fail(413, 'request too large');
  if (!(await isSignedByAuth(request.headers, body, keys, (deps.now ?? Date.now)()))) {
    return fail(401, 'invalid signature');
  }

  const message = smsRequestOf(body);
  if (!message) return fail(400, 'invalid payload');
  if (!allowedPrefixes(deps).some((prefix) => message.phone.startsWith(prefix))) {
    log.warn('country not allowed');
    return fail(422, 'country not allowed');
  }

  try {
    await provider.send(message);
  } catch (error) {
    log.error('sms not sent', { provider: provider.name, error });
    return fail(502, 'sms not sent');
  }
  log.info('sms sent', { provider: provider.name });
  return json({});
}
