// The two public lists of the SAT (D58): where each file is, how its columns
// are called and what is kept of a row. Only the RFC, the situation and the
// date: never the name of the taxpayer. A file that does not look like this
// is a change of format, and the list stays as it was.
import type { SatList, SatListingStatus } from '../../../packages/shared/src/sat-lists.ts';

export interface ListedRow {
  rfc: string;
  status: SatListingStatus;
  /** YYYY-MM-DD, or null when the file has none that can be read. */
  publishedOn: string | null;
}

export interface SatListSource {
  /** The official CSV (windows-1252). The SAT serves it over plain http only. */
  url: string;
  /** Environment variable that replaces the address if the SAT moves the file. */
  urlVariable: string;
  /** Reads the rows once the header is known; null if this record is not the header. */
  columns(header: readonly string[]): ((record: readonly string[]) => ListedRow | null) | null;
}

const RFC = /^[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}$/u;

/** Without accents, case or repeated spaces, so a header survives a change of those. */
const plain = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();

/** `31/12/2025` as `2025-12-31`; null when it is not a date. */
export function parseSatDate(value: string | undefined): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value?.trim() ?? '');
  if (!match) return null;
  return isoDate(Number(match[3]), Number(match[2]), Number(match[1]));
}

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 1990) return null;
  return date.toISOString().slice(0, 10);
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** The date of "Información actualizada al 31 de diciembre de 2025; …" (first line of the 69-B file). */
export function listDateOf(text: string): string | null {
  const match = /actualizada al (\d{1,2})o? de ([a-z]+) del? (\d{4})/u.exec(plain(text));
  const month = MONTHS.indexOf(match?.[2] ?? '');
  if (!match || month < 0) return null;
  return isoDate(Number(match[3]), month + 1, Number(match[1]));
}

const rfcOf = (value: string | undefined): string | null => {
  const rfc = (value ?? '').toUpperCase().replace(/[\s-]/gu, '');
  return RFC.test(rfc) ? rfc : null;
};

/** The situations of the 69-B list and the column with the date of each on the SAT's page. */
const SITUATIONS: readonly { match: RegExp; status: SatListingStatus; column: string }[] = [
  { match: /^presunto/u, status: 'presumed', column: 'publicacion pagina sat presuntos' },
  { match: /^definitivo/u, status: 'definitive', column: 'publicacion pagina sat definitivos' },
  { match: /^desvirtuado/u, status: 'cleared', column: 'publicacion pagina sat desvirtuados' },
  {
    match: /^sentencia favorable/u,
    status: 'favorable_ruling',
    column: 'publicacion pagina sat sentencia favorable',
  },
];

export const SAT_LIST_SOURCES: Record<SatList, SatListSource> = {
  '69b': {
    url: 'http://omawww.sat.gob.mx/cifras_sat/Documents/Listado_Completo_69-B.csv',
    urlVariable: 'SAT_69B_CSV_URL',
    columns(header) {
      const names = header.map(plain);
      const rfc = names.indexOf('rfc');
      const situation = names.indexOf('situacion del contribuyente');
      const dates = SITUATIONS.map(({ column }) => names.indexOf(column));
      if (rfc < 0 || situation < 0 || dates.includes(-1)) return null;
      return (record) => {
        const value = rfcOf(record[rfc]);
        if (!value) return null;
        const text = plain(record[situation] ?? '');
        const index = SITUATIONS.findIndex(({ match }) => match.test(text));
        const known = SITUATIONS[index];
        return {
          rfc: value,
          status: known?.status ?? 'other',
          publishedOn: known ? parseSatDate(record[dates[index] ?? -1]) : null,
        };
      };
    },
  },
  not_located: {
    url: 'http://omawww.sat.gob.mx/cifras_sat/Documents/No%20localizados.csv',
    urlVariable: 'SAT_NOT_LOCATED_CSV_URL',
    columns(header) {
      const names = header.map(plain);
      const rfc = names.indexOf('rfc');
      const reason = names.indexOf('supuesto');
      const date = names.indexOf('fecha de primera publicacion');
      if (rfc < 0 || reason < 0 || date < 0) return null;
      return (record) => {
        const value = rfcOf(record[rfc]);
        if (!value) return null;
        return {
          rfc: value,
          status: plain(record[reason] ?? '').startsWith('no localizado') ? 'not_located' : 'other',
          publishedOn: parseSatDate(record[date]),
        };
      };
    },
  },
};
