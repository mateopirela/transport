import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { config, proxy } from '../proxy';
import { webAccessDenied } from './web-access';

const basic = (text: string) => `Basic ${Buffer.from(text).toString('base64')}`;

describe('webAccessDenied', () => {
  it('lets everything through when no password is set', () => {
    expect(webAccessDenied(null, undefined)).toBeNull();
    expect(webAccessDenied(null, '')).toBeNull();
  });

  it('lets through the right user and password only', () => {
    expect(webAccessDenied(basic('transport:s3cret'), 's3cret')).toBeNull();
    for (const header of [
      null,
      '',
      'Basic',
      'Basic ',
      's3cret',
      'Bearer s3cret',
      basic('transport:'),
      basic('transport'),
      basic('transport:s3cre'),
      basic('transport:s3cret2'),
      basic('admin:s3cret'),
      `${basic('transport:s3cret')}, ${basic('transport:x')}`,
    ]) {
      const denied = webAccessDenied(header, 's3cret');
      expect(denied?.status, String(header)).toBe(401);
      expect(denied?.headers.get('www-authenticate')).toMatch(/^Basic realm=/u);
      expect(denied?.headers.get('cache-control')).toBe('private, no-store');
    }
  });
});

describe('proxy with an access password', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('answers 401 before doing anything else, and works with the password', async () => {
    vi.stubEnv('WEB_ACCESS_PASSWORD', 's3cret');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const url = 'https://staging.example/cliente';
    expect((await proxy(new NextRequest(url))).status).toBe(401);
    const allowed = await proxy(
      new NextRequest(url, { headers: { authorization: basic('transport:s3cret') } }),
    );
    expect(allowed.status).toBe(307);
    expect(allowed.headers.get('location')).toBe('https://staging.example/login?next=%2Fcliente');
  });

  it('runs on every path but the static assets, whatever the path ends in', () => {
    const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    for (const url of [
      '/',
      '/login',
      '/viaje/token.png',
      '/compartido/token.svg',
      '/admin/documentos/x.jpg/archivo',
      '/solicitudes/api',
      '/.well-known/assetlinks.json',
      '/viaje/web-push-sw.js',
      '/web-push-sw.js/x',
      '/web-push-sw.jsx',
      '/web-push-sw-js',
    ]) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of [
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/favicon.ico',
      '/web-push-sw.js',
      '/logistica.webmanifest',
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});
