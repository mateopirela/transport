import {
  formatDateTime,
  formatMoney,
  loadChangeLines,
  loadCorrectionsCopy,
} from '@transport/shared';

import { PageSection } from '@/components/page-section';
import type { LoadCorrection } from '@/lib/brokered/queries';

const c = loadCorrectionsCopy.logistics;

/**
 * What the client changed after sending the load (N10): each correction with
 * its date, who made it, every field from what to what, and what happened to
 * the price and the offers. Nothing for a load never corrected.
 */
export function LoadCorrections({ corrections }: { corrections: readonly LoadCorrection[] }) {
  if (corrections.length === 0) return null;
  return (
    <PageSection title={c.title} description={c.description}>
      <ol className="space-y-3" data-testid="load-corrections">
        {corrections.map((correction) => (
          <li key={correction.id} className="space-y-3 border bg-cell p-5">
            <p className="text-subhead text-text">
              <span className="font-semibold">{correction.changedBy ?? c.someone}</span>{' '}
              <span className="text-text-dim tabular-nums">
                {formatDateTime(correction.changedAt)}
              </span>
            </p>
            <dl className="divide-y divide-separator">
              {loadChangeLines(correction.changes).map((line) => (
                <div key={line.field} className="py-3 first:pt-0 last:pb-0">
                  <dt className="text-label text-text-dim">{line.label}</dt>
                  <dd className="mt-1 grid gap-2 text-subhead text-text sm:grid-cols-2">
                    <span className="wrap-anywhere">
                      <span className="block text-footnote text-text-dim">{c.from}</span>
                      {line.from}
                    </span>
                    <span className="wrap-anywhere">
                      <span className="block text-footnote text-text-dim">{c.to}</span>
                      {line.to}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="text-footnote text-text-dim">
              {correction.priceWithdrawn ? (
                <>
                  {correction.clientPriceCents !== null && (
                    <p>{c.clientPrice(formatMoney(correction.clientPriceCents))}</p>
                  )}
                  {correction.carrierPriceCents !== null && (
                    <p>{c.carrierPrice(formatMoney(correction.carrierPriceCents))}</p>
                  )}
                  {correction.offersClosed > 0 && <p>{c.offersClosed(correction.offersClosed)}</p>}
                </>
              ) : (
                <p>{c.priceKept}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </PageSection>
  );
}
