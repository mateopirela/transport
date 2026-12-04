import { carrierWebCopy, managerCompanyCopy } from '@transport/shared';

import { Segmented } from '@/components/ui/segmented';
import { FLEET_UNIT_PARAM } from '@/lib/carrier/business-units';
import { withParams } from '@/lib/pagination';
import { paths } from '@/lib/routing';

const c = carrierWebCopy.fleet;

export type FleetSection = 'units' | 'operators' | 'coordinators' | 'routes';

/**
 * Sub-navigation of the fleet (G10b; D52): units, operators, the company's
 * coordinators (the Gerente's) and usual routes, as a segmented control. The
 * business unit filter (`unitId`) travels between units and operators, the
 * two lists it narrows.
 */
export function FleetNav({
  current,
  isManager,
  unitId = null,
}: {
  current: FleetSection;
  isManager: boolean;
  /** The business unit Flota is narrowed to, if one. */
  unitId?: string | null;
}) {
  const filtered = (href: string) =>
    withParams(href, {}, { [FLEET_UNIT_PARAM]: unitId ?? undefined });
  const tabs: { value: FleetSection; href: string; label: string }[] = [
    { value: 'units', href: filtered(paths.carrierUnits), label: c.tabs.units },
    { value: 'operators', href: filtered(paths.carrierOperators), label: c.tabs.operators },
    ...(isManager
      ? [
          {
            value: 'coordinators' as const,
            href: paths.carrierCoordinators,
            label: managerCompanyCopy.fleetSections.coordinators,
          },
        ]
      : []),
    { value: 'routes', href: paths.carrierRoutes, label: c.tabs.routes },
  ];
  return <Segmented items={tabs} value={current} label={c.title} />;
}
