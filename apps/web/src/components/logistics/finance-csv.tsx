import { logisticsFinanceCopy } from '@transport/shared';

import { Disclosure } from '@/components/ui/disclosure';
import { rowLink } from '@/components/ui/panel';
import { FINANCE_CSV_TABLES, financeFileHref } from '@/lib/logistics/finance-url';

const c = logisticsFinanceCopy.export.csv;

/**
 * The tables of the Excel, one CSV each, for Google Sheets (Y1). Folded: the
 * Excel stays the download of the screen. The links carry its same filters.
 */
export function FinanceCsvFiles({ filters }: { filters: URLSearchParams }) {
  return (
    <Disclosure summary={c.title} look="cell" className="mb-6">
      <p className="text-subhead text-text-dim">{c.help}</p>
      <ul className="divide-y divide-separator">
        {FINANCE_CSV_TABLES.map((table) => (
          <li key={table} className="py-2">
            <a
              href={financeFileHref(filters, table)}
              download
              className={`${rowLink} inline-flex min-h-11 items-center text-subhead sm:min-h-0`}
              aria-describedby={`finance-csv-${table}`}
            >
              {c.files[table].label}
            </a>
            <p id={`finance-csv-${table}`} className="text-footnote text-text-dim">
              {c.files[table].help}
            </p>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
