// A streaming CSV reader (RFC 4180: quotes, doubled quotes, line breaks inside
// quotes) for the lists of the SAT, which weigh several MB: the file is never
// held whole, only the record in progress.

/** A record longer than this is not a row of the lists: a quote that never closes. */
export const MAX_RECORD_CHARS = 65_536;

export class CsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvFormatError';
  }
}

/** The records of a CSV, from its text in chunks of any size. Blank lines are skipped. */
export async function* csvRecords(chunks: AsyncIterable<string>): AsyncGenerator<string[]> {
  let record: string[] = [];
  let field = '';
  let size = 0;
  let quoted = false;
  // A quote inside a quoted field: the end of the field, or the first half of
  // a doubled one. The next character says which, maybe in the next chunk.
  let quoteSeen = false;

  const endRecord = (): string[] | null => {
    record.push(field);
    const done = record;
    record = [];
    field = '';
    size = 0;
    return done.length === 1 && done[0]?.trim() === '' ? null : done;
  };

  for await (const chunk of chunks) {
    for (const char of chunk) {
      size += 1;
      if (size > MAX_RECORD_CHARS) throw new CsvFormatError('record too long');
      if (quoted) {
        if (quoteSeen) {
          quoteSeen = false;
          if (char === '"') {
            field += '"';
            continue;
          }
          quoted = false;
        } else {
          if (char === '"') quoteSeen = true;
          else field += char;
          continue;
        }
      }
      if (char === '"' && field === '') {
        quoted = true;
      } else if (char === ',') {
        record.push(field);
        field = '';
      } else if (char === '\n') {
        const done = endRecord();
        if (done) yield done;
      } else if (char !== '\r') {
        field += char;
      }
    }
  }
  if (quoted && !quoteSeen) throw new CsvFormatError('unclosed quote');
  if (field !== '' || record.length > 0) {
    const done = endRecord();
    if (done) yield done;
  }
}
