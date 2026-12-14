import { describe, expect, it } from 'vitest';

import { documentSignalsCopy } from './copy/document-authenticity';
import {
  csfSignals,
  curpCheckDigit,
  DOCUMENT_SIGNAL_CODES,
  hasValidCurpCheckDigit,
  ineSignals,
  isClaveElectorShape,
  worstSeverity,
  type DocumentSignal,
} from './document-authenticity';

const NOW = new Date('2026-12-13T18:00:00Z');
const codes = (signals: DocumentSignal[]) => signals.map((s) => s.code);

// Synthetic values: they follow the rules of the documents, they are nobody's.
const CURP = 'GODE561231HDFRRN00';
const CLAVE = 'GMDZEN56123109H400';

describe('CURP', () => {
  it('computes the check digit of RENAPO', () => {
    // The sample CURP of RENAPO's own documentation.
    expect(hasValidCurpCheckDigit('HEGG560427MVZRRL04')).toBe(true);
    expect(curpCheckDigit('GODE561231HNLRRN0')).toBe('4');
    expect(hasValidCurpCheckDigit('MAPA050315MJCRRNA3')).toBe(true);
    expect(hasValidCurpCheckDigit('GODE561231HDFRRN01')).toBe(false);
  });

  it('reads the century from the 17th character', () => {
    // 29-02-1900 never happened; a digit means born before 2000.
    expect(hasValidCurpCheckDigit(`GODE000229HDFRRN0${curpCheckDigit('GODE000229HDFRRN0')}`)).toBe(
      false,
    );
    expect(hasValidCurpCheckDigit(`GODE000229HDFRRNA${curpCheckDigit('GODE000229HDFRRNA')}`)).toBe(
      true,
    );
  });
});

describe('clave de elector', () => {
  it.each([CLAVE, 'GMDZEN00022932M001', 'GMDZEN56123187X400'])('accepts %s', (clave) => {
    expect(isClaveElectorShape(clave)).toBe(true);
  });

  it.each(['GMDZEN56123109H40', 'GMDZEN56133109H400', 'GMDZE156123109H400', 'GMDZEN56123109Z400'])(
    'refuses %s',
    (clave) => {
      expect(isClaveElectorShape(clave)).toBe(false);
    },
  );
});

describe('ineSignals', () => {
  it('says nothing about fields left empty', () => {
    expect(ineSignals({}, NOW)).toEqual([]);
  });

  it('passes a consistent credential', () => {
    const signals = ineSignals(
      {
        claveElector: CLAVE,
        curp: CURP,
        cic: '123456789',
        ocr: '1234567890123',
        validity: '2024-2034',
      },
      NOW,
    );
    expect(codes(signals)).toEqual([
      'ine_clave_ok',
      'ine_curp_ok',
      'ine_cic_ok',
      'ine_ocr_ok',
      'ine_validity_ok',
      'ine_birthdate_match',
      'ine_sex_match',
      'ine_state_match',
    ]);
    expect(worstSeverity(signals)).toBe('ok');
  });

  it('normalizes what the admin types', () => {
    expect(codes(ineSignals({ curp: ' gode 561231-hdfrrn00 ' }, NOW))).toEqual(['ine_curp_ok']);
  });

  it('flags a CURP with a wrong check digit or shape', () => {
    expect(codes(ineSignals({ curp: 'GODE561231HDFRRN01' }, NOW))).toEqual([
      'ine_curp_check_digit',
    ]);
    expect(codes(ineSignals({ curp: 'GODE561231HZZRRN00' }, NOW))).toEqual(['ine_curp_invalid']);
    expect(codes(ineSignals({ curp: 'GODE561331HDFRRN00' }, NOW))).toEqual(['ine_curp_invalid']);
  });

  it('flags a CIC or OCR of the wrong length', () => {
    expect(codes(ineSignals({ cic: '12345678', ocr: '12345' }, NOW))).toEqual([
      'ine_cic_invalid',
      'ine_ocr_invalid',
    ]);
    // The identificador del ciudadano of the newer models has 9 digits.
    expect(codes(ineSignals({ ocr: '123456789' }, NOW))).toEqual(['ine_ocr_ok']);
  });

  it.each([
    ['2026', 'ine_validity_ok'],
    ['2016-2026', 'ine_validity_ok'],
    ['2015-2025', 'ine_validity_expired'],
    ['2025', 'ine_validity_expired'],
    ['2010-2030', 'ine_validity_invalid'],
    ['2030-2024', 'ine_validity_invalid'],
    // A range that has not started yet.
    ['2028-2034', 'ine_validity_invalid'],
    ['2099', 'ine_validity_invalid'],
    ['dic 2030', 'ine_validity_invalid'],
  ])('reads the vigencia %s', (validity, code) => {
    expect(codes(ineSignals({ validity }, NOW))).toEqual([code]);
  });

  it('expires on December 31 in Mexico City, not in UTC', () => {
    // 01:00 UTC on January 1 is still December 31 in Mexico City.
    expect(codes(ineSignals({ validity: '2026' }, new Date('2027-01-01T01:00:00Z')))).toEqual([
      'ine_validity_ok',
    ]);
    expect(codes(ineSignals({ validity: '2026' }, new Date('2027-01-01T07:00:00Z')))).toEqual([
      'ine_validity_expired',
    ]);
  });

  it('compares the CURP with the clave de elector', () => {
    // Another birth date, female and born in Nuevo León (19).
    const other = 'GMDZEN56010119M400';
    expect(codes(ineSignals({ claveElector: other, curp: CURP }, NOW))).toEqual([
      'ine_clave_ok',
      'ine_curp_ok',
      'ine_birthdate_mismatch',
      'ine_sex_mismatch',
      'ine_state_mismatch',
    ]);
    expect(worstSeverity(ineSignals({ claveElector: other, curp: CURP }, NOW))).toBe('alert');
  });

  it('skips what the documents cannot compare', () => {
    // Non-binary (X) and born abroad (NE) have no counterpart to check.
    const curp = `GODE561231XNERRN0${curpCheckDigit('GODE561231XNERRN0')}`;
    expect(codes(ineSignals({ claveElector: CLAVE, curp }, NOW))).toEqual([
      'ine_clave_ok',
      'ine_curp_ok',
      'ine_birthdate_match',
    ]);
  });
});

describe('csfSignals', () => {
  const QR =
    'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_SAT970701NN3';

  it('passes a consistent constancia', () => {
    const signals = csfSignals(
      { rfc: 'SAT970701NN3', idCif: '12345678901', issuedOn: '2026-12-01', qrUrl: QR },
      NOW,
    );
    expect(codes(signals)).toEqual([
      'csf_rfc_ok',
      'csf_idcif_ok',
      'csf_issued_ok',
      'csf_qr_rfc_match',
      'csf_qr_idcif_match',
    ]);
    expect(worstSeverity(signals)).toBe('ok');
  });

  it('asks for the QR when nobody scanned it', () => {
    expect(codes(csfSignals({}, NOW))).toEqual(['csf_qr_missing']);
    // A stored address is checked again: a look-alike counts as no QR.
    expect(codes(csfSignals({ qrUrl: 'https://sat.gob.mx.evil.com/x?D3=1' }, NOW))).toEqual([
      'csf_qr_missing',
    ]);
  });

  it('flags a QR whose data differ from the constancia', () => {
    const signals = csfSignals({ rfc: 'WMT970714R10', idCif: '10987654321', qrUrl: QR }, NOW);
    expect(codes(signals)).toEqual([
      'csf_rfc_ok',
      'csf_idcif_ok',
      'csf_qr_rfc_mismatch',
      'csf_qr_idcif_mismatch',
    ]);
    expect(worstSeverity(signals)).toBe('alert');
  });

  it('warns about a SAT page without the usual data', () => {
    expect(codes(csfSignals({ qrUrl: 'https://www.sat.gob.mx/' }, NOW))).toEqual([
      'csf_qr_unexpected',
    ]);
  });

  it('checks the RFC with rfc.ts', () => {
    expect(codes(csfSignals({ rfc: 'SAT970701NN4', qrUrl: QR }, NOW))[0]).toBe(
      'csf_rfc_check_digit',
    );
    expect(codes(csfSignals({ rfc: 'SAT971301NN3', qrUrl: QR }, NOW))[0]).toBe('csf_rfc_invalid');
    expect(codes(csfSignals({ idCif: '1234', qrUrl: QR }, NOW))[0]).toBe('csf_idcif_invalid');
  });

  it.each([
    ['2026-12-13', 'csf_issued_ok'],
    ['2026-12-14', 'csf_issued_ok'],
    ['2026-12-16', 'csf_issued_future'],
    ['2026-09-01', 'csf_issued_old'],
    ['2026-02-30', 'csf_issued_invalid'],
    ['13/12/2026', 'csf_issued_invalid'],
  ])('reads the date of issue %s', (issuedOn, code) => {
    expect(codes(csfSignals({ issuedOn, qrUrl: QR }, NOW))[0]).toBe(code);
  });
});

describe('copy', () => {
  it('has a Spanish reason for every signal', () => {
    for (const code of DOCUMENT_SIGNAL_CODES) {
      expect(documentSignalsCopy.reasons[code].trim()).not.toBe('');
    }
  });
});
