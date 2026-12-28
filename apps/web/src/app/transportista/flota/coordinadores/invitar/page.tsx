import { adjustmentsWebCopy, managerCompanyCopy } from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import { InvitationLinkForm } from '@/components/carrier/invitation-link-form';
import { BackLink, textLink } from '@/components/page-section';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { carrierContext } from '@/lib/carrier/context';
import { paths } from '@/lib/routing';

const c = adjustmentsWebCopy.coordinators;
const f = managerCompanyCopy.fleetSections;

export const metadata: Metadata = { title: c.inviteTitle };

/**
 * "Invitar coordinador" from Flota (T2, D52): the Gerente issues a link and
 * chooses the business units the coordinator will run. The same form and
 * RPC as "Mi empresa" (create_invitation checks that the caller is the
 * Gerente and that the units are of the company). Without a business unit of
 * its own the company registers one first (D19-E1): the internal unit never
 * takes coordinators.
 */
export default async function InviteCarrierCoordinatorPage() {
  const { viewer, isManager, units } = await carrierContext(paths.inviteCarrierCoordinator);
  return (
    <>
      <BackLink href={paths.carrierCoordinators}>{c.back}</BackLink>
      <PageHeader title={c.inviteTitle} description={c.inviteDescription} />
      {!isManager ? (
        <Notice tone="info">{f.coordinatorsManagerOnly}</Notice>
      ) : units.visible.length === 0 ? (
        <Notice tone="info">
          {f.coordinatorNeedsBusinessUnit}{' '}
          <Link href={paths.carrierCompany} className={textLink}>
            {f.goToCompany}
          </Link>
        </Notice>
      ) : (
        <div className="max-w-xl border bg-cell p-5">
          <InvitationLinkForm
            kind="coordinator"
            label={managerCompanyCopy.coordinators.invite}
            units={units.visible}
            withName
            companyName={viewer.company?.legalName ?? ''}
            primary
          />
        </div>
      )}
    </>
  );
}
