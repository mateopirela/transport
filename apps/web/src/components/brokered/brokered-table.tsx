import {
  adminPanelCopy,
  brokeredAdminStage,
  brokeredCopy,
  formatDate,
  isUrgentQuotePending,
  logisticsLoadsCopy,
  uiCopy,
} from '@transport/shared';
import Link from 'next/link';

import { BrokeredStagePill } from '@/components/brokered/brokered-stage-pill';
import { buttonVariants } from '@/components/ui/button';
import { Money } from '@/components/ui/money';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import type { AdminBrokeredLoad } from '@/lib/brokered/queries';

const c = brokeredCopy.admin;
const l = adminPanelCopy.lists;

function Price({ cents }: { cents: number | null }) {
  return cents === null ? (
    <span className="text-text-dim">{l.noPrice}</span>
  ) : (
    <Money cents={cents} />
  );
}

/**
 * The loads the clients sent to the platform (I6, D39), for the admin and for
 * Logística (W2): the requests to quote come first, and of them the urgent
 * ones (Q5), with their mark. `hrefFor` opens the screen of one; without it
 * the rows have no action.
 */
export function BrokeredTable({
  rows,
  hrefFor,
  responsibles,
}: {
  rows: readonly (AdminBrokeredLoad & { responsible_id?: string | null })[];
  hrefFor?: (loadId: string) => string;
  /** Cargas (L4) shows who is in charge: the names by person id. */
  responsibles?: ReadonlyMap<string, string>;
}) {
  return (
    <Table
      cards
      headers={[
        adminPanelCopy.brokered.route,
        c.shipper,
        c.pickup,
        { label: adminPanelCopy.brokered.clientPrice, align: 'right' },
        { label: adminPanelCopy.brokered.carrierPrice, align: 'right' },
        adminPanelCopy.brokered.stage,
        ...(responsibles ? [logisticsLoadsCopy.columns.responsible] : []),
        ...(hrefFor ? [{ label: uiCopy.actions, srOnly: true }] : []),
      ]}
    >
      {rows.map((row) => (
        <TableRow key={row.load_id}>
          <TableCell primary>{`${row.origin_city} → ${row.destination_city}`}</TableCell>
          <TableCell label={c.shipper}>{row.shipper_name}</TableCell>
          <TableCell label={c.pickup} className="whitespace-nowrap tabular-nums">
            {formatDate(row.pickup_window_start)}
          </TableCell>
          <TableCell label={adminPanelCopy.brokered.clientPrice} numeric>
            <Price cents={row.client_price_cents} />
          </TableCell>
          <TableCell label={adminPanelCopy.brokered.carrierPrice} numeric>
            <Price cents={row.carrier_price_cents} />
          </TableCell>
          <TableCell label={adminPanelCopy.brokered.stage}>
            <span className="flex flex-wrap items-center gap-2">
              {isUrgentQuotePending(row.quote_status, row.load_status, row.urgent_requested_at) && (
                // On one line, so the column makes room for it.
                <Tag tone="problem" className="whitespace-nowrap">
                  {c.urgentQuote}
                </Tag>
              )}
              <BrokeredStagePill stage={brokeredAdminStage(row.quote_status, row.load_status)} />
              {row.quote_status === 'rejected' && row.load_status === 'draft' && (
                <Tag tone="attention">{c.rejectedQuote}</Tag>
              )}
              {row.pending_offers > 0 && (
                <Tag tone="attention">{c.pendingOffers(row.pending_offers)}</Tag>
              )}
            </span>
          </TableCell>
          {responsibles && (
            <TableCell label={logisticsLoadsCopy.columns.responsible}>
              {(row.responsible_id && responsibles.get(row.responsible_id)) || (
                <span className="text-text-dim">{logisticsLoadsCopy.noResponsible}</span>
              )}
            </TableCell>
          )}
          {hrefFor && (
            <TableCell action>
              <Link
                href={hrefFor(row.load_id)}
                className={buttonVariants({ variant: 'secondary', size: 'sm' })}
              >
                {adminPanelCopy.brokered.open}
              </Link>
            </TableCell>
          )}
        </TableRow>
      ))}
    </Table>
  );
}
