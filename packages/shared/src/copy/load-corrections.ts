// Spanish copy of the corrections of a load (N10): what the client reads when
// it edits a load Logística already has, and the history Logística reads.
import { formatDateTime, formatDuration, formatMoney } from '../formatters';
import { loadChangeValue, type LoadChange, type LoadChangeField } from '../load-corrections';
import { cargoTypeLabels, specialRequirementLabels } from './catalogs';
import { loadUnitFacts, type LoadUnitAndTimesRow } from './load-unit';
import { loadsCopy } from './loads';

const d = loadsCopy.detail;

export const loadCorrectionsCopy = {
  client: {
    title: 'Cambiar la carga',
    description:
      'Logística recibe los cambios. Puedes cambiar la carga mientras no tenga transportista asignado.',
    /** With a price on the table: which changes make it fall. */
    pricedNotice: (price: string) =>
      `Tu precio de ${price} vale para la carga como está. Si cambias la ruta, las fechas, la mercancía, el peso, la unidad, los requisitos o el seguro, Logística la cotiza de nuevo. Las casetas y las notas para el gerente no cambian el precio.`,
    searching:
      'Logística ya busca transportista. Si el cambio necesita otro precio, la carga deja de estar publicada y las ofertas recibidas se cierran.',
    confirmTitle: '¿Pedir un precio nuevo?',
    confirmBody:
      'Con estos cambios, el precio que tienes deja de valer. Logística revisa la carga y te envía otro. Si ya buscaba transportista, la búsqueda se detiene hasta que aceptes el nuevo precio.',
    confirm: 'Guardar y pedir precio',
  },
  logistics: {
    title: 'Cambios del cliente',
    description:
      'Lo que el cliente cambió después de enviar la carga, del más reciente al más antiguo.',
    reopenedTitle: 'El cliente cambió la carga',
    reopenedBody:
      'El precio anterior ya no vale. Revisa los cambios y cotiza la carga de nuevo; el cliente tiene que aceptar el nuevo precio.',
    someone: 'Cuenta eliminada',
    from: 'Antes',
    to: 'Ahora',
    empty: 'Sin dato',
    clientPrice: (price: string) => `Precio al cliente que dejó de valer: ${price}`,
    carrierPrice: (price: string) => `Tarifa que dejó de valer: ${price}`,
    offersClosed: (count: number) =>
      count === 1 ? 'Se cerró 1 oferta pendiente.' : `Se cerraron ${count} ofertas pendientes.`,
    priceKept: 'No cambió el precio.',
  },
} as const;

export const loadChangeFieldLabels: Record<LoadChangeField, string> = {
  origin: 'Origen',
  destination: 'Destino',
  pickup_window: d.pickup,
  delivery_window: d.delivery,
  cargo_type: d.cargoType,
  description: d.cargo,
  weight_kg: d.weight,
  volume_m3: d.volume,
  unit: 'Unidad',
  loading_minutes: d.loadingMinutes,
  unloading_minutes: d.unloadingMinutes,
  special_requirements: d.requirements,
  requirements_text: d.requirementsText,
  declared_value_cents: d.declaredValue,
  insurance_requirements: d.insuranceRequirements,
  manager_notes: d.managerNotes,
  tolls_cents: d.tollsNoPrice,
  target_price_cents: 'Precio objetivo del cliente (sin IVA)',
};

const number = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });

/** The value of a change as a person reads it; "Sin dato" when there is none. */
function valueText(change: LoadChange, side: 'from' | 'to'): string {
  const value = loadChangeValue(change.field, change[side]);
  if (value === null) return loadCorrectionsCopy.logistics.empty;
  switch (value.kind) {
    case 'place': {
      const { address, city, state } = value;
      return address.includes(city) ? address : `${address}, ${city}, ${state}`;
    }
    case 'window':
      return d.window(formatDateTime(value.start), formatDateTime(value.end));
    case 'cargo':
      return cargoTypeLabels[value.cargo];
    case 'weight':
      return d.weightValue(number.format(value.kg));
    case 'volume':
      return d.volumeValue(number.format(value.m3));
    case 'unit': {
      const unit: LoadUnitAndTimesRow = {
        ...value.unit,
        loading_minutes: null,
        unloading_minutes: null,
      };
      return loadUnitFacts(unit)
        .map(([, text]) => text)
        .join(' · ');
    }
    case 'minutes':
      return formatDuration(value.minutes);
    case 'requirements':
      return value.requirements.length === 0
        ? d.noRequirements
        : value.requirements.map((r) => specialRequirementLabels[r]).join(', ');
    case 'money':
      return formatMoney(value.cents);
    case 'text':
      return value.text;
  }
}

export interface LoadChangeLine {
  field: LoadChangeField;
  label: string;
  from: string;
  to: string;
}

/** Each change as "field, before, now". */
export function loadChangeLines(changes: readonly LoadChange[]): LoadChangeLine[] {
  return changes.map((change) => {
    let from = valueText(change, 'from');
    let to = valueText(change, 'to');
    // The same address with its pin moved: the point says what changed.
    if (from === to) {
      const before = loadChangeValue(change.field, change.from);
      const after = loadChangeValue(change.field, change.to);
      if (before?.kind === 'place' && after?.kind === 'place') {
        from = `${from} (${before.lat}, ${before.lng})`;
        to = `${to} (${after.lat}, ${after.lng})`;
      }
    }
    return { field: change.field, label: loadChangeFieldLabels[change.field], from, to };
  });
}
