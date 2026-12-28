import {
  businessUnitNames,
  companyAddressCopy,
  formatDateTime,
  fleetCopy,
  groupByBusinessUnit,
  internalBusinessUnitId,
  managerCompanyCopy,
  visibleBusinessUnits,
} from '@transport/shared';
import type { Metadata } from 'next';
import Link from 'next/link';

import {
  ArchiveBusinessUnitForm,
  ArchiveFleetRowForm,
  CoordinatorUnitsForm,
  CreateBusinessUnitForm,
  MoveForm,
  RemoveCoordinatorForm,
  RenameBusinessUnitForm,
  RevokeInvitationForm,
} from '@/components/carrier/company-forms';
import { InvitationLinkForm } from '@/components/carrier/invitation-link-form';
import { OperatorTruckForm } from '@/components/carrier/operator-truck-form';
import { CompanyAddressForm } from '@/components/company-address-form';
import { SectionAnchors } from '@/components/carrier/section-anchors';
import { PageSection } from '@/components/page-section';
import { Empty } from '@/components/ui/empty';
import { Notice } from '@/components/ui/notice';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { groupRow } from '@/components/ui/variants';
import { companyFlashMessage, loadCompanyAddress, loadManagerCompany } from '@/lib/carrier/company';
import { carrierContext } from '@/lib/carrier/context';
import { FLEET_FLASH_PARAM, trucksByOperator } from '@/lib/carrier/fleet-forms';
import { carrierOperatorPath, carrierUnitPath, paths } from '@/lib/routing';
import { fiscalPartsOf } from '@/lib/verification/fiscal';

const c = managerCompanyCopy;

/** The anchors of the page's sections (docs/plan-fulmis.md §1.5). */
const SECTION = {
  address: 'direccion',
  businessUnits: 'unidades-de-negocio',
  coordinators: 'coordinadores',
  units: 'camiones',
  operators: 'operadores',
  invitations: 'invitaciones',
} as const;

export const metadata: Metadata = { title: c.title };

/** A cell around an invitation form: its title and line, then the form. */
function InviteCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="max-w-xl space-y-4 border bg-cell p-5">
      <div className="space-y-0.5">
        <h3 className="text-headline text-text">{title}</h3>
        {description && <p className="text-subhead text-text-dim">{description}</p>}
      </div>
      {children}
    </div>
  );
}

/** The label over each business unit's list of units or operators. */
function UnitLabel({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 text-subhead font-semibold text-text">{children}</h3>;
}

/**
 * "Mi empresa" (G4, D19): the Gerente organizes the company. Business units
 * (create, rename, archive), coordinators (invite by link, their business
 * units, remove), units and operators by business unit (move, archive) and
 * the pending invitation links (revoke). Every change is an RPC that checks
 * the Gerente again; a Coordinador only gets the notice. A page of many
 * small actions: all of them secondary, none primary. The company's internal
 * unit (D19-E1) is never named: a company that registered no business unit
 * sees an empty list and its fleet without a label.
 */
export default async function CarrierCompanyPage({
  searchParams,
}: PageProps<'/transportista/empresa'>) {
  const { supabase, viewer, companyId, isManager } = await carrierContext(paths.carrierCompany);
  const flash = companyFlashMessage((await searchParams)[FLEET_FLASH_PARAM]);
  if (!isManager) {
    return (
      <>
        <PageHeader title={c.title} />
        <Notice tone="info">{c.managerOnly}</Notice>
      </>
    );
  }
  const [company, address] = await Promise.all([
    loadManagerCompany(supabase, companyId),
    loadCompanyAddress(supabase, companyId),
  ]);
  const companyName = viewer.company?.legalName ?? '';
  // D19-E1: only the units the company registered are named or offered.
  const units = visibleBusinessUnits(company.units);
  const internalUnitId = internalBusinessUnitId(company.units);
  const vehicleGroups = groupByBusinessUnit(units, company.vehicles, (v) => v.business_unit_id);
  const operatorGroups = groupByBusinessUnit(units, company.operators, (o) => o.business_unit_id);
  // Q2: who drives each truck, and the ones each operator may be given.
  const trucks = trucksByOperator(
    company.vehicles,
    new Map(company.operators.map((o) => [o.id, o.full_name])),
  );
  const count = (unitId: string) =>
    c.businessUnits.counts(
      company.vehicles.filter((v) => v.business_unit_id === unitId).length,
      company.operators.filter((o) => o.business_unit_id === unitId).length,
      company.coordinators.filter((p) => p.unitIds.includes(unitId)).length,
    );

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      {flash && (
        <Notice tone="success" className="mb-8">
          {flash}
        </Notice>
      )}
      <SectionAnchors
        label={c.title}
        items={[
          { id: SECTION.address, label: companyAddressCopy.label },
          { id: SECTION.businessUnits, label: c.sections.businessUnits },
          { id: SECTION.coordinators, label: c.sections.coordinators },
          { id: SECTION.units, label: c.sections.units },
          { id: SECTION.operators, label: c.sections.operators },
          { id: SECTION.invitations, label: c.sections.invitations },
        ]}
      />
      <div className="mt-8 space-y-14">
        {/* D57: where the company operates; an approved one changes it too. */}
        <PageSection id={SECTION.address} title={companyAddressCopy.label}>
          <CompanyAddressForm address={address.address} fiscal={fiscalPartsOf(address)} />
        </PageSection>

        <PageSection
          id={SECTION.businessUnits}
          title={c.sections.businessUnits}
          description={c.businessUnits.description}
        >
          {units.length === 0 ? (
            <Empty title={c.fleetSections.noBusinessUnits} />
          ) : (
            <Table cards headers={[c.columns.name, c.columns.content, c.columns.actions]}>
              {units.map((unit) => (
                <TableRow key={unit.id} data-testid="business-unit-row">
                  <TableCell primary>{unit.name}</TableCell>
                  <TableCell label={c.columns.content} className="text-text-dim">
                    {count(unit.id)}
                  </TableCell>
                  <TableCell action>
                    <span className="inline-flex flex-wrap items-center justify-end gap-2">
                      <RenameBusinessUnitForm unit={unit} />
                      {units.length > 1 && <ArchiveBusinessUnitForm unitId={unit.id} />}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          )}
          <div className="pt-2">
            <CreateBusinessUnitForm />
          </div>
        </PageSection>

        <PageSection
          id={SECTION.coordinators}
          title={c.sections.coordinators}
          description={c.coordinators.description}
        >
          {company.coordinators.length === 0 ? (
            <Empty title={c.coordinators.empty} />
          ) : (
            <Table cards headers={[c.columns.name, c.columns.units, c.columns.actions]}>
              {company.coordinators.map((coordinator) => {
                const names = businessUnitNames(coordinator.unitIds, units);
                return (
                  <TableRow key={coordinator.id}>
                    <TableCell primary>
                      <span className="block">
                        <span className="block">
                          {coordinator.fullName ?? c.invitations.invitee(null)}
                        </span>
                        {coordinator.phone && (
                          <span className="block text-meta font-normal text-text-dim">
                            {coordinator.phone}
                          </span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell label={c.columns.units} className="text-text-dim">
                      {names.length > 0 ? names.join(' · ') : c.coordinators.noUnits}
                    </TableCell>
                    <TableCell action className="space-y-2 whitespace-normal">
                      <CoordinatorUnitsForm
                        profileId={coordinator.id}
                        units={units}
                        selected={coordinator.unitIds}
                      />
                      <RemoveCoordinatorForm profileId={coordinator.id} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </Table>
          )}
          {units.length === 0 ? (
            <Notice tone="info">{c.fleetSections.coordinatorNeedsBusinessUnit}</Notice>
          ) : (
            <InviteCard title={c.coordinators.invite}>
              <InvitationLinkForm
                kind="coordinator"
                label={c.coordinators.invite}
                units={units}
                withName
                companyName={companyName}
              />
            </InviteCard>
          )}
        </PageSection>

        <PageSection id={SECTION.units} title={c.sections.units}>
          <div className="space-y-6">
            {vehicleGroups.map((group) => (
              <div key={group.unit?.id ?? 'none'}>
                {units.length > 0 && (
                  <UnitLabel>{group.unit?.name ?? c.fleet.noBusinessUnit}</UnitLabel>
                )}
                {group.items.length === 0 ? (
                  <p className="text-subhead text-text-dim">{c.fleet.unitsEmpty}</p>
                ) : (
                  <ul className="overflow-hidden border bg-cell">
                    {group.items.map((vehicle) => (
                      <li
                        key={vehicle.id}
                        className={`${groupRow} flex flex-wrap items-start justify-between gap-3 px-4 py-3`}
                      >
                        <Link
                          href={carrierUnitPath(vehicle.id)}
                          className="py-1.5 text-body font-semibold text-text tabular-nums hover:underline"
                        >
                          {vehicle.fleet_number
                            ? `${vehicle.plate} · ${vehicle.fleet_number}`
                            : vehicle.plate}
                        </Link>
                        <div className="space-y-1">
                          <MoveForm
                            kind="vehicle"
                            id={vehicle.id}
                            currentUnitId={vehicle.business_unit_id}
                            units={units}
                          />
                          <ArchiveFleetRowForm kind="vehicle" id={vehicle.id} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </PageSection>

        <PageSection id={SECTION.operators} title={c.sections.operators}>
          <InviteCard title={c.operators.inviteTitle} description={c.operators.inviteDescription}>
            <InvitationLinkForm
              kind="operator"
              label={c.operators.invite}
              units={units}
              impliedUnitId={units.length === 0 ? internalUnitId : null}
              withName
              companyName={companyName}
            />
          </InviteCard>
          <div className="space-y-6 pt-3">
            {operatorGroups.map((group) => (
              <div key={group.unit?.id ?? 'none'}>
                {units.length > 0 && (
                  <UnitLabel>{group.unit?.name ?? c.fleet.noBusinessUnit}</UnitLabel>
                )}
                {group.items.length === 0 ? (
                  <p className="text-subhead text-text-dim">{c.fleet.operatorsEmpty}</p>
                ) : (
                  <ul className="overflow-hidden border bg-cell">
                    {group.items.map((operator) => (
                      <li
                        key={operator.id}
                        className={`${groupRow} flex flex-wrap items-start justify-between gap-3 px-4 py-3`}
                      >
                        <div className="py-1">
                          <Link
                            href={carrierOperatorPath(operator.id)}
                            className="text-body font-semibold text-text hover:underline"
                          >
                            {operator.full_name}
                          </Link>
                          <p className="text-footnote text-text-dim">
                            {[
                              operator.phone ?? operator.email,
                              operator.profile_id
                                ? fleetCopy.operators.linked
                                : fleetCopy.operators.notInvited,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          <p className="text-footnote text-text-dim">
                            {fleetCopy.operators.truck.current(
                              (trucks.ofOperator.get(operator.id) ?? []).map((t) => t.name),
                            )}
                          </p>
                        </div>
                        <div className="space-y-1">
                          <OperatorTruckForm
                            operator={{ id: operator.id, name: operator.full_name }}
                            trucks={trucks.ofOperator.get(operator.id) ?? []}
                            options={trucks.ofBusinessUnit.get(operator.business_unit_id) ?? []}
                          />
                          <MoveForm
                            kind="operator"
                            id={operator.id}
                            currentUnitId={operator.business_unit_id}
                            units={units}
                          />
                          <ArchiveFleetRowForm kind="operator" id={operator.id} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </PageSection>

        <PageSection
          id={SECTION.invitations}
          title={c.sections.invitations}
          description={c.invitations.description}
        >
          {company.invitations.length === 0 ? (
            <Empty title={c.invitations.empty} />
          ) : (
            <Table
              cards
              headers={[
                c.columns.kind,
                c.columns.invitee,
                c.columns.units,
                c.columns.expires,
                c.columns.actions,
              ]}
            >
              {company.invitations.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell label={c.columns.kind}>
                    {c.invitations.kind[invitation.kind]}
                  </TableCell>
                  <TableCell primary>{c.invitations.invitee(invitation.invitee_name)}</TableCell>
                  <TableCell label={c.columns.units} className="text-text-dim">
                    {businessUnitNames(invitation.business_unit_ids, units).join(' · ')}
                  </TableCell>
                  <TableCell label={c.columns.expires} className="text-meta text-text-dim">
                    {c.invitationLink.validUntil(formatDateTime(invitation.expires_at))}
                  </TableCell>
                  <TableCell action>
                    <RevokeInvitationForm invitationId={invitation.id} />
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          )}
        </PageSection>
      </div>
    </>
  );
}
