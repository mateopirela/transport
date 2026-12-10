import { describe, expect, it } from 'vitest';

import {
  checkCsfAuthenticity,
  checkIneAuthenticity,
  type CsfAuthenticityInput,
  type IneAuthenticityInput,
} from './document-authenticity';

// ---------------------------------------------------------------------------
// Synthetic fixtures (no real data). Shapes are modeled on the official INE
// credential sample and the SAT Constancia de Situación Fiscal sample.
// ---------------------------------------------------------------------------

const NOW = new Date('2025-06-15T12:00:00Z');

const CURP_DICTIONARY = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

/** Appends the official CURP check digit to the first 17 characters. */
function buildCurp(first17: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    sum += CURP_DICTIONARY.indexOf(first17[i] as string) * (18 - i);
  }
  const digit = (10 - (sum % 10)) % 10;
  return `${first17}${digit}`;
}

const RFC_DICTIONARY = '0123456789ABCDEFGHIJKLMN&OPQRSTUVWXYZ Ñ';

/** Appends the SAT check digit to the first 12 characters of a persona física RFC. */
function buildRfc(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += RFC_DICTIONARY.indexOf(first12[i] as string) * (13 - i);
  }
  const remainder = sum % 11;
  const raw = 11 - remainder;
  const digit = raw === 11 ? '0' : raw === 10 ? 'A' : String(raw);
  return `${first12}${digit}`;
}

const VALID_CURP = buildCurp('GOMC800101HNLRRS0');
const VALID_RFC = buildRfc('GOMC800101AB');
const VALID_ID_CIF = '20010012345';

// Born 1980-01-01, male, Nuevo León (state code 19).
const VALID_CLAVE_ELECTOR = 'GMRSLN80010119H100';

function validIne(overrides: Partial<IneAuthenticityInput> = {}): IneAuthenticityInput {
  return {
    claveElector: VALID_CLAVE_ELECTOR,
    curp: VALID_CURP,
    cic: '123456789',
    ocr: '0123456789012',
    vigenciaYear: 2030,
    ...overrides,
  };
}

function qrUrl(idCif: string, rfc: string, host = 'siat.sat.gob.mx'): string {
  return `https://${host}/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${idCif}_${rfc}`;
}

function validCsf(overrides: Partial<CsfAuthenticityInput> = {}): CsfAuthenticityInput {
  return {
    rfc: VALID_RFC,
    idCif: VALID_ID_CIF,
    emissionDate: '2025-06-01',
    qrUrl: qrUrl(VALID_ID_CIF, VALID_RFC),
    ...overrides,
  };
}

type Result = ReturnType<typeof checkIneAuthenticity>;

function severityOf(result: Result, code: string) {
  return result.signals.find((signal) => signal.code === code)?.severity;
}

// ---------------------------------------------------------------------------
// Fixture sanity
// ---------------------------------------------------------------------------

describe('fixtures', () => {
  it('builds an 18-character CURP and a 13-character RFC', () => {
    expect(VALID_CURP).toHaveLength(18);
    expect(VALID_RFC).toHaveLength(13);
  });
});

// ---------------------------------------------------------------------------
// INE
// ---------------------------------------------------------------------------

describe('checkIneAuthenticity', () => {
  it('accepts a consistent, current INE (happy path)', () => {
    const result = checkIneAuthenticity(validIne(), { now: NOW });

    expect(result.verdict).toBe('ok');
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.signals.every((signal) => signal.severity === 'ok')).toBe(true);
  });

  it('is case and whitespace tolerant for identifiers', () => {
    const result = checkIneAuthenticity(
      validIne({
        claveElector: ` ${VALID_CLAVE_ELECTOR.toLowerCase()} `,
        curp: ` ${VALID_CURP.toLowerCase()} `,
      }),
      { now: NOW },
    );

    expect(result.verdict).toBe('ok');
  });

  it('flags a malformed clave de elector as suspect', () => {
    const result = checkIneAuthenticity(validIne({ claveElector: 'GMRSLN8001011' }), {
      now: NOW,
    });

    expect(severityOf(result, 'clave_elector_format')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('flags a clave de elector with an impossible state code', () => {
    const result = checkIneAuthenticity(validIne({ claveElector: 'GMRSLN80010199H100' }), {
      now: NOW,
    });

    expect(severityOf(result, 'clave_elector_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a CURP with a wrong check digit as suspect', () => {
    const wrongDigit = VALID_CURP.endsWith('0')
      ? `${VALID_CURP.slice(0, 17)}1`
      : `${VALID_CURP.slice(0, 17)}0`;

    const result = checkIneAuthenticity(validIne({ curp: wrongDigit }), { now: NOW });

    expect(severityOf(result, 'curp_check_digit')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('flags a CURP with the wrong length', () => {
    const result = checkIneAuthenticity(validIne({ curp: VALID_CURP.slice(0, 15) }), {
      now: NOW,
    });

    expect(severityOf(result, 'curp_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags an expired vigencia as suspect', () => {
    const result = checkIneAuthenticity(validIne({ vigenciaYear: 2023 }), { now: NOW });

    expect(severityOf(result, 'vigencia')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('treats a vigencia ending in the current year as still valid', () => {
    const result = checkIneAuthenticity(validIne({ vigenciaYear: 2025 }), { now: NOW });

    expect(severityOf(result, 'vigencia')).toBe('ok');
  });

  it('flags a CIC of the wrong length', () => {
    const result = checkIneAuthenticity(validIne({ cic: '12345678' }), { now: NOW });

    expect(severityOf(result, 'cic_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags an OCR of the wrong length', () => {
    const result = checkIneAuthenticity(validIne({ ocr: '012345678901' }), { now: NOW });

    expect(severityOf(result, 'ocr_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a CIC or OCR containing non-digits', () => {
    const result = checkIneAuthenticity(validIne({ cic: '12345678A', ocr: '01234567890AB' }), {
      now: NOW,
    });

    expect(severityOf(result, 'cic_format')).not.toBe('ok');
    expect(severityOf(result, 'ocr_format')).not.toBe('ok');
  });

  it('flags a CURP that disagrees with the clave de elector (birth date)', () => {
    const otherCurp = buildCurp('GOMC900505HNLRRS0');

    const result = checkIneAuthenticity(validIne({ curp: otherCurp }), { now: NOW });

    expect(severityOf(result, 'curp_clave_consistency')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a CURP that disagrees with the clave de elector (sex)', () => {
    const femaleCurp = buildCurp('GOMC800101MNLRRS0');

    const result = checkIneAuthenticity(validIne({ curp: femaleCurp }), { now: NOW });

    expect(severityOf(result, 'curp_clave_consistency')).not.toBe('ok');
  });

  it('flags a CURP that disagrees with the clave de elector (state)', () => {
    const jaliscoCurp = buildCurp('GOMC800101HJCRRS0');

    const result = checkIneAuthenticity(validIne({ curp: jaliscoCurp }), { now: NOW });

    expect(severityOf(result, 'curp_clave_consistency')).not.toBe('ok');
  });

  it('never throws on empty input and does not approve it', () => {
    const result = checkIneAuthenticity(
      { claveElector: '', curp: '', cic: '', ocr: '', vigenciaYear: Number.NaN },
      { now: NOW },
    );

    expect(result.verdict).not.toBe('ok');
  });
});

// ---------------------------------------------------------------------------
// CSF
// ---------------------------------------------------------------------------

describe('checkCsfAuthenticity', () => {
  it('accepts a consistent, recent constancia (happy path)', () => {
    const result = checkCsfAuthenticity(validCsf(), { now: NOW });

    expect(result.verdict).toBe('ok');
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.signals.every((signal) => signal.severity === 'ok')).toBe(true);
  });

  it('flags a malformed RFC', () => {
    const result = checkCsfAuthenticity(validCsf({ rfc: 'GOMC8001' }), { now: NOW });

    expect(severityOf(result, 'rfc_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags an idCIF that is not 11 digits', () => {
    const result = checkCsfAuthenticity(validCsf({ idCif: '2001001234' }), { now: NOW });

    expect(severityOf(result, 'id_cif_format')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a QR pointing to a non-SAT host as suspect (phishing-style)', () => {
    const result = checkCsfAuthenticity(
      validCsf({ qrUrl: qrUrl(VALID_ID_CIF, VALID_RFC, 'siat.sat.gob.mx.evil.example') }),
      { now: NOW },
    );

    expect(severityOf(result, 'qr_host')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('flags a look-alike host that merely contains the SAT domain', () => {
    const result = checkCsfAuthenticity(
      validCsf({ qrUrl: qrUrl(VALID_ID_CIF, VALID_RFC, 'sat.gob.mx-verifica.com') }),
      { now: NOW },
    );

    expect(severityOf(result, 'qr_host')).toBe('suspect');
  });

  it('flags a QR that is not a valid URL', () => {
    const result = checkCsfAuthenticity(validCsf({ qrUrl: 'not a url' }), { now: NOW });

    expect(severityOf(result, 'qr_host')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags an RFC in the QR that differs from the declared one as suspect', () => {
    const otherRfc = buildRfc('PEPJ750315XY');

    const result = checkCsfAuthenticity(
      validCsf({ qrUrl: qrUrl(VALID_ID_CIF, otherRfc) }),
      { now: NOW },
    );

    expect(severityOf(result, 'qr_rfc_match')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('flags an idCIF in the QR that differs from the declared one', () => {
    const result = checkCsfAuthenticity(
      validCsf({ qrUrl: qrUrl('99999999999', VALID_RFC) }),
      { now: NOW },
    );

    expect(severityOf(result, 'qr_id_cif_match')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a future emission date as suspect', () => {
    const result = checkCsfAuthenticity(validCsf({ emissionDate: '2025-07-20' }), {
      now: NOW,
    });

    expect(severityOf(result, 'emission_date')).toBe('suspect');
    expect(result.verdict).toBe('suspect');
  });

  it('flags an unparseable emission date', () => {
    const result = checkCsfAuthenticity(validCsf({ emissionDate: '31/31/2025' }), {
      now: NOW,
    });

    expect(severityOf(result, 'emission_date')).not.toBe('ok');
    expect(result.verdict).not.toBe('ok');
  });

  it('flags a very old emission date without marking it suspect', () => {
    const result = checkCsfAuthenticity(validCsf({ emissionDate: '2020-01-10' }), {
      now: NOW,
    });

    expect(severityOf(result, 'emission_date')).toBe('warning');
    expect(result.verdict).not.toBe('ok');
  });
});