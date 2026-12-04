import {
  adjustmentsWebCopy,
  businessUnitNames,
  carrierWebCopy,
  managerCompanyCopy,
} from '@transport/shared';
import { UserCog } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { FleetNav } from '@/components/carrier/fleet-nav';
import { textLink } from '@/components/page-section';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { loadCompanyCoordinators } from '@/lib/carrier/company';
import { carrierContext } from '@/lib/carrier/context';
import { paths } from '@/lib/routing';

const c = adjustmentsWebCopy.coordinators;
const f = managerCompanyCopy.fleetSections;

export const metadata: Metadata = { title: c.title };

/** Where "Mi empresa" changes a coordinator's business units or removes them. */
const MANAGE_HREF = `${paths.carrierCompany}#coordinadores`;

/**
 * Flota → Coordinadores (T2, D52): who coordinates each business unit of the
 * company. Only the Gerente: he invites from here (the screen's primary) and
 * changes their business units or removes them in "Mi empresa". A
 * Coordinador gets the notice, and Postgres gives them no one else's
 * assignments either (RLS of business_unit_coordinators). A coordinator
 * needs a business unit to run, so a company that registered none is sent
 * to "Mi empresa" first (D19-E1).
 */
export default async function CarrierCoordinatorsPage() {
  const { supabase, companyId, isManager } = await carrierContext(paths.carrierCoordinators);
  if (!isManager) {
    return (
      <>
        <PageHeader title={carrierWebCopy.fleet.title} description={f.coordinatorsDescription} />
        <div className="mb-6">
          <FleetNav current="units" isManager={false} />
        </div>
        <Notice tone="info">{f.coordinatorsManagerOnly}</Notice>
      </>
    );
  }
  const { units, coordinators } = await loadCompanyCoordinators(supabase, companyId);
  const canInvite = units.length > 0;

  return (
    <>
      <PageHeader
        title={carrierWebCopy.fleet.title}
        description={f.coordinatorsDescription}
        action={
          canInvite && (
            <Link
              href={paths.inviteCarrierCoordinator}
              className={buttonVariants({ variant: 'primary' })}
            >
              {managerCompanyCopy.coordinators.invite}
            </Link>
          )
        }
      />
      <div className="mb-6">
        <FleetNav current="coordinators" isManager />
      </div>
      {!canInvite && (
        <Notice tone="info" className="mb-6">
          {f.coordinatorNeedsBusinessUnit}{' '}
          <Link href={paths.carrierCompany} className={textLink}>
            {f.goToCompany}
          </Link>
        </Notice>
      )}
      {coordinators.length === 0 ? (
        <Empty icon={UserCog} title={managerCompanyCopy.coordinators.empty} />
      ) : (
        <Table
          cards
          headers={[
            c.columns.name,
            c.columns.phone,
            c.columns.units,
            { label: c.manage, srOnly: true },
          ]}
        >
          {coordinators.map((coordinator) => (
            <TableRow key={coordinator.id} data-testid="coordinator-row">
              <TableCell primary>{coordinator.fullName ?? c.noName}</TableCell>
              <TableCell label={c.columns.phone} className="text-meta text-text-dim">
                {coordinator.phone ?? c.noPhone}
              </TableCell>
              <TableCell label={c.columns.units} className="text-text-dim">
                {f.coordinatorUnits(businessUnitNames(coordinator.unitIds, units))}
              </TableCell>
              <TableCell action>
                <Link href={MANAGE_HREF} className={textLink}>
                  {c.manage}
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
    </>
  );
}
