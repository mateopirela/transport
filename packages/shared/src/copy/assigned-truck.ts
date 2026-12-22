// Spanish copy of the truck assigned to a client's load (N5, N-D2). Camera and
// GPS are what the carrier declares: nothing here says that anyone checked them.
import type { TruckType } from '../axle-configurations';

/** The type of truck as the client reads it; `other` says nothing by itself. */
export const assignedTruckTypeLabels: Record<Exclude<TruckType, 'other'>, string> = {
  fifth_wheel: 'Quinta rueda',
  torton: 'Tórton',
  rabon: 'Rabón',
  pickup_3_5t: 'Camioneta 3.5 t',
};

export const assignedTruckCopy = {
  title: 'Camión asignado',
  type: 'Tipo',
  size: 'Tamaño',
  plate: 'Placas',
  carrier: 'Empresa transportista',
  operator: 'Operador',
  camera: 'Cámara',
  gps: 'GPS',
  yes: 'Sí',
  no: 'No',
  feet: (feet: number) => `${feet} pies`,
  /** A "full": the length is of each trailer. */
  double: 'Full (dos remolques)',
  doubleFeet: (feet: number) => `Full, dos remolques de ${feet} pies`,
  /** A unit registered before the carrier was asked for the data. */
  missing: 'Sin registrar',
  missingHint: 'El transportista todavía no registra los datos marcados «Sin registrar».',
  declared: 'El transportista declara si el camión tiene cámara y GPS.',
  /** The trip has no truck yet. */
  none: 'Todavía no hay camión asignado',
  noneHint: 'Aquí verás sus datos cuando el transportista elija el camión y el operador.',
  noneCancelled: 'El viaje se canceló sin camión asignado.',
} as const;
