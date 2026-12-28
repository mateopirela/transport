import {
  adjustmentsWebCopy,
  carrierWebCopy,
  documentsBlockUnit,
  formatDateTime,
  onboardingStepsCopy,
  parseOnboardingStep,
  unitLabel,
  unitTypeLabels,
  vehicleKindLabels,
  vehicleReleaseCopy,
} from '@transport/shared';
import { Truck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { FleetNav } from '@/components/carrier/fleet-nav';
import { FleetUnitFilter } from '@/components/carrier/fleet-unit-filter';
import { ReadinessPill } from '@/components/carrier/readiness-pill';
import { CoordinatorOnboarding, type StatusGroup } from '@/components/onboarding-steps';
import { textLink } from '@/components/page-section';
import { buttonVariants } from '@/components/ui/button';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { FLEET_UNIT_PARAM, resolveFleetUnitFilter } from '@/lib/carrier/business-units';
import { carrierContext } from '@/lib/carrier/context';
import { listCarrierOperators, listCarrierVehicles, loadFleetContext } from '@/lib/carrier/fleet';
import { ownerProgress } from '@/lib/carrier/fleet-summary';
import { parseFleetFlash } from '@/lib/carrier/fleet-forms';
import { carrierOperatorPath, carrierUnitPath, paths } from '@/lib/routing';

const c = carrierWebCopy.fleet;
const t = adjustmentsWebCopy.fleet;

export const metadata: Metadata = { title: c.units.title };

/**
 * The units the viewer operates with their readiness, what their documents
 * block (R4) and availability (G10b; B18 on the app), as a table. Flota's own
 * filter (`?unidad=`) narrows it to one business unit (T2, D19-E2); the
 * business unit column appears only when the company registered some
 * (D19-E1). Adding one is the Gerente's primary.
 */
export default async function CarrierUnitsPage({
  searchParams,
}: PageProps<'/transportista/flota/unidades'>) {
  const { supabase, companyId, isManager, units } = await carrierContext(paths.carrierUnits);
  const params = await searchParams;
  const flash = parseFleetFlash(params.aviso);
  const filter = resolveFleetUnitFilter(units, params[FLEET_UNIT_PARAM]);
  const named = units.visible.length > 0;
  // R3 (D43): a Coordinador who just joined lands here, on their step 4
  // (`?paso=4`); step 5 (`?paso=5`) is the state of their team's documents.
  const onboarding = isManager ? null : parseOnboardingStep(params.paso, 'coordinator');
  const context = await loadFleetContext(supabase, companyId);
  const vehicles = await listCarrierVehicles(supabase, context, filter.ids);
  const onboardingGroups: StatusGroup[] = [];
  if (onboarding === 'verification') {
    const s = onboardingStepsCopy.coordinator;
    for (const vehicle of vehicles) {
      onboardingGroups.push({
        key: vehicle.id,
        title: s.unit(`${unitLabel(vehicle)} · ${vehicle.plate}`),
        step: 'profile',
        progress: ownerProgress(context, { type: 'vehicle', id: vehicle.id }),
        href: carrierUnitPath(vehicle.id),
      });
    }
    for (const operator of await listCarrierOperators(supabase, context, units.ids)) {
      onboardingGroups.push({
        key: operator.id,
        title: s.operator(operator.full_name),
        step: 'profile',
        progress: ownerProgress(context, { type: 'operator', id: operator.id }),
        href: carrierOperatorPath(operator.id),
      });
    }
  }
  const add = isManager && (
    <Link href={paths.newCarrierUnit} className={buttonVariants({ variant: 'primary' })}>
      {c.units.add}
    </Link>
  );

  return (
    <>
      <PageHeader title={c.title} description={c.units.description} action={add} />
      {onboarding && (
        <CoordinatorOnboarding
          base={paths.carrierUnits}
          step={onboarding}
          operatorsHref={paths.carrierOperators}
          groups={onboardingGroups}
        />
      )}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <FleetNav current="units" isManager={isManager} unitId={filter.selected?.id} />
        <FleetUnitFilter
          action={paths.carrierUnits}
          units={units.visible}
          selectedId={filter.selected?.id ?? null}
        />
      </div>
      {!isManager && <p className="mb-6 text-footnote text-text-dim">{c.managerOnly}</p>}
      {flash === 'baja' && (
        <Notice tone="success" className="mb-6">
          {c.units.archived}
        </Notice>
      )}
      {units.operable.length === 0 ? (
        <Notice tone="info">{t.nothingAssigned}</Notice>
      ) : vehicles.length === 0 ? (
        <Empty icon={Truck} title={filter.selected ? t.unitsEmptyFiltered : t.unitsEmpty} />
      ) : (
        <Table
          cards
          headers={[
            c.units.columns.unit,
            c.units.columns.kind,
            ...(named ? [c.units.columns.businessUnit] : []),
            c.units.columns.readiness,
            c.units.columns.availability,
            { label: c.units.open, srOnly: true },
          ]}
        >
          {vehicles.map((vehicle) => (
            <TableRow key={vehicle.id}>
              <TableCell primary>
                <span className="block">
                  <span className="block">{unitLabel(vehicle)}</span>
                  <span className="block text-meta font-normal text-text-dim">{vehicle.plate}</span>
                </span>
              </TableCell>
              <TableCell label={c.units.columns.kind}>
                {vehicleKindLabels[vehicle.kind]}
                {vehicle.unit_type && (
                  <span className="block text-footnote text-text-dim">
                    {unitTypeLabels[vehicle.unit_type]}
                  </span>
                )}
              </TableCell>
              {named && (
                <TableCell label={c.units.columns.businessUnit} className="text-text-dim">
                  {vehicle.businessUnitName ?? ''}
                </TableCell>
              )}
              <TableCell label={c.units.columns.readiness}>
                <ReadinessPill readiness={vehicle.readiness} />
                {/* R4 (D45): what keeps it from travelling, by name. */}
                {vehicle.documentIssue && (
                  <span className="mt-1 block text-footnote text-text-dim">
                    {vehicle.documentIssue}
                  </span>
                )}
              </TableCell>
              <TableCell label={c.units.columns.availability} className="text-text-dim">
                {vehicle.availability && !documentsBlockUnit(vehicle.readiness)
                  ? c.units.availableAt(
                      vehicle.availability.city,
                      formatDateTime(vehicle.availability.available_from),
                    )
                  : c.units.noAvailability}
              </TableCell>
              <TableCell action>
                <Link href={carrierUnitPath(vehicle.id)} className={textLink}>
                  {vehicle.readiness === 'pending_release'
                    ? vehicleReleaseCopy.home.open
                    : c.units.open}
                </Link>
              </TableCell>
            </TableRow>
          ))}
        </Table>
      )}
    </>
  );
}
