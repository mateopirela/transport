import type { PipelineRequest } from '@transport/pipeline';
import { formatDate } from '@transport/shared';
import Link from 'next/link';

import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { Empty } from '@/components/ui/empty';
import { pipelineCopy, priorityTone, statusTone } from '@/lib/pipeline/copy';
import { truncate } from '@/lib/pipeline/text';

const c = pipelineCopy.list;

export function RequestList({ rows }: { rows: PipelineRequest[] }) {
  if (rows.length === 0) {
    return <Empty variant="plain" title={c.empty} description={c.emptyHelp} className="py-10" />;
  }

  return (
    <Table
      headers={[c.columns.date, c.columns.description, c.columns.status, c.columns.priority]}
      cards
    >
      {rows.map((r) => (
        <TableRow key={r.id}>
          <TableCell label={c.columns.date}>{formatDate(r.created_at)}</TableCell>
          <TableCell label={c.columns.description} primary>
            <Link
              href={`/solicitudes/${r.id}`}
              className="rounded-sm font-semibold text-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
            >
              {truncate(r.description, 80)}
            </Link>
          </TableCell>
          <TableCell label={c.columns.status}>
            <Pill tone={statusTone(r.status)}>{pipelineCopy.status[r.status]}</Pill>
          </TableCell>
          <TableCell label={c.columns.priority}>
            <Pill tone={priorityTone(r.priority)}>{pipelineCopy.priority[r.priority]}</Pill>
          </TableCell>
        </TableRow>
      ))}
    </Table>
  );
}
