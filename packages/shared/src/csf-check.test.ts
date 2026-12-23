import { describe, expect, it } from 'vitest';

import { csfCheckCopy } from './copy/csf-check';
import {
  compareCsf,
  CSF_CHECK_MODES,
  csfCheckMode,
  csfValidatorQuery,
  isTaxpayerName,
  parseAutomaticApprovals,
  parseCsfCheck,
  parseSatValidator,
  readPrintedCsf,
  type PrintedCsf,
  type SatValidatorAnswer,
  type TaxpayerName,
} from './csf-check';

// Every RFC, idCIF and name here is invented.
const RFC = 'FIN010101AB7';
const ID_CIF = '10000000001';
const VALIDATOR = 'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf';
const URL_OK = `${VALIDATOR}?D1=10&D2=1&D3=${ID_CIF}_${RFC}`;

describe('csfCheckMode', () => {
  it('is off for anything it does not know', () => {
    expect(CSF_CHECK_MODES.map(csfCheckMode)).toEqual(['off', 'check', 'approve']);
    expect([true, null, undefined, 'on', { mode: 'approve' }].map(csfCheckMode)).toEqual(
      Array(5).fill('off'),
    );
  });
});

describe('csfValidatorQuery', () => {
  it('builds the address from its three values', () => {
    expect(csfValidatorQuery(URL_OK)).toEqual({ url: URL_OK, idCif: ID_CIF, rfc: RFC });
    expect(csfValidatorQuery(`${URL_OK}&next=http://10.0.0.1#x`)?.url).toBe(URL_OK);
  });

  it('encodes the & and the Ñ of an RFC, as the SQL of finish_csf_check_service expects', () => {
    const query = csfValidatorQuery(`${VALIDATOR}?D1=10&D2=1&D3=${ID_CIF}_%C3%91%26A010101AB1`);
    expect(query?.rfc).toBe('Ñ&A010101AB1');
    expect(query?.url).toBe(`${VALIDATOR}?D1=10&D2=1&D3=${ID_CIF}_%C3%91%26A010101AB1`);
  });

  it.each([
    null,
    '',
    'hola',
    `http://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    `https://siat.sat.gob.mx.evil.test/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    `https://siat.sat.gob.mx@evil.test/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    `https://siat.sat.gob.mx:8443/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    `https://otra.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    `https://siat.sat.gob.mx/otra?D1=10&D2=1&D3=${ID_CIF}_${RFC}`,
    // The validator also serves other documents.
    `${VALIDATOR}?D1=26&D2=1&D3=${ID_CIF}_${RFC}`,
    `${VALIDATOR}?D1=10&D2=1`,
  ])('refuses %j', (text) => {
    expect(csfValidatorQuery(text)).toBeNull();
  });
});

describe('isTaxpayerName', () => {
  const moral: TaxpayerName = {
    kind: 'moral',
    name: 'FLETES INVENTADOS DEL ÑANDÚ',
    regime: 'SOCIEDAD ANONIMA DE CAPITAL VARIABLE',
  };
  it.each([
    'Fletes Inventados del Ñandú, S.A. de C.V.',
    'FLETES INVENTADOS DEL ÑANDU SA DE CV',
    'Fletes Inventados del Ñandú S. A. de C. V.',
    'Fletes Inventados del Ñandú Sociedad Anónima de Capital Variable',
    'Fletes  Inventados del Ñandú',
  ])('takes %j', (name) => {
    expect(isTaxpayerName(name, moral)).toBe(true);
  });
  it.each([
    'Fletes Inventados del Ñandú S. de R.L. de C.V.',
    'Fletes Inventados del Nandu SA de CV',
    'Fletes Inventados SA de CV',
    'Fletes Inventados del Ñandú 2 SA de CV',
    'SA de CV',
    '',
    // Cyrillic letters, and one that is not seen: a person reads another name.
    'ЖЖ Fletes Inventados del Ñandú SA de CV',
    'Fletes Inventados del Ñandú\u200b SA de CV',
  ])('refuses %j', (name) => {
    expect(isTaxpayerName(name, moral)).toBe(false);
  });

  const fisica: TaxpayerName = {
    kind: 'fisica',
    given: 'MARÍA INVENTADA',
    paternal: 'PRUEBA',
    maternal: 'EJEMPLO',
  };
  it('takes a person in either order and nobody else', () => {
    expect(isTaxpayerName('María Inventada Prueba Ejemplo', fisica)).toBe(true);
    expect(isTaxpayerName('PRUEBA EJEMPLO MARIA INVENTADA', fisica)).toBe(true);
    expect(isTaxpayerName('María Prueba Ejemplo', fisica)).toBe(false);
    expect(isTaxpayerName('', { kind: 'fisica', given: '', paternal: '', maternal: '' })).toBe(
      false,
    );
  });
});

const row = (label: string, value: string) =>
  `<tr><td role="gridcell"><span style="font-weight: bold;">${label}</span></td><td role="gridcell">${value}</td></tr>`;
const page = (rows: string) =>
  `<html><body><li>El RFC: ${RFC}, tiene asociada la siguiente informaci&oacute;n.</li><table>${rows}</table></body></html>`;

describe('parseSatValidator', () => {
  it('reads a company', () => {
    const html = page(
      row('Denominación o Razón Social:', 'FLETES &amp; CARGA INVENTADA') +
        row('Régimen de capital:', 'SA DE CV') +
        row('Situación del contribuyente:', 'ACTIVO'),
    );
    expect(parseSatValidator(html)).toEqual({
      kind: 'found',
      rfc: RFC,
      status: 'ACTIVO',
      name: { kind: 'moral', name: 'FLETES & CARGA INVENTADA', regime: 'SA DE CV' },
    });
  });

  it('reads a person', () => {
    const html = page(
      row('CURP:', 'X') +
        row('Nombre:', 'MARIA') +
        row('Apellido Paterno:', 'PRUEBA') +
        row('Apellido Materno:', '') +
        row('Situación del contribuyente:', 'SUSPENDIDO'),
    );
    expect(parseSatValidator(html)).toEqual({
      kind: 'found',
      rfc: RFC,
      status: 'SUSPENDIDO',
      name: { kind: 'fisica', given: 'MARIA', paternal: 'PRUEBA', maternal: '' },
    });
  });

  it.each([
    'No se encontró información de la cédula de identificación fiscal para los datos proporcionados',
    `Al RFC: ${RFC} no se le ha emitido su C&eacute;dula de identificaci&oacute;n fiscal`,
  ])('knows when there is none: %s', (text) => {
    expect(parseSatValidator(`<span>${text}</span>`)).toEqual({ kind: 'not_found' });
  });

  it.each([
    '',
    '<h1>Servicio no disponible</h1>',
    page(''),
    page(row('Situación del contribuyente:', 'ACTIVO')),
    page(row('Denominación o Razón Social:', 'SIN SITUACION')),
  ])('any other page is unexpected', (html) => {
    expect(parseSatValidator(html)).toEqual({ kind: 'unexpected' });
  });

  it('takes a long hostile page in little time', () => {
    const started = performance.now();
    parseSatValidator('<td '.repeat(100_000) + ' '.repeat(100_000) + '&#x41;'.repeat(10_000));
    readPrintedCsf('RFC : '.repeat(20_000) + ' '.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

const TEXT = `CÉDULA DE IDENTIFICACIÓN FISCAL
${RFC}
idCIF: ${ID_CIF}
CONSTANCIA DE SITUACIÓN FISCAL
Lugar y Fecha de Emisión
MONTERREY , NUEVO LEON A 05 DE ENERO DE 2027
RFC: ${RFC}
Denominación/Razón Social: FLETES INVENTADOS
Régimen Capital: SA DE CV
Nombre Comercial: OTRO NOMBRE
Estatus en el padrón: ACTIVO`;

describe('readPrintedCsf', () => {
  it('reads the text of a constancia', () => {
    expect(readPrintedCsf(TEXT)).toEqual({
      rfcs: [RFC],
      idCifs: [ID_CIF],
      issuedOn: '2027-01-05',
      regime: 'SA DE CV',
      moral: 'FLETES INVENTADOS',
      fisica: null,
    });
  });

  it('has a date of issue only when it is one real date', () => {
    const issued = (text: string) => readPrintedCsf(`${TEXT}\n${text}`)?.issuedOn;
    expect(issued('Fecha inicio de operaciones: 01 DE ENERO DE 2001')).toBe('2027-01-05');
    expect(issued('A 06 DE ENERO DE 2027')).toBeNull();
    expect(readPrintedCsf(TEXT.replace('05 DE ENERO', '30 DE FEBRERO'))?.issuedOn).toBeNull();
    expect(readPrintedCsf(TEXT.replace('05 DE', '45 DE'))?.issuedOn).toBeNull();
    expect(readPrintedCsf(TEXT.replace('Emisión', ''))?.issuedOn).toBeNull();
  });

  it('reads a person, and a text without its spaces', () => {
    const text = `CONSTANCIADESITUACIÓNFISCAL idCIF:${ID_CIF} RFC:PEIN800101ABA CURP:X Nombre(s):MARÍA PrimerApellido:PRUEBA SegundoApellido:EJEMPLO Fechainiciodeoperaciones:01`;
    expect(readPrintedCsf(text)).toEqual({
      rfcs: ['PEIN800101ABA'],
      idCifs: [ID_CIF],
      issuedOn: null,
      regime: null,
      moral: null,
      fisica: { given: 'MARÍA', paternal: 'PRUEBA', maternal: 'EJEMPLO' },
    });
  });

  it('is null for a scan or another document', () => {
    expect(readPrintedCsf('')).toBeNull();
    expect(readPrintedCsf(`RFC: ${RFC} idCIF: ${ID_CIF}`)).toBeNull();
    expect(readPrintedCsf('CONSTANCIA DE SITUACIÓN FISCAL')).toBeNull();
  });
});

describe('compareCsf', () => {
  const company = { rfc: RFC, legalName: 'Fletes Inventados SA de CV' };
  const query = { rfc: RFC, idCif: ID_CIF };
  const sat: Extract<SatValidatorAnswer, { kind: 'found' }> = {
    kind: 'found',
    rfc: RFC,
    status: 'ACTIVO',
    name: { kind: 'moral', name: 'FLETES INVENTADOS', regime: 'SA DE CV' },
  };
  const printed: PrintedCsf = {
    rfcs: [RFC],
    idCifs: [ID_CIF],
    issuedOn: '2027-01-05',
    regime: 'SOCIEDAD ANONIMA DE CAPITAL VARIABLE',
    moral: 'FLETES INVENTADOS',
    fisica: null,
  };
  const base = { company, query, sat, printed, doubtful: false, today: '2027-01-10' };

  it('passes only when the QR, the SAT, the file and the company agree', () => {
    expect(compareCsf(base)).toEqual({ state: 'passed', reasons: [] });
  });

  it.each([
    ['qr_rfc_mismatch', { query: { ...query, rfc: 'OIN020202CD2' } }],
    ['sat_not_found', { sat: { kind: 'not_found' as const } }],
    ['sat_rfc_mismatch', { sat: { ...sat, rfc: 'OIN020202CD2' } }],
    ['sat_name_mismatch', { company: { ...company, legalName: 'Otra SA de CV' } }],
    ['sat_not_active', { sat: { ...sat, status: 'SUSPENDIDO' } }],
    ['sat_not_active', { sat: { ...sat, status: 'NO ACTIVO' } }],
    ['printed_rfc_mismatch', { printed: { ...printed, rfcs: [RFC, 'OIN020202CD2'] } }],
    ['printed_idcif_mismatch', { printed: { ...printed, idCifs: ['10000000002'] } }],
    ['printed_name_mismatch', { printed: { ...printed, moral: 'OTRA' } }],
  ])('%s', (reason, over) => {
    expect(compareCsf({ ...base, ...over })).toEqual({ state: 'mismatch', reasons: [reason] });
  });

  it.each([
    ['printed_doubtful', { doubtful: true }],
    ['regime_unread', { printed: { ...printed, regime: null } }],
    [
      'regime_unread',
      {
        company: { ...company, legalName: 'Fletes Inventados' },
        sat: { ...sat, name: { ...sat.name, regime: null } },
      },
    ],
    ['issue_date_unread', { printed: { ...printed, issuedOn: null } }],
    ['issued_long_ago', { today: '2027-04-06' }],
    ['issued_long_ago', { today: '2027-01-04' }],
  ])('leaves %s to a person', (reason, over) => {
    expect(compareCsf({ ...base, ...over })).toEqual({ state: 'partial', reasons: [reason] });
  });

  it('takes one of exactly three months', () => {
    expect(compareCsf({ ...base, today: '2027-04-05' }).state).toBe('passed');
    const lastOfFebruary = { ...base, printed: { ...printed, issuedOn: '2027-02-28' } };
    expect(compareCsf({ ...lastOfFebruary, today: '2027-05-31' }).state).toBe('passed');
    expect(compareCsf({ ...lastOfFebruary, today: '2027-06-01' }).state).toBe('partial');
  });

  it('refuses another printed regime, or letters that are not Latin', () => {
    for (const over of [{ regime: 'SOCIEDAD CIVIL' }, { moral: 'ЖЖ FLETES INVENTADOS' }]) {
      expect(compareCsf({ ...base, printed: { ...printed, ...over } }).reasons).toEqual([
        'printed_name_mismatch',
      ]);
    }
  });

  it('a file without readable text is only a part, and an unknown page nothing', () => {
    expect(compareCsf({ ...base, printed: null }).state).toBe('partial');
    expect(compareCsf({ ...base, sat: { kind: 'unexpected' } })).toEqual({
      state: 'unreachable',
      reasons: ['sat_unexpected'],
    });
  });
});

describe('what the reviewer reads', () => {
  it('parses a check and drops what it does not know', () => {
    expect(
      parseCsfCheck({
        state: 'mismatch',
        reasons: ['sat_not_active', 'nueva'],
        qr_url: 'https://evil.test/',
        checked_at: '2027-01-12T10:00:00Z',
      }),
    ).toEqual({
      state: 'mismatch',
      reasons: ['sat_not_active'],
      qrUrl: null,
      checkedAt: '2027-01-12T10:00:00Z',
      approvedAt: null,
      revertedAt: null,
    });
    expect(parseCsfCheck(null)).toBeNull();
    expect(parseCsfCheck({ state: 'nuevo' })).toBeNull();
  });

  it('parses the automatic approvals', () => {
    const item = { id: 'a', company_id: 'b', approved_at: 'c', in_force: true };
    expect(
      parseAutomaticApprovals({ mode: 'approve', items: [item, { id: 1 }], total: 3 }),
    ).toEqual({
      mode: 'approve',
      total: 3,
      items: [
        {
          id: 'a',
          companyId: 'b',
          companyName: '—',
          requirementName: '—',
          approvedAt: 'c',
          revertedAt: null,
          inForce: true,
          listed: false,
        },
      ],
    });
    expect(parseAutomaticApprovals({ items: null })).toBeNull();
  });

  it('says that nothing is approved on its own unless it is', () => {
    expect(csfCheckCopy.queue.description('off')).toContain('Nada se aprueba solo');
    expect(csfCheckCopy.queue.description('check')).toContain('Nada se aprueba solo');
    expect(csfCheckCopy.queue.description('approve')).not.toContain('Nada se aprueba solo');
  });
});
