import { describe, expect, it } from 'vitest';

import { acceptsIneQr, INE_QR_URL_MAX, ineQrState, normalizeIneQrUrl } from './ine-qr';

describe('normalizeIneQrUrl', () => {
  // The same addresses as in supabase/tests/database/82_identity_base.test.sql.
  it.each([
    'https://ine.mx/',
    'https://ine.mx/credencial?id=1#x',
    'https://qr.ine.mx/abc/123',
    'https://a.b-c.ine.mx/x',
    'https://ine.mx/@evil.com',
    'https://ine.mx//evil.com',
    'https://listanominal.ine.mx/scpln/?q=%C3%B1&r=[1]',
  ])('accepts %s as it is', (url) => {
    expect(normalizeIneQrUrl(url)).toBe(url);
  });

  it.each([
    ['  https://qr.ine.mx/abc\n', 'https://qr.ine.mx/abc'],
    ['https://ine.mx', 'https://ine.mx/'],
    ['HTTPS://QR.INE.MX/Abc', 'https://qr.ine.mx/Abc'],
    ['https://ine.mx:443/x', 'https://ine.mx/x'],
    ['https://ine.mx/a|b "c"', 'https://ine.mx/a%7Cb%20%22c%22'],
    ['https://ine.mx/?q=ñ|1', 'https://ine.mx/?q=%C3%B1%7C1'],
    ['https://ine.mx/a/../b', 'https://ine.mx/b'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizeIneQrUrl(input)).toBe(expected);
  });

  it.each([
    'http://ine.mx/',
    'https://ine.mx.evil.com/',
    'https://evil.com/?ine.mx',
    'https://evil.com/ine.mx/',
    'https://evil.com#.ine.mx/',
    'https://ine.mx@evil.com/',
    'https://user:pass@ine.mx/',
    'https://ine.mx:8443/',
    'https://notine.mx/',
    'https://ine.mx.',
    'https://ine.mx./',
    'https://evil.com\\@ine.mx/',
    'https://evil.com/\\.ine.mx/',
    'https://-a.ine.mx/',
    'https://.ine.mx/',
    'javascript:alert(1)//ine.mx/',
    'data:text/html,ine.mx/',
    'https://evil.com/\nhttps://ine.mx/',
    'https://іne.mx/', // Cyrillic і
    '//ine.mx/',
    'ine.mx',
    'WIFI:T:WPA;S:red;P:clave;;',
    '',
  ])('refuses %j', (url) => {
    expect(normalizeIneQrUrl(url)).toBeNull();
  });

  it('refuses nothing and an endless address', () => {
    expect(normalizeIneQrUrl(null)).toBeNull();
    expect(normalizeIneQrUrl(undefined)).toBeNull();
    expect(normalizeIneQrUrl(`https://ine.mx/${'a'.repeat(INE_QR_URL_MAX)}`)).toBeNull();
  });
});

describe('ineQrState', () => {
  it('only official ids carry it', () => {
    expect(acceptsIneQr('legal_representative_id')).toBe(true);
    expect(acceptsIneQr('operator_official_id')).toBe(true);
    expect(acceptsIneQr('federal_driver_license')).toBe(false);
    expect(acceptsIneQr(null)).toBe(false);
    expect(ineQrState('tax_certificate', 'https://ine.mx/')).toEqual({ state: 'not_applicable' });
  });

  it('is a link only when it goes to the INE', () => {
    expect(ineQrState('operator_official_id', 'https://qr.ine.mx/a')).toEqual({
      state: 'scanned',
      url: 'https://qr.ine.mx/a',
    });
    expect(ineQrState('operator_official_id', null)).toEqual({ state: 'missing' });
    expect(ineQrState('operator_official_id', 'https://evil.com/')).toEqual({ state: 'missing' });
  });
});
