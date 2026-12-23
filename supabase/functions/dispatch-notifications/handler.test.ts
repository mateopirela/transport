// deno test supabase/functions — Edge Function `dispatch-notifications` (B09)
// with simulated Supabase, Expo Push and Resend (no network, no keys).
import assert from 'node:assert/strict';
import {
  encryptForBrowser,
  fromBase64Url,
  importVapidKeys,
  toBase64Url,
  type BrowserSubscription,
} from './web-push.ts';
import {
  EXPO_PUSH_URL,
  RESEND_URL,
  handleDispatch,
  pushData,
  type ClaimedNotification,
  type Dependencies,
  type DispatchResult,
} from './handler.ts';

const SECRET = 'test-dispatch-secret';
const LOAD = '0b6a8f0e-7f43-4f6e-9d2a-3f1e2d4c5b6a';
const ROUTE = { loadId: LOAD, originCity: 'Monterrey', destinationCity: 'Guadalajara' };
const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbb]';
const TOKEN_C = 'ExponentPushToken[cccccccccccc]';

const row = (id: string, overrides: Partial<ClaimedNotification> = {}): ClaimedNotification => ({
  id,
  user_id: `user-${id}`,
  type: 'offer_received',
  data: { ...ROUTE, amountCents: 3_450_000 },
  created_at: '2026-10-20T12:00:00Z',
  attempt: 1,
  push_pending: true,
  email_pending: true,
  email: null,
  role: 'manager',
  push_tokens: [],
  ...overrides,
});

interface Call {
  url: string;
  body: unknown;
  headers: Record<string, string>;
  init: RequestInit;
}

function setup(options: {
  batches: ClaimedNotification[][];
  env?: Record<string, string | undefined>;
  expo?: (messages: { to: string }[]) => Response;
  resend?: () => Response;
  /** Answer of a browser's push service (201 by default). */
  webPush?: (url: string) => Response | Promise<Response>;
  claimFails?: boolean;
  /** Answer of consume_service_rate_limit (seconds to wait; 0 = allowed). */
  rateLimit?: () => Response;
}) {
  const calls: Call[] = [];
  const batches = [...options.batches];
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: 'http://supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    NOTIFICATIONS_DISPATCH_SECRET: SECRET,
    EMAIL_PROVIDER_API_KEY: 'resend-key',
    EMAIL_FROM: 'Avisos <avisos@transport.test>',
    SITE_URL: 'https://transport.test',
    ...options.env,
  };
  const deps: Dependencies = {
    env: (name) => env[name],
    fetch: (url, init) => {
      const body =
        init.body instanceof Uint8Array
          ? init.body
          : init.body
            ? JSON.parse(String(init.body))
            : null;
      calls.push({ url, body, headers: init.headers as Record<string, string>, init });
      if (url.endsWith('/rpc/consume_service_rate_limit'))
        return Promise.resolve(options.rateLimit?.() ?? Response.json(0));
      if (url.endsWith('/rpc/claim_notifications')) {
        if (options.claimFails) return Promise.resolve(new Response('{}', { status: 500 }));
        return Promise.resolve(Response.json(batches.shift() ?? []));
      }
      if (url.endsWith('/rpc/record_notification_dispatch'))
        return Promise.resolve(Response.json((body as { p_results: unknown[] }).p_results.length));
      if (url.endsWith('/rpc/delete_push_tokens')) return Promise.resolve(Response.json(1));
      if (url.endsWith('/rpc/delete_web_push_subscriptions'))
        return Promise.resolve(Response.json(1));
      if (
        url.startsWith('https://fcm.googleapis.com/') ||
        url.startsWith('https://web.push.apple.com/')
      )
        return Promise.resolve(options.webPush?.(url) ?? new Response(null, { status: 201 }));
      if (url === EXPO_PUSH_URL) {
        const messages = body as { to: string }[];
        return Promise.resolve(
          options.expo?.(messages) ??
            Response.json({
              data: messages.map(() => ({ status: 'ok', id: crypto.randomUUID() })),
            }),
        );
      }
      if (url === RESEND_URL)
        return Promise.resolve(options.resend?.() ?? Response.json({ id: 'email-1' }));
      return Promise.reject(new Error(`unexpected ${url}`));
    },
  };
  const of = (suffix: string) => calls.filter((c) => c.url.endsWith(suffix));
  const recorded = () =>
    of('/rpc/record_notification_dispatch').flatMap(
      (c) => (c.body as { p_results: DispatchResult[] }).p_results,
    );
  return { calls, deps, of, recorded };
}

const post = (secret: string | null = SECRET) =>
  new Request('http://functions.test/dispatch-notifications', {
    method: 'POST',
    headers: secret === null ? {} : { 'x-dispatch-secret': secret },
  });

Deno.test('only POST with the dispatch secret is accepted', async () => {
  const { deps, calls } = setup({ batches: [] });
  assert.equal(
    (await handleDispatch(new Request('http://functions.test/', { method: 'GET' }), deps)).status,
    405,
  );
  assert.equal((await handleDispatch(post(null), deps)).status, 401);
  assert.equal((await handleDispatch(post('wrong'), deps)).status, 401);
  assert.equal(calls.length, 0);

  const unconfigured = setup({ batches: [], env: { NOTIFICATIONS_DISPATCH_SECRET: undefined } });
  const response = await handleDispatch(post(''), unconfigured.deps);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'not_configured' });
});

Deno.test(
  'sends push to every device and email to web users, then records each result',
  async () => {
    const shipper = row('n1', { role: 'shipper', email: 'sara@s.test' });
    const carrier = row('n2', { type: 'load_match', push_tokens: [TOKEN_A, TOKEN_B] });
    const operator = row('n3', {
      type: 'trip_assigned',
      role: 'operator',
      email: 'oscar@a.test',
      push_tokens: [TOKEN_C],
    });
    const { deps, of, recorded } = setup({
      batches: [[shipper, carrier, operator]],
      expo: (messages) =>
        Response.json({
          data: messages.map((m) =>
            m.to === TOKEN_B
              ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
              : m.to === TOKEN_C
                ? {
                    status: 'error',
                    message: 'slow down',
                    details: { error: 'MessageRateExceeded' },
                  }
                : { status: 'ok', id: 't' },
          ),
        }),
    });

    const response = await handleDispatch(post(), deps);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      claimed: 3,
      pushed: 1,
      emailed: 1,
      simulatedEmails: 0,
      retried: 1,
      invalidTokens: 1,
      webPushed: 0,
      goneBrowsers: 0,
    });

    // One Expo request with the three devices, rendered with the shared copy.
    const [expo] = of(EXPO_PUSH_URL);
    const messages = expo!.body as { to: string; title: string; body: string; data: unknown }[];
    assert.deepEqual(
      messages.map((m) => m.to),
      [TOKEN_A, TOKEN_B, TOKEN_C],
    );
    assert.equal(messages[0]!.title, 'Carga compatible');
    assert.equal(
      messages[0]!.body,
      'Hay una carga nueva Monterrey → Guadalajara compatible con tu unidad.',
    );
    assert.deepEqual(messages[0]!.data, { loadId: LOAD, notificationId: 'n2', type: 'load_match' });

    // Email only for the shipper (the operator uses the app), with an idempotency key.
    const emails = of(RESEND_URL);
    assert.equal(emails.length, 1);
    const email = emails[0]!.body as Record<string, unknown>;
    assert.deepEqual(email.to, ['sara@s.test']);
    assert.equal(email.subject, 'Nueva oferta · Transporte de carga');
    assert.match(String(email.html), /https:\/\/transport\.test\/cliente\/cargas\//u);
    assert.equal(emails[0]!.headers['Idempotency-Key'], 'notification-n1');
    assert.equal(emails[0]!.headers.Authorization, 'Bearer resend-key');

    assert.deepEqual(of('/rpc/delete_push_tokens')[0]!.body, { p_tokens: [TOKEN_B] });
    assert.deepEqual(recorded(), [
      { id: 'n1', attempt: 1, push: 'skipped', email: 'sent', web_push: 'skipped' },
      {
        id: 'n2',
        attempt: 1,
        push: 'sent',
        email: 'skipped',
        web_push: 'skipped',
        error: 'push: DeviceNotRegistered',
      },
      {
        id: 'n3',
        attempt: 1,
        push: 'retry',
        email: 'skipped',
        web_push: 'skipped',
        error: 'push: MessageRateExceeded',
      },
    ]);
    assert.equal(of('/rpc/claim_notifications').length, 1, 'a short batch ends the run');
    const claim = of('/rpc/claim_notifications')[0]!;
    assert.equal(claim.headers.Authorization, 'Bearer service-key');
  },
);

Deno.test('a retry only sends the channels that are still pending', async () => {
  const pushDone = row('n1', {
    role: 'shipper',
    email: 'sara@s.test',
    push_tokens: [TOKEN_A],
    push_pending: false,
    attempt: 2,
  });
  const emailDone = row('n2', {
    role: 'shipper',
    email: 'sara@s.test',
    push_tokens: [TOKEN_B],
    email_pending: false,
    attempt: 3,
  });
  const { deps, of, recorded } = setup({ batches: [[pushDone, emailDone]] });
  await handleDispatch(post(), deps);

  assert.deepEqual(
    (of(EXPO_PUSH_URL)[0]!.body as { to: string }[]).map((m) => m.to),
    [TOKEN_B],
  );
  assert.equal(of(RESEND_URL).length, 1);
  assert.equal(of(RESEND_URL)[0]!.headers['Idempotency-Key'], 'notification-n1');
  assert.deepEqual(recorded(), [
    { id: 'n1', attempt: 2, push: 'skipped', email: 'sent', web_push: 'skipped' },
    { id: 'n2', attempt: 3, push: 'sent', email: 'skipped', web_push: 'skipped' },
  ]);
});

Deno.test('without an email provider the email is simulated, not sent', async () => {
  const { deps, of, recorded } = setup({
    batches: [[row('n1', { role: 'admin', email: 'admin@x.test' })]],
    env: { EMAIL_PROVIDER_API_KEY: undefined },
  });
  const response = await handleDispatch(post(), deps);
  assert.equal((await response.json()).simulatedEmails, 1);
  assert.equal(of(RESEND_URL).length, 0);
  assert.equal(of(EXPO_PUSH_URL).length, 0, 'no devices, no push request');
  assert.deepEqual(recorded(), [
    { id: 'n1', attempt: 1, push: 'skipped', email: 'skipped', web_push: 'skipped' },
  ]);
});

Deno.test('Logística gets the email of a brokered load, with its area (W2)', async () => {
  const { deps, of, recorded } = setup({
    batches: [
      [
        row('n1', {
          type: 'brokered_quote_approved',
          role: 'logistics',
          email: 'logistica@x.test',
          data: { ...ROUTE, amountCents: 1_200_000 },
        }),
      ],
    ],
    env: { SITE_URL: 'https://transport.example' },
  });
  await handleDispatch(post(), deps);
  assert.equal(of(RESEND_URL).length, 1);
  assert.match(JSON.stringify(of(RESEND_URL)[0]!.body), /transport\.example\/logistica/u);
  assert.equal(recorded()[0]!.email, 'sent');
});

Deno.test(
  'an employee of Logística gets the email of a rejected quote, on its load (L4)',
  async () => {
    const { deps, of, recorded } = setup({
      batches: [
        [
          row('n1', {
            type: 'brokered_quote_rejected',
            role: 'logistics_employee',
            email: 'empleado@x.test',
            data: { ...ROUTE, amountCents: 1_200_000, reason: 'Muy caro' },
          }),
        ],
      ],
      env: { SITE_URL: 'https://transport.example' },
    });
    await handleDispatch(post(), deps);
    assert.equal(of(RESEND_URL).length, 1);
    assert.match(
      JSON.stringify(of(RESEND_URL)[0]!.body),
      new RegExp(`transport\\.example/logistica/cargas/${LOAD}`, 'u'),
    );
    assert.equal(recorded()[0]!.email, 'sent');
  },
);

Deno.test(
  'the principal of Logística gets the email of a margin approval, on its load (L5)',
  async () => {
    const { deps, of, recorded } = setup({
      batches: [
        [
          row('n1', {
            type: 'margin_approval_requested',
            role: 'logistics',
            email: 'jp@x.test',
            data: { ...ROUTE, amountCents: 1_100_000, requesterName: 'Ana' },
          }),
        ],
      ],
      env: { SITE_URL: 'https://transport.example' },
    });
    await handleDispatch(post(), deps);
    assert.equal(of(RESEND_URL).length, 1);
    assert.match(
      JSON.stringify(of(RESEND_URL)[0]!.body),
      new RegExp(`transport\\.example/logistica/cargas/${LOAD}`, 'u'),
    );
    assert.equal(recorded()[0]!.email, 'sent');
  },
);

Deno.test('internal chat messages go by push only, never by email (H1)', async () => {
  const TRIP = '5eed0008-0000-4000-8000-000000000001';
  const CONVERSATION = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  const { deps, of, recorded } = setup({
    batches: [
      [
        row('n1', {
          type: 'internal_message',
          role: 'coordinator',
          email: 'andrea@t.test',
          push_tokens: [TOKEN_A],
          data: {
            ...ROUTE,
            tripId: TRIP,
            conversationId: CONVERSATION,
            senderName: 'Pedro López',
            preview: 'Ya llegué a cargar',
          },
        }),
      ],
    ],
  });
  await handleDispatch(post(), deps);
  assert.equal(of(RESEND_URL).length, 0);
  const messages = of(EXPO_PUSH_URL)[0]!.body as { title: string; body: string; data: unknown }[];
  assert.equal(messages[0]!.title, 'Mensaje de Pedro López');
  assert.equal(messages[0]!.body, 'Ya llegué a cargar');
  assert.deepEqual(messages[0]!.data, {
    loadId: LOAD,
    tripId: TRIP,
    conversationId: CONVERSATION,
    notificationId: 'n1',
    type: 'internal_message',
  });
  assert.deepEqual(recorded(), [
    { id: 'n1', attempt: 1, push: 'sent', email: 'skipped', web_push: 'skipped' },
  ]);
});

Deno.test('messages of the chat with the shipper go by push only, never by email', async () => {
  const TRIP = '5eed0008-0000-4000-8000-000000000001';
  const CONVERSATION = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  const data = {
    ...ROUTE,
    kind: 'trip',
    tripId: TRIP,
    conversationId: CONVERSATION,
    senderName: 'Andrea Ruiz',
    preview: 'El operador sale a las 6.',
  };
  const { deps, of, recorded } = setup({
    batches: [
      [
        // The shipper uses the web (no push token): inbox only.
        row('n1', { type: 'chat_message', role: 'shipper', email: 'sara@s.test', data }),
        row('n2', {
          type: 'chat_message',
          role: 'manager',
          email: 'mario@t.test',
          push_tokens: [TOKEN_A],
          data,
        }),
      ],
    ],
  });
  await handleDispatch(post(), deps);
  assert.equal(of(RESEND_URL).length, 0);
  const messages = of(EXPO_PUSH_URL)[0]!.body as { title: string; body: string; data: unknown }[];
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.title, 'Mensaje de Andrea Ruiz');
  assert.equal(messages[0]!.body, 'El operador sale a las 6.');
  assert.deepEqual(messages[0]!.data, {
    loadId: LOAD,
    tripId: TRIP,
    conversationId: CONVERSATION,
    notificationId: 'n2',
    type: 'chat_message',
  });
  assert.deepEqual(recorded(), [
    { id: 'n1', attempt: 1, push: 'skipped', email: 'skipped', web_push: 'skipped' },
    { id: 'n2', attempt: 1, push: 'sent', email: 'skipped', web_push: 'skipped' },
  ]);
});

Deno.test('email failures: temporary ones are retried, permanent ones are not', async () => {
  for (const [status, outcome] of [
    [429, 'retry'],
    [500, 'retry'],
    [409, 'retry'],
    [422, 'failed'],
  ] as const) {
    const { deps, recorded } = setup({
      batches: [[row('n1', { role: 'shipper', email: 'sara@s.test' })]],
      resend: () => new Response('{}', { status }),
    });
    await handleDispatch(post(), deps);
    assert.deepEqual(recorded(), [
      {
        id: 'n1',
        attempt: 1,
        push: 'skipped',
        email: outcome,
        web_push: 'skipped',
        error: `email: HTTP ${status}`,
      },
    ]);
  }
});

Deno.test('a failed Expo request is retried for every notification in it', async () => {
  const { deps, recorded } = setup({
    batches: [[row('n1', { push_tokens: [TOKEN_A] }), row('n2', { push_tokens: [TOKEN_B] })]],
    expo: () => new Response('{}', { status: 503 }),
  });
  await handleDispatch(post(), deps);
  assert.deepEqual(
    recorded().map((r) => [r.id, r.push, r.error]),
    [
      ['n1', 'retry', 'push: RequestFailed'],
      ['n2', 'retry', 'push: RequestFailed'],
    ],
  );
});

Deno.test('each channel reports its own outcome: a permanent and a temporary failure', async () => {
  const { deps, recorded } = setup({
    batches: [[row('n1', { role: 'shipper', email: 'sara@s.test', push_tokens: [TOKEN_A] })]],
    expo: () => new Response('{}', { status: 503 }),
    resend: () => new Response('{}', { status: 422 }),
  });
  await handleDispatch(post(), deps);
  assert.deepEqual(recorded(), [
    {
      id: 'n1',
      attempt: 1,
      push: 'retry',
      email: 'failed',
      web_push: 'skipped',
      error: 'push: RequestFailed; email: HTTP 422',
    },
  ]);
});

Deno.test('a push whose result could not be recorded is not sent again', async () => {
  // First run: Expo accepts the push, but recording the result fails.
  const first = setup({ batches: [[row('n1', { push_tokens: [TOKEN_A] })]] });
  const failingDeps: Dependencies = {
    ...first.deps,
    fetch: (url, init) =>
      url.endsWith('/rpc/record_notification_dispatch')
        ? Promise.resolve(new Response('{}', { status: 500 }))
        : first.deps.fetch(url, init),
  };
  assert.equal((await handleDispatch(post(), failingDeps)).status, 502);
  assert.equal(first.of(EXPO_PUSH_URL).length, 1);

  // Next claim (after the lease): claim_notifications turned the in-flight
  // push into `unknown`, so it comes back with push_pending = false.
  const second = setup({
    batches: [[row('n1', { push_tokens: [TOKEN_A], push_pending: false, attempt: 2 })]],
  });
  await handleDispatch(post(), second.deps);
  assert.equal(second.of(EXPO_PUSH_URL).length, 0, 'the push is not resent');
  assert.deepEqual(second.recorded(), [
    { id: 'n1', attempt: 2, push: 'skipped', email: 'skipped', web_push: 'skipped' },
  ]);
});

Deno.test('claims batches until the queue is empty', async () => {
  const full = Array.from({ length: 50 }, (_, i) => row(`n${i}`));
  const { deps, of } = setup({ batches: [full, [row('last')]] });
  const response = await handleDispatch(post(), deps);
  assert.equal((await response.json()).claimed, 51);
  assert.equal(of('/rpc/claim_notifications').length, 2);
  assert.equal(of('/rpc/record_notification_dispatch').length, 2);
});

Deno.test('a failing claim answers 502 and records nothing', async () => {
  const { deps, of } = setup({ batches: [], claimFails: true });
  const response = await handleDispatch(post(), deps);
  assert.equal(response.status, 502);
  assert.equal(of('/rpc/record_notification_dispatch').length, 0);
});

Deno.test('runs are rate limited: one global counter, fail closed', async () => {
  const allowed = setup({ batches: [] });
  assert.equal((await handleDispatch(post(), allowed.deps)).status, 200);
  const [limit] = allowed.of('/rpc/consume_service_rate_limit');
  assert.deepEqual(limit!.body, { p_bucket: 'dispatch-notifications', p_subject: 'global' });
  assert.equal(limit!.headers.Authorization, 'Bearer service-key');

  const limited = setup({ batches: [[row('n1')]], rateLimit: () => Response.json(42) });
  const response = await handleDispatch(post(), limited.deps);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '42');
  assert.equal(limited.of('/rpc/claim_notifications').length, 0, 'nothing is claimed');

  const errors = console.error;
  console.error = () => {};
  try {
    for (const rateLimit of [
      () => new Response('{}', { status: 500 }),
      () => Response.json('soon'),
    ]) {
      const failing = setup({ batches: [[row('n1')]], rateLimit });
      assert.equal((await handleDispatch(post(), failing.deps)).status, 502);
      assert.equal(failing.of('/rpc/claim_notifications').length, 0);
    }
  } finally {
    console.error = errors;
  }
});

Deno.test('push data carries ids only, never free text', () => {
  assert.deepEqual(
    pushData(
      row('n1', {
        type: 'document_rejected',
        data: { documentId: 'd1', reviewNotes: 'Es ilegible', ownerId: 'o1', amountCents: 5 },
      }),
    ),
    { documentId: 'd1', ownerId: 'o1', notificationId: 'n1', type: 'document_rejected' },
  );
});

Deno.test(
  "a rejected company: the admin's reason goes in the email, never in the push (S1)",
  async () => {
    const REASON = 'La constancia no coincide con el RFC.';
    const { deps, of } = setup({
      batches: [
        [
          row('n1', {
            type: 'company_rejected',
            role: 'manager',
            email: 'gema@t.test',
            push_tokens: [TOKEN_A],
            data: { companyId: 'c0', companyName: 'Fletes del Norte', reason: REASON },
          }),
        ],
      ],
    });
    await handleDispatch(post(), deps);
    const [push] = of(EXPO_PUSH_URL)[0]!.body as { title: string; body: string; data: unknown }[];
    assert.equal(push!.title, 'Tu cuenta necesita cambios');
    assert.equal(JSON.stringify(push).includes('constancia'), false);
    assert.deepEqual(push!.data, {
      companyId: 'c0',
      notificationId: 'n1',
      type: 'company_rejected',
    });
    const email = of(RESEND_URL)[0]!.body as Record<string, unknown>;
    assert.equal(String(email.html).includes(REASON), true);
  },
);

Deno.test('emails the carrier staff with a link to the carrier web (G10a)', async () => {
  const negotiationId = '1c7b9f1f-8a54-4a7f-8e3b-4a2f3e5d6c7b';
  const coordinator = row('n1', {
    type: 'counter_offer_received',
    role: 'coordinator',
    email: 'andrea@trn.test',
    data: { ...ROUTE, negotiationId, amountCents: 3_700_000 },
  });
  const manager = row('n2', { type: 'load_match', role: 'manager', email: 'jorge@trn.test' });
  const operator = row('n3', { type: 'trip_assigned', role: 'operator', email: 'pedro@trn.test' });
  const { deps, of, recorded } = setup({ batches: [[coordinator, manager, operator]] });

  const response = await handleDispatch(post(), deps);
  assert.equal(response.status, 200);
  const emails = of(RESEND_URL);
  assert.equal(emails.length, 2, 'the operator only uses the app');
  const [first, second] = emails.map((e) => e.body as Record<string, unknown>);
  assert.deepEqual(first!.to, ['andrea@trn.test']);
  assert.match(
    String(first!.html),
    new RegExp(`https://transport\\.test/transportista/negociaciones/${negotiationId}`, 'u'),
  );
  assert.deepEqual(second!.to, ['jorge@trn.test']);
  assert.match(String(second!.html), /https:\/\/transport\.test\/transportista\/cargas\//u);
  assert.deepEqual(
    recorded().map((r) => r.email),
    ['sent', 'sent', 'skipped'],
  );
});

Deno.test('emails the employees of Logística the notices of trips and incidents (L7)', async () => {
  const confirmed = row('n1', {
    type: 'trip_confirmed_logistics',
    role: 'logistics_employee',
    email: 'ana@log.test',
  });
  const incident = row('n2', {
    type: 'incident_reported',
    role: 'logistics_employee',
    email: 'beto@log.test',
  });
  const { deps, of, recorded } = setup({ batches: [[confirmed, incident]] });

  const response = await handleDispatch(post(), deps);
  assert.equal(response.status, 200);
  assert.deepEqual(
    of(RESEND_URL).map((e) => (e.body as { to: string[] }).to),
    [['ana@log.test'], ['beto@log.test']],
  );
  assert.deepEqual(
    recorded().map((r) => r.email),
    ['sent', 'sent'],
  );
});

// ---------------------------------------------------------------------------
// Web Push (M4). Throwaway keys, made for each run.
// ---------------------------------------------------------------------------

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;

async function throwawayVapid() {
  const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    env: { VAPID_PUBLIC_KEY: toBase64Url(raw), VAPID_PRIVATE_KEY: jwk.d! },
    verifyKey: pair.publicKey,
  };
}

/** A browser: its subscription, and how it reads what it receives (RFC 8291). */
async function browser(id: string, endpoint = `https://fcm.googleapis.com/fcm/send/${id}`) {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const text = new TextEncoder();
  const hkdf = async (
    salt: BufferSource,
    secret: BufferSource,
    info: BufferSource,
    size: number,
  ) => {
    const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
    return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8);
  };
  const read = async (body: Uint8Array<ArrayBuffer>) => {
    const salt = body.slice(0, 16);
    const sender = body.slice(21, 21 + 65);
    const shared = await crypto.subtle.deriveBits(
      {
        name: 'ECDH',
        public: await crypto.subtle.importKey(
          'raw',
          sender,
          { name: 'ECDH', namedCurve: 'P-256' },
          false,
          [],
        ),
      },
      keys.privateKey,
      256,
    );
    const info = new Uint8Array([...text.encode('WebPush: info\0'), ...publicKey, ...sender]);
    const secret = await hkdf(auth, shared, info, 32);
    const key = await hkdf(salt, secret, text.encode('Content-Encoding: aes128gcm\0'), 16);
    const iv = await hkdf(salt, secret, text.encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']),
        body.slice(86),
      ),
    );
    assert.equal(plain.at(-1), 2);
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
  };
  const subscription: BrowserSubscription = {
    id,
    endpoint,
    p256dh: toBase64Url(publicKey),
    auth: toBase64Url(auth),
  };
  return { subscription, read };
}

const webRow = (id: string, browsers: BrowserSubscription[], extra = {}) =>
  row(id, {
    type: 'brokered_quote_approved',
    role: 'logistics',
    web_push_pending: true,
    web_push_subscriptions: browsers,
    ...extra,
  });

Deno.test('web push: encrypts as the example of RFC 8291', async () => {
  const publicKey = fromBase64Url(
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  );
  const point = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(publicKey.slice(1, 33)),
    y: toBase64Url(publicKey.slice(33)),
  };
  const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
  const keys = {
    publicKey: await crypto.subtle.importKey('jwk', point, algorithm, true, []),
    privateKey: await crypto.subtle.importKey(
      'jwk',
      { ...point, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
      algorithm,
      true,
      ['deriveBits'],
    ),
  };
  const body = await encryptForBrowser(
    {
      p256dh:
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    'When I grow up, I want to be a watermelon',
    { salt: fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw'), keys },
  );
  assert.equal(
    toBase64Url(body),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

Deno.test(
  'web push: every browser of Logística gets the notice, encrypted and signed',
  async () => {
    const vapid = await throwawayVapid();
    const a = await browser('a');
    const b = await browser('b', 'https://web.push.apple.com/b');
    const now = Date.parse('2026-12-22T12:00:00Z');
    const { deps, calls, recorded } = setup({
      batches: [[webRow('n1', [a.subscription, b.subscription])]],
      env: vapid.env,
    });
    const response = await handleDispatch(post(), { ...deps, now: () => now });
    assert.equal((await response.json()).webPushed, 1);
    const [toA, toB] = [a, b].map((x) => calls.find((c) => c.url === x.subscription.endpoint)!);

    const notice = await a.read(toA!.body as Uint8Array<ArrayBuffer>);
    assert.deepEqual(notice, {
      id: 'n1',
      title: 'El cliente aceptó el precio',
      // The amount of the row (34,500) is not in the text of a locked screen.
      body: 'Aceptó su precio por la carga Monterrey → Guadalajara. Ya está publicada a los transportistas.',
      path: '/logistica/notificaciones',
    });
    assert.deepEqual(await b.read(toB!.body as Uint8Array<ArrayBuffer>), notice);

    assert.equal(toA!.headers['Content-Encoding'], 'aes128gcm');
    assert.equal(toA!.headers.TTL, '86400');
    assert.equal(toA!.init.redirect, 'manual');
    const [, token, key] = /^vapid t=([^,]+), k=(.+)$/u.exec(toB!.headers.Authorization!)!;
    assert.equal(key, vapid.env.VAPID_PUBLIC_KEY);
    const [header, claims, signature] = token!.split('.');
    assert.deepEqual(JSON.parse(atob(claims!.replace(/-/gu, '+').replace(/_/gu, '/'))), {
      aud: 'https://web.push.apple.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'https://transport.test',
    });
    assert.ok(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        vapid.verifyKey,
        fromBase64Url(signature!),
        new TextEncoder().encode(`${header}.${claims}`),
      ),
    );
    assert.deepEqual(recorded(), [
      { id: 'n1', attempt: 1, push: 'skipped', email: 'skipped', web_push: 'sent' },
    ]);
  },
);

Deno.test(
  'web push: without keys, or with wrong ones, the other channels work the same',
  async () => {
    const { env } = await throwawayVapid();
    const other = await throwawayVapid();
    const { subscription } = await browser('a');
    for (const keys of [
      {},
      { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY },
      { VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY },
      { VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'y' },
      { ...env, VAPID_PRIVATE_KEY: other.env.VAPID_PRIVATE_KEY },
    ]) {
      const { deps, calls, recorded } = setup({
        batches: [[webRow('n1', [subscription], { email: 'jp@l.test', push_tokens: [TOKEN_A] })]],
        env: keys,
      });
      assert.equal((await handleDispatch(post(), deps)).status, 200);
      assert.equal(calls.filter((c) => c.url === subscription.endpoint).length, 0);
      assert.deepEqual(recorded(), [
        { id: 'n1', attempt: 1, push: 'sent', email: 'sent', web_push: 'skipped' },
      ]);
    }
    await assert.rejects(importVapidKeys(env.VAPID_PUBLIC_KEY, other.env.VAPID_PRIVATE_KEY));
  },
);

Deno.test('web push: nothing for a client, a row already sent or an older database', async () => {
  const vapid = await throwawayVapid();
  const { subscription } = await browser('a');
  const { deps, calls, recorded } = setup({
    batches: [
      [
        webRow('client', [subscription], { role: 'shipper' }),
        webRow('sent', [subscription], { web_push_pending: false }),
        webRow('old', [], { web_push_pending: undefined, web_push_subscriptions: undefined }),
      ],
    ],
    env: vapid.env,
  });
  await handleDispatch(post(), deps);
  assert.equal(calls.filter((c) => c.url === subscription.endpoint).length, 0);
  assert.deepEqual(
    recorded().map((r) => r.web_push),
    ['skipped', 'skipped', 'skipped'],
  );
});

Deno.test('web push: never connects to an address that is not a push service', async () => {
  const vapid = await throwawayVapid();
  const evil = await Promise.all(
    [
      'http://169.254.169.254/latest/meta-data',
      'https://localhost/x',
      'https://fcm.googleapis.com@evil.test/x',
      'https://fcm.googleapis.com.evil.test/x',
    ].map((endpoint, i) => browser(`e${i}`, endpoint)),
  );
  const { deps, calls, recorded } = setup({
    batches: [
      [
        webRow(
          'n1',
          evil.map((e) => e.subscription),
        ),
      ],
    ],
    env: vapid.env,
  });
  await handleDispatch(post(), deps);
  assert.ok(calls.every((c) => c.url.startsWith('http://supabase.test/')));
  assert.deepEqual(recorded()[0], {
    id: 'n1',
    attempt: 1,
    push: 'skipped',
    email: 'skipped',
    web_push: 'failed',
    error: 'web push: EndpointNotAllowed',
  });
});

Deno.test(
  'web push: forgets the browsers that are gone and retries only what may work later',
  async () => {
    const vapid = await throwawayVapid();
    const ok = (await browser('ok')).subscription;
    const gone = (await browser('gone')).subscription;
    const busy = (await browser('busy')).subscription;
    const refused = (await browser('refused')).subscription;
    const moved = (await browser('moved')).subscription;
    const down = (await browser('down')).subscription;
    const statuses: Record<string, number> = { gone: 410, busy: 503, refused: 403, moved: 307 };
    const { deps, of, recorded } = setup({
      batches: [
        [
          webRow('partial', [ok, gone, busy]),
          webRow('gone', [gone]),
          webRow('busy', [gone, busy]),
          webRow('refused', [refused, moved]),
          webRow('down', [down]),
        ],
      ],
      env: vapid.env,
      webPush: (url) => {
        const id = url.split('/').at(-1)!;
        if (id === 'down') return Promise.reject(new TypeError('network'));
        return new Response(null, { status: statuses[id] ?? 201 });
      },
    });
    await handleDispatch(post(), deps);
    assert.deepEqual(
      recorded().map((r) => [r.id, r.web_push, r.error]),
      [
        ['partial', 'sent', 'web push: HTTP 410, HTTP 503'],
        ['gone', 'failed', 'web push: HTTP 410'],
        ['busy', 'retry', 'web push: HTTP 410, HTTP 503'],
        ['refused', 'failed', 'web push: HTTP 403, HTTP 307'],
        ['down', 'retry', 'web push: TypeError'],
      ],
    );
    assert.deepEqual(of('/rpc/delete_web_push_subscriptions')[0]!.body, { p_ids: ['gone'] });
  },
);
