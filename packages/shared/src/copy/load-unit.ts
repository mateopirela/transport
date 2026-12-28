// Spanish copy of the unit a client asks for and the handling times of a load
// (N2): the options of the form, and the lines every screen of a load shows.
import { axleConfiguration } from '../axle-configurations';
import { formatDuration } from '../formatters';
import type { LoadTruck, LoadUnitRow } from '../load-unit';
import { axleConfigurationLabel, truckChoiceLabels, unitTypeLabels } from './catalogs';
import { loadsCopy } from './loads';

export const loadTruckLabels: Record<LoadTruck, string> = {
  fifth_wheel: 'Quinta rueda con un remolque',
  full: 'Full (quinta rueda con dos remolques)',
  torton: truckChoiceLabels.torton,
  rabon: truckChoiceLabels.rabon,
  pickup_3_5t: truckChoiceLabels.pickup_3_5t,
};

const c = loadsCopy.detail;

export interface LoadUnitAndTimesRow extends LoadUnitRow {
  loading_minutes: number | null;
  unloading_minutes: number | null;
}

/** "40 pies", or "2 de 40 pies" for a full. */
const lengthText = (feet: number, double: boolean) => `${double ? '2 de ' : ''}${feet} pies`;

/**
 * Label and value of each thing the client asked of the unit, and how long
 * loading and unloading take. A load from before N2 has only its type of unit.
 */
export function loadUnitFacts(load: LoadUnitAndTimesRow): [string, string][] {
  const facts: [string, string][] = [];
  if (load.truck_type === null) {
    facts.push([c.unitType, unitTypeLabels[load.unit_type]]);
  } else {
    const double = load.double_trailer === true;
    const truck =
      load.truck_type === 'fifth_wheel'
        ? loadTruckLabels[double ? 'full' : 'fifth_wheel']
        : truckChoiceLabels[load.truck_type];
    facts.push([c.truck, truck]);
    if (load.body_type) facts.push([c.unitType, unitTypeLabels[load.body_type]]);
    if (load.body_length_ft !== null) {
      facts.push([c.length, lengthText(load.body_length_ft, double)]);
    }
    const configuration = axleConfiguration(load.axle_configuration);
    facts.push([c.axles, configuration ? axleConfigurationLabel(configuration) : c.axlesAny]);
  }
  if (load.loading_minutes !== null) {
    facts.push([c.loadingMinutes, formatDuration(load.loading_minutes)]);
  }
  if (load.unloading_minutes !== null) {
    facts.push([c.unloadingMinutes, formatDuration(load.unloading_minutes)]);
  }
  return facts;
}
