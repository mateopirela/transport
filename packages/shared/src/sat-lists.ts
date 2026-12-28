// The public lists of the SAT (D58): what the admin's detail of a company
// shows from admin_company_sat_listings. import-sat-lists loads them once a
// day. They block nothing: the admin decides.
import { satListsCopy } from './copy/identity';

export const SAT_LISTS = ['69b', 'not_located'] as const;
export type SatList = (typeof SAT_LISTS)[number];

/** The situation of a taxpayer on a list (sat_listed_taxpayers.status). */
export const SAT_LISTING_STATUSES = [
  'presumed',
  'definitive',
  'cleared',
  'favorable_ruling',
  'not_located',
  'other',
] as const;
export type SatListingStatus = (typeof SAT_LISTING_STATUSES)[number];

/** A row of admin_company_sat_listings (one per list). */
export interface SatListingRow {
  list: string;
  listed: boolean;
  status: string | null;
  published_on: string | null;
  list_date: string | null;
  imported_at: string | null;
}

export interface SatListingNotice {
  list: SatList;
  /**
   * `alert`: listed, to be checked. `info`: on the 69-B list but cleared.
   * `clear`: not listed. `unknown`: the list was never loaded.
   */
  tone: 'alert' | 'info' | 'clear' | 'unknown';
  title: string;
  /** The situation, when the RFC is listed. */
  detail: string | null;
  /** When the SAT published the taxpayer (YYYY-MM-DD). */
  publishedOn: string | null;
  /** The date of the list (YYYY-MM-DD), or when it was loaded if the SAT gives none. */
  listDate: string | null;
}

const isListingStatus = (value: string | null): value is SatListingStatus =>
  (SAT_LISTING_STATUSES as readonly (string | null)[]).includes(value);

/** One notice per list, in the order of SAT_LISTS; rows of an unknown list are dropped. */
export function satListingNotices(rows: readonly SatListingRow[]): SatListingNotice[] {
  return SAT_LISTS.flatMap((list): SatListingNotice[] => {
    const row = rows.find((candidate) => candidate.list === list);
    if (!row) return [];
    const base = {
      list,
      detail: null,
      publishedOn: null,
      listDate: row.list_date ?? row.imported_at?.slice(0, 10) ?? null,
    };
    if (row.imported_at === null) {
      return [{ ...base, tone: 'unknown', title: satListsCopy.notLoaded[list] }];
    }
    if (!row.listed) return [{ ...base, tone: 'clear', title: satListsCopy.notListed[list] }];
    const status = isListingStatus(row.status) ? row.status : 'other';
    return [
      {
        ...base,
        tone: status === 'cleared' || status === 'favorable_ruling' ? 'info' : 'alert',
        title: satListsCopy.listed[list],
        detail: satListsCopy.status[status],
        publishedOn: row.published_on,
      },
    ];
  });
}
