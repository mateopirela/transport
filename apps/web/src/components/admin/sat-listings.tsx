import {
  formatCalendarDate,
  satListsCopy,
  satListingNotices,
  type SatListingNotice,
  type SatListingRow,
} from '@transport/shared';

import { Cell } from '@/components/ui/cell';
import { Group } from '@/components/ui/group';
import { Notice } from '@/components/ui/notice';

const c = satListsCopy;

/** The dates of a notice: when the SAT published the company, and the list's own. */
function dates(notice: SatListingNotice): string {
  return [
    notice.publishedOn && c.publishedOn(formatCalendarDate(notice.publishedOn)),
    notice.listDate && c.listDate(formatCalendarDate(notice.listDate)),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The company on a public list of the SAT (D58), over its documents: the
 * admin reads it before deciding. Nothing shows when it is on none.
 */
export function SatListingAlerts({ rows }: { rows: readonly SatListingRow[] }) {
  return satListingNotices(rows)
    .filter((notice) => notice.tone === 'alert')
    .map((notice) => (
      <Notice key={notice.list} tone="attention">
        <strong className="font-semibold">{notice.title}.</strong> {notice.detail}. {dates(notice)}
      </Notice>
    ));
}

/** Each public list of the SAT with what it says of the company and its date. It blocks nothing. */
export function SatListings({ rows }: { rows: readonly SatListingRow[] }) {
  return (
    <Group label={c.title} footer={c.hint} data-testid="sat-lists">
      {satListingNotices(rows).map((notice) => (
        <Cell key={notice.list} className="block">
          <p className="text-subhead font-medium text-text">{notice.title}</p>
          {notice.detail && <p className="text-footnote text-text">{notice.detail}</p>}
          <p className="text-footnote text-text-dim empty:hidden">{dates(notice)}</p>
        </Cell>
      ))}
    </Group>
  );
}
