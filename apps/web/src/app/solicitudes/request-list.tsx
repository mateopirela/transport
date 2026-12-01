import type { PipelineRequest } from '@transport/pipeline';
import Link from 'next/link';

import { Pill } from '@/components/ui/pill';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { Empty } from '@/components/ui/empty';
import { pipelineCopy, priorityTone, statusTone } from '@/lib/pipeline/copy';

const c = pipelineCopy.list;

/** Format a date string to a short Spanish locale string. */
function shortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('es-MX', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

/** Truncate text to a given length. */
function truncate(text: string, maxLen = 80): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen).trimEnd() + '…';
}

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
          <TableCell label={c.columns.date}>{shortDate(r.created_at)}</TableCell>
          <TableCell label={c.columns.description} primary>
            <Link
              href={`/solicitudes/${r.id}`}
              className="rounded-sm font-semibold text-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
            >
              {truncate(r.description)}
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
