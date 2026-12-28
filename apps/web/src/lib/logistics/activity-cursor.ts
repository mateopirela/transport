import { uuidField } from '@transport/shared';

export const ACTIVITY_PAGE_SIZE = 30;

/** Where the next page starts: the (time, id) of the last row shown. */
export interface ActivityCursor {
  at: string;
  id: string;
}

const CURSOR_SEPARATOR = '|';

export function encodeCursor(cursor: ActivityCursor): string {
  return `${cursor.at}${CURSOR_SEPARATOR}${cursor.id}`;
}

/** A cursor from an untrusted query parameter, or null if it is not one. */
export function parseCursor(value: string | undefined): ActivityCursor | null {
  if (!value) return null;
  const [at, id, ...rest] = value.split(CURSOR_SEPARATOR);
  if (rest.length > 0 || !at || !id) return null;
  if (!uuidField.safeParse(id).success) return null;
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return null;
  return { at, id };
}
