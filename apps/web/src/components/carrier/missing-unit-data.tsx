import { loadMatchingCopy } from '@transport/shared';
import Link from 'next/link';

import { textLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import type { MissingLoadData } from '@/lib/carrier/loads';
import { carrierUnitPath, paths } from '@/lib/routing';

const c = loadMatchingCopy.carrier;

/**
 * N3: the carrier sees the load although its unit lacks data the load asks
 * for. Says what is missing and links to the unit that needs it, or to a new
 * one when what is missing is the trailer.
 */
export function MissingUnitDataNotice({ data }: { data: MissingLoadData }) {
  const trailer = data.missing.includes('trailer');
  const href = trailer
    ? paths.newCarrierUnit
    : data.vehicleId
      ? carrierUnitPath(data.vehicleId)
      : null;
  return (
    <div data-testid="missing-unit-data">
      <Notice tone="attention">
        <strong className="block font-semibold">{c.title}</strong>
        <span className="block">{c.body(data.missing)}</span>
        {href ? (
          <Link href={href} className={textLink}>
            {trailer ? c.addTrailer : c.complete}
          </Link>
        ) : (
          <span className="block">{c.otherUnit}</span>
        )}
      </Notice>
    </div>
  );
}
