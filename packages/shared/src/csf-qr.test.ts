import { describe, expect, it } from 'vitest';

import {
  acceptsCsfQr,
  CSF_QR_URL_MAX,
  csfQrPayload,
  csfQrState,
  normalizeCsfQrUrl,
} from './csf-qr';
import { documentQrKind, normalizeDocumentQrUrl } from './document-qr';

const VALIDATOR = 'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf';

describe('normalizeCsfQrUrl', () => {
  // The same addresses as in supabase/tests/database/86_csf_qr.test.sql.
  it.each([
    `${VALIDATOR}?D1=10&D2=1&D3=12345678901_SAT970701NN3`,
    'https://sat.gob.mx/',
    'https://www.sat.gob.mx/aplicacion/x#y',
    'https://sat.gob.mx/@evil.com',
  ])('accepts %s as it is', (url) => {
    expect(normalizeCsfQrUrl(url)).toBe(url);
  });

  it.each([
    ['  https://siat.sat.gob.mx/x\n', 'https://siat.sat.gob.mx/x'],
    ['HTTPS://SIAT.SAT.GOB.MX/App', 'https://siat.sat.gob.mx/App'],
    ['https://sat.gob.mx:443/x', 'https://sat.gob.mx/x'],
    ['https://sat.gob.mx', 'https://sat.gob.mx/'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizeCsfQrUrl(input)).toBe(expected);
  });

  it.each([
    'http://siat.sat.gob.mx/',
    'https://sat.gob.mx.evil.com/',
    'https://siat.sat.gob.mx.evil.com/app',
    'https://evil.com/?sat.gob.mx',
    'https://sat.gob.mx@evil.com/',
    'https://user@siat.sat.gob.mx/',
    'https://siat.sat.gob.mx:8443/',
    'https://notsat.gob.mx/',
    'https://gob.mx/',
    'https://sat.gob.mx./',
    'https://evil.com\\@sat.gob.mx/',
    'https://ѕat.gob.mx/', // Cyrillic ѕ
    'javascript:alert(1)//sat.gob.mx/',
    'https://ine.mx/',
    '',
  ])('refuses %j', (url) => {
    expect(normalizeCsfQrUrl(url)).toBeNull();
  });

  it('refuses nothing and an endless address', () => {
    expect(normalizeCsfQrUrl(null)).toBeNull();
    expect(normalizeCsfQrUrl(`https://sat.gob.mx/${'a'.repeat(CSF_QR_URL_MAX)}`)).toBeNull();
  });
});

describe('csfQrPayload', () => {
  it('reads the idCIF and the RFC', () => {
    expect(csfQrPayload(`${VALIDATOR}?D1=10&D2=1&D3=12345678901_GODE561231GR8`)).toEqual({
      idCif: '12345678901',
      rfc: 'GODE561231GR8',
    });
  });

  it('is null without them or outside the SAT', () => {
    expect(csfQrPayload(`${VALIDATOR}?D1=10&D2=1`)).toBeNull();
    expect(csfQrPayload(`${VALIDATOR}?D3=123_SAT970701NN3`)).toBeNull();
    expect(csfQrPayload('https://evil.com/?D3=12345678901_SAT970701NN3')).toBeNull();
  });
});

describe('csfQrState and documentQrKind', () => {
  it('only the constancia carries it', () => {
    expect(acceptsCsfQr('tax_status_certificate')).toBe(true);
    expect(acceptsCsfQr('legal_representative_id')).toBe(false);
    expect(csfQrState('operator_official_id', 'https://sat.gob.mx/')).toEqual({
      state: 'not_applicable',
    });
    expect(csfQrState('tax_status_certificate', null)).toEqual({ state: 'missing' });
    expect(csfQrState('tax_status_certificate', 'https://sat.gob.mx.evil.com/')).toEqual({
      state: 'missing',
    });
    expect(csfQrState('tax_status_certificate', 'https://siat.sat.gob.mx/a')).toEqual({
      state: 'scanned',
      url: 'https://siat.sat.gob.mx/a',
    });
  });

  it('tells which QR a requirement carries', () => {
    expect(documentQrKind('tax_status_certificate')).toBe('csf');
    expect(documentQrKind('operator_official_id')).toBe('ine');
    expect(documentQrKind('federal_driver_license')).toBeNull();
    expect(normalizeDocumentQrUrl('csf', 'https://ine.mx/')).toBeNull();
    expect(normalizeDocumentQrUrl('ine', 'https://ine.mx/')).toBe('https://ine.mx/');
  });
});
