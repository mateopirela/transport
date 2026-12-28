// The business units the signed-in carrier staff operates (D19) and the
// filter of Flota (T2, D19-E2). Pure. There is no picker in the top bar any
// more: every screen lists everything the viewer operates (the Gerente the
// whole company, a Coordinador their units, as auth_business_unit_ids says)
// and only Flota narrows it, with a parameter of its own URL. Postgres
// enforces the same scope through RLS; this only shapes what Flota lists.
import { uuidField } from '@transport/shared';

/** Query parameter of Flota's filter: a business unit id. Absent = all. */
export const FLEET_UNIT_PARAM = 'unidad';

/** A business unit a form offers. */
export interface BusinessUnitOption {
  id: string;
  name: string;
}

/** A business unit the viewer operates. */
export interface OperableUnit extends BusinessUnitOption {
  /**
   * The company's INTERNAL unit (D19-E1): it holds the fleet of a company
   * that registered no business unit, and no screen shows it by name.
   */
  isDefault: boolean;
}

export interface OperableBusinessUnits {
  /** Every unit the viewer operates, the internal one included, by name. */
  operable: OperableUnit[];
  /** The ones a screen may name: every one but the internal unit. */
  visible: OperableUnit[];
  /** Ids the screens read by: every operable unit. */
  ids: string[];
}

/** The units the viewer operates, sorted, with the ones Flota and Mi Empresa may name. */
export function operableBusinessUnits(operable: readonly OperableUnit[]): OperableBusinessUnits {
  const units = [...operable].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return {
    operable: units,
    visible: units.filter((unit) => !unit.isDefault),
    ids: units.map((unit) => unit.id),
  };
}

export interface FleetUnitFilter {
  /** The business unit Flota is narrowed to; null when it lists every one. */
  selected: OperableUnit | null;
  /** Ids Flota reads by: the selected unit, or every operable one. */
  ids: string[];
}

type Param = string | string[] | undefined;

/**
 * Flota's filter from its URL (`?unidad=<id>`): a visible unit the viewer
 * operates, or everything they operate when the parameter is missing,
 * malformed, stale or names a unit that is not theirs (never an error and
 * never another unit's rows: the ids always come from `units`).
 */
export function resolveFleetUnitFilter(
  units: OperableBusinessUnits,
  param: Param,
): FleetUnitFilter {
  const raw = Array.isArray(param) ? param[0] : param;
  const parsed = uuidField.safeParse(raw);
  const selected = parsed.success
    ? (units.visible.find((unit) => unit.id === parsed.data) ?? null)
    : null;
  return { selected, ids: selected ? [selected.id] : units.ids };
}

/**
 * The unit a new truck or operator joins when the form has nothing to ask:
 * the company's internal unit, or the only unit the viewer operates. Null
 * when there are several to choose from (the form asks) or none.
 */
export function impliedBusinessUnitId(units: OperableBusinessUnits): string | null {
  const [only, ...rest] = units.operable;
  return only && rest.length === 0 ? only.id : null;
}

/** The name Flota shows for a unit of its rows: nothing for the internal one. */
export function visibleUnitName(
  units: OperableBusinessUnits,
  businessUnitId: string,
): string | null {
  return units.visible.find((unit) => unit.id === businessUnitId)?.name ?? null;
}
