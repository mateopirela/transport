// The truck assigned to a client's trip (N5): the row of the RPC
// client_assigned_truck as the lines of its card. Pure.
import type { TruckType } from './axle-configurations';
import { assignedTruckCopy as c, assignedTruckTypeLabels } from './copy/assigned-truck';
import { unitTypeLabels } from './copy/catalogs';
import type { UnitType } from './enums';

/** What client_assigned_truck returns; null is what the carrier did not record. */
export interface AssignedTruck {
  truck_type: TruckType | null;
  body_type: UnitType | null;
  body_length_ft: number | null;
  double_trailer: boolean | null;
  plate: string;
  carrier_name: string;
  operator_name: string | null;
  has_camera: boolean | null;
  has_gps: boolean | null;
}

export interface AssignedTruckLine {
  key: 'type' | 'size' | 'plate' | 'carrier' | 'operator' | 'camera' | 'gps';
  label: string;
  /** Null: the carrier did not record it. */
  value: string | null;
}

function typeText({ truck_type, body_type }: AssignedTruck): string | null {
  const parts = [
    truck_type && truck_type !== 'other' ? assignedTruckTypeLabels[truck_type] : null,
    body_type ? unitTypeLabels[body_type] : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function sizeText({ body_length_ft, double_trailer }: AssignedTruck): string | null {
  if (body_length_ft === null) return double_trailer ? c.double : null;
  return double_trailer ? c.doubleFeet(body_length_ft) : c.feet(body_length_ft);
}

const answer = (value: boolean | null) => (value === null ? null : value ? c.yes : c.no);

/** The lines of the card, in the order JP listed them. */
export function assignedTruckLines(truck: AssignedTruck): AssignedTruckLine[] {
  return [
    { key: 'type', label: c.type, value: typeText(truck) },
    { key: 'size', label: c.size, value: sizeText(truck) },
    { key: 'plate', label: c.plate, value: truck.plate },
    { key: 'carrier', label: c.carrier, value: truck.carrier_name },
    { key: 'operator', label: c.operator, value: truck.operator_name },
    { key: 'camera', label: c.camera, value: answer(truck.has_camera) },
    { key: 'gps', label: c.gps, value: answer(truck.has_gps) },
  ];
}
