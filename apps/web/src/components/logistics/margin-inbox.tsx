import { formatDateTime, logisticsMarginCopy, marginShortfallCents } from '@transport/shared';
import Link from 'next/link';

import { MarginDecisionForm } from '@/components/logistics/margin-forms';
import { Money } from '@/components/ui/money';
import { Panel, rowLink } from '@/components/ui/panel';
import { Pill } from '@/components/ui/pill';
import type { MarginApproval } from '@/lib/logistics/margin';
import { logisticsLoadPath } from '@/lib/routing';

const c = logisticsMarginCopy.inbox;

/**
 * The requests of approval waiting for the principal (L5), at the top of
 * Cargas: what the employee wanted to accept, the margin it leaves against the
 * minimum, and the answer. Only the principal gets this (the RPC refuses
 * anyone else).
 */
export function MarginInbox({ approvals }: { approvals: readonly MarginApproval[] }) {
  const pending = approvals.filter((a) => a.status === 'pending');
  if (pending.length === 0) return null;
  return (
    <Panel title={c.title} count={<Pill tone="attention">{pending.length}</Pill>} className="mb-6">
      <p className="px-5 pt-3 text-subhead text-text-dim">{c.description}</p>
      <ul className="divide-y divide-separator" data-testid="margin-approvals">
        {pending.map((a) => (
          <li key={a.id} className="space-y-3 px-5 py-4" data-testid={`margin-approval-${a.id}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <Link href={logisticsLoadPath(a.loadId)} className={rowLink}>
                {a.originCity} → {a.destinationCity}
              </Link>
              <span className="text-footnote text-text-dim">
                {c.requestedBy(a.requesterName)} · {formatDateTime(a.createdAt)}
              </span>
            </div>
            <dl className="grid gap-x-6 gap-y-1 text-subhead sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-footnote text-text-dim">{c.columns.carrier}</dt>
                <dd>{a.carrierName}</dd>
              </div>
              <div>
                <dt className="text-footnote text-text-dim">{c.columns.amount}</dt>
                <dd>
                  <Money cents={a.amountCents} />
                </dd>
              </div>
              <div>
                <dt className="text-footnote text-text-dim">{c.columns.margin}</dt>
                <dd>
                  <Money cents={a.marginCents} />{' '}
                  <span className="text-text-dim">
                    ({c.shortfall(marginShortfallCents(a.marginCents, a.minMarginCents))})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-footnote text-text-dim">{c.columns.minimum}</dt>
                <dd>
                  <Money cents={a.minMarginCents} />
                </dd>
              </div>
            </dl>
            <MarginDecisionForm approvalId={a.id} loadId={a.loadId} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
