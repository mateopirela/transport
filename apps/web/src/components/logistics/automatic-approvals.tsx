import {
  csfCheckCopy,
  formatDateTime,
  logisticsVerificationCopy,
  type AutomaticApproval,
} from '@transport/shared';
import Link from 'next/link';

import { buttonVariants } from '@/components/ui/button';
import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { logisticsVerificationDocumentPath } from '@/lib/routing';

const a = csfCheckCopy.approvals;
const col = logisticsVerificationCopy.queue.columns;

function Status({ item }: { item: AutomaticApproval }) {
  if (item.inForce) return <Pill tone="done">{a.inForce}</Pill>;
  if (item.revertedAt) return <Pill tone="attention">{a.reverted}</Pill>;
  return <Pill tone="inactive">{a.replaced}</Pill>;
}

/** The constancias approved on their own, newest first; the document has the button to revert it (M3). */
export function AutomaticApprovalsTable({ items }: { items: readonly AutomaticApproval[] }) {
  return (
    <Table
      cards
      headers={[
        col.company,
        col.document,
        a.columns.approved,
        a.columns.status,
        { label: col.review, srOnly: true },
      ]}
    >
      {items.map((item) => (
        <TableRow key={item.id}>
          <TableCell primary>{item.companyName}</TableCell>
          <TableCell label={col.document}>{item.requirementName}</TableCell>
          <TableCell label={a.columns.approved} className="whitespace-nowrap tabular-nums">
            {formatDateTime(item.approvedAt)}
          </TableCell>
          <TableCell label={a.columns.status}>
            <Status item={item} />
          </TableCell>
          <TableCell action>
            {item.listed ? (
              <Link
                href={logisticsVerificationDocumentPath(item.companyId, item.id)}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
              >
                {a.open}
                <span className="sr-only"> {item.companyName}</span>
              </Link>
            ) : null}
          </TableCell>
        </TableRow>
      ))}
    </Table>
  );
}
