// Page math shared by the lists that read one page at a time from an RPC
// (the Directorio's file and the verification queue, M2). Pure: Vitest covers it.

/**
 * The highest page a URL can ask for; anything above is cut to it. High enough
 * that every row is reachable (a million pages of 25 rows), low enough that the
 * offset (at most 100 rows a page) stays far inside the integer the RPCs take.
 */
export const MAX_LIST_PAGE = 1_000_000;

type Param = string | string[] | undefined;

/** 1-based page from an untrusted query parameter: at least 1, at most `max`. */
export function parsePageParam(value: Param, max: number = MAX_LIST_PAGE): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(page) ? Math.min(Math.max(page, 1), max) : 1;
}

/** Rows to skip to reach `page` (1-based) with `pageSize` rows per page. */
export function pageOffset(page: number, pageSize: number): number {
  return (Math.max(Math.trunc(page), 1) - 1) * pageSize;
}

/** 1-based page that starts at `offset` (the offset rounds down to a page start). */
export function pageFromOffset(offset: number, pageSize: number): number {
  return Math.floor(Math.max(offset, 0) / Math.max(pageSize, 1)) + 1;
}

/** How many pages `total` rows take; at least 1, so an empty list still has its first page. */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(Math.ceil(Math.max(total, 0) / pageSize), 1);
}

/** One page of rows as an RPC returns it: the rows and how many there are in all. */
export interface PageOf<T> {
  items: T[];
  total: number;
}
