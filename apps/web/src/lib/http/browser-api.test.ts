import { describe, expect, it, vi } from 'vitest';

import { isSameOriginJson, MAX_BODY_BYTES, readSmallJson } from './browser-api';

const json = { 'content-type': 'application/json' };
const allowed = (headers: Record<string, string>) => isSameOriginJson(new Headers(headers));

describe('isSameOriginJson (CSRF of the browser endpoints)', () => {
  it('believes the browser when it says where the request comes from', () => {
    expect(allowed({ ...json, 'sec-fetch-site': 'same-origin' })).toBe(true);
    for (const site of ['cross-site', 'same-site', 'none', '']) {
      // A matching Origin does not make up for it.
      expect(
        allowed({ ...json, 'sec-fetch-site': site, origin: 'https://w.test', host: 'w.test' }),
        site,
      ).toBe(false);
    }
  });

  it('compares Origin with the public host in browsers without Sec-Fetch-Site', () => {
    expect(allowed({ ...json, origin: 'https://w.test', host: 'w.test' })).toBe(true);
    expect(
      allowed({
        ...json,
        origin: 'https://w.test',
        host: 'internal',
        'x-forwarded-host': 'w.test',
      }),
    ).toBe(true);
    for (const origin of ['https://evil.test', 'https://w.test.evil.test', 'null', 'w.test']) {
      expect(allowed({ ...json, origin, host: 'w.test' }), origin).toBe(false);
    }
    expect(allowed({ ...json, host: 'w.test' })).toBe(false);
    expect(allowed({ ...json, origin: 'https://w.test' })).toBe(false);
  });

  it('refuses what a form can send', () => {
    const same = { 'sec-fetch-site': 'same-origin' };
    expect(allowed(same)).toBe(false);
    expect(allowed({ ...same, 'content-type': 'text/plain' })).toBe(false);
    expect(allowed({ ...same, 'content-type': 'multipart/form-data; boundary=x' })).toBe(false);
    expect(allowed({ ...same, 'content-type': 'Application/JSON; charset=utf-8' })).toBe(true);
  });
});

describe('readSmallJson', () => {
  const read = (body: string) =>
    readSmallJson(new Request('https://w.test', { method: 'POST', body }));

  it('reads small JSON and nothing else', async () => {
    expect(await read('{"a":1}')).toEqual({ a: 1 });
    expect(await read('{')).toBeNull();
    expect(await read(JSON.stringify('x'.repeat(MAX_BODY_BYTES)))).toBeNull();
  });

  it('stops reading a body without Content-Length at the limit', async () => {
    let chunks = 0;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunks += 1;
          controller.enqueue(new Uint8Array(1024));
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const request = new Request('https://w.test', {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit);
    expect(await readSmallJson(request)).toBeNull();
    expect(chunks).toBe(MAX_BODY_BYTES / 1024 + 1);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('joins a character split between two chunks', async () => {
    const bytes = new TextEncoder().encode('{"a":"ñ"}');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 7));
        controller.enqueue(bytes.slice(7));
        controller.close();
      },
    });
    const request = new Request('https://w.test', {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit);
    expect(await readSmallJson(request)).toEqual({ a: 'ñ' });
  });
});
