import {
  activityLoadId,
  describeActivity,
  formatDateTime,
  LOGISTICS_ACTIVITY_CATEGORIES,
  logisticsOwnerCopy,
  shortRef,
  type LogisticsActivityCategory,
  type LogisticsActivityEntry,
} from '@transport/shared';
import Link from 'next/link';

import { BackLink, textLink } from '@/components/page-section';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Pill } from '@/components/ui/pill';
import { Segmented } from '@/components/ui/segmented';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import type { EmployeeActivity } from '@/lib/logistics/activity';
import { encodeCursor } from '@/lib/logistics/activity-cursor';
import { withParams } from '@/lib/pagination';
import { logisticsEmployeeActivityPath, logisticsLoadPath, paths } from '@/lib/routing';

const c = logisticsOwnerCopy.activity;

/** Which record an entry is about: a link to its load, or a short reference. */
function RecordRef({ entry }: { entry: LogisticsActivityEntry }) {
  const loadId = activityLoadId(entry);
  if (loadId) {
    return (
      <Link href={logisticsLoadPath(loadId)} className={textLink}>
        {c.loadRef(shortRef(loadId) ?? '')}
      </Link>
    );
  }
  const ref = shortRef(entry.record_id);
  return ref ? <span className="text-text-dim">{c.recordRef(ref)}</span> : null;
}

/**
 * The history of an employee: the kind filter as links (no script), the
 * table of what they did and a link to the older ones. Read-only.
 */
export function ActivityList({
  employeeId,
  category,
  result,
}: {
  employeeId: string;
  category: LogisticsActivityCategory | null;
  result: EmployeeActivity;
}) {
  const base = logisticsEmployeeActivityPath(employeeId);
  if (result.kind !== 'ok') {
    return (
      <>
        <BackLink href={paths.logistics}>{c.back}</BackLink>
        <Notice tone="error">{c.errors.generic}</Notice>
      </>
    );
  }
  const { entries, next, names, name } = result;
  const nameOf = (userId: string) => names.get(userId) ?? null;
  return (
    <>
      <BackLink href={paths.logistics}>{c.back}</BackLink>
      <PageHeader title={c.title(name ?? c.unnamed)} description={c.description} />
      <Segmented
        label={c.filterLabel}
        className="mb-6"
        value={category ?? 'all'}
        items={[
          { value: 'all', label: c.filterAll, href: base },
          ...LOGISTICS_ACTIVITY_CATEGORIES.map((option) => ({
            value: option,
            label: c.categories[option],
            href: withParams(base, {}, { tipo: option }),
          })),
        ]}
      />
      {entries.length === 0 ? (
        <Empty title={category ? c.emptyFiltered : c.empty} />
      ) : (
        <Table cards headers={[c.when, c.what, c.detail]}>
          {entries.map((entry) => {
            const line = describeActivity(entry, nameOf);
            return (
              <TableRow key={entry.id}>
                <TableCell label={c.when} className="whitespace-nowrap tabular-nums">
                  {formatDateTime(entry.occurred_at)}
                </TableCell>
                <TableCell label={c.what} primary>
                  <span className="mr-2">{line.title}</span>
                  <Pill>{c.categories[entry.category]}</Pill>
                </TableCell>
                <TableCell label={c.detail}>
                  {line.details.length > 0 && <span>{line.details.join(' · ')} </span>}
                  <RecordRef entry={entry} />
                </TableCell>
              </TableRow>
            );
          })}
        </Table>
      )}
      {next && (
        <div className="mt-4">
          <Link
            href={withParams(base, {}, { tipo: category ?? undefined, antes: encodeCursor(next) })}
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            {c.older}
          </Link>
        </div>
      )}
    </>
  );
}
