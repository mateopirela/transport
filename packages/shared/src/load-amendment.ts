/**
 * Lógica pura de modificación de carga según el estado de la contratación.
 *
 * Reglas:
 * - Mientras la carga no esté contratada, el cliente edita libremente.
 * - Tras aceptar la cotización, los cambios mayores (peso, origen, destino,
 *   mercancía u horarios) requieren revisión de Logística; los menores se
 *   aplican directo.
 * - Con viaje asignado, los cambios mayores requieren autorización y se avisa
 *   a las partes; los menores se aplican y también se avisa.
 * - En estados cerrados (en tránsito, completada, cancelada) no se edita.
 *
 * No depende de la base de datos: la RPC de la base vuelve a aplicar las
 * mismas reglas. Este módulo sirve para la UI y para pruebas.
 */

export const LOAD_AMENDMENT_STAGES = ['uncontracted', 'contracted', 'assigned', 'locked'] as const;

export type LoadAmendmentStage = (typeof LOAD_AMENDMENT_STAGES)[number];

export const LOAD_AMENDABLE_FIELDS = [
  'origin',
  'destination',
  'cargo_description',
  'cargo_type',
  'weight_kg',
  'volume_m3',
  'pickup_at',
  'delivery_at',
  'equipment_type',
  'special_requirements',
  'notes',
  'contact_name',
  'contact_phone',
] as const;

export type LoadAmendableField = (typeof LOAD_AMENDABLE_FIELDS)[number];

/** Campos que, tras contratar, requieren revisión o autorización. */
export const MAJOR_LOAD_FIELDS: readonly LoadAmendableField[] = [
  'origin',
  'destination',
  'cargo_description',
  'cargo_type',
  'weight_kg',
  'volume_m3',
  'pickup_at',
  'delivery_at',
  'equipment_type',
];

const MAJOR_FIELD_SET: ReadonlySet<LoadAmendableField> = new Set(MAJOR_LOAD_FIELDS);

const DATE_FIELDS: ReadonlySet<LoadAmendableField> = new Set(['pickup_at', 'delivery_at']);

export type LoadFieldValue = string | number | null | undefined;

export type LoadAmendableValues = Partial<Record<LoadAmendableField, LoadFieldValue>>;

export type LoadChangeClassification = 'none' | 'minor' | 'major';

export type LoadAmendmentOutcome =
  | 'no_changes'
  | 'apply'
  | 'request_review'
  | 'request_authorization'
  | 'blocked';

export interface LoadFieldChange {
  field: LoadAmendableField;
  from: LoadFieldValue;
  to: LoadFieldValue;
  major: boolean;
}

export interface LoadAmendmentResult {
  stage: LoadAmendmentStage;
  changes: LoadFieldChange[];
  majorChanges: LoadFieldChange[];
  minorChanges: LoadFieldChange[];
  classification: LoadChangeClassification;
  outcome: LoadAmendmentOutcome;
  /** El cambio no se guarda directo: Logística debe revisarlo. */
  requiresLogisticsReview: boolean;
  /** El cambio exige autorización (viaje asignado). */
  requiresAuthorization: boolean;
  /** Se debe avisar a las partes del viaje. */
  notifyParties: boolean;
  /** El cambio puede guardarse de inmediato. */
  canApplyDirectly: boolean;
}

/**
 * Traduce el estado de la carga a la etapa de modificación. Los estados
 * desconocidos se tratan como bloqueados para no permitir ediciones por error.
 */
export function amendmentStageFromLoadStatus(status: string | null | undefined): LoadAmendmentStage {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'draft':
    case 'pending_quote':
    case 'quote_requested':
    case 'quoting':
    case 'quoted':
    case 'published':
    case 'open':
    case 'offered':
    case 'negotiating':
      return 'uncontracted';
    case 'quote_accepted':
    case 'accepted':
    case 'contracted':
    case 'awaiting_assignment':
      return 'contracted';
    case 'assigned':
    case 'carrier_assigned':
    case 'trip_assigned':
      return 'assigned';
    default:
      return 'locked';
  }
}

function normalizeValue(field: LoadAmendableField, value: LoadFieldValue): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (DATE_FIELDS.has(field)) {
    const time = Date.parse(trimmed);
    if (!Number.isNaN(time)) return time;
  }
  const asNumber = Number(trimmed);
  if (!DATE_FIELDS.has(field) && /^-?\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(asNumber)) {
    return asNumber;
  }
  return trimmed;
}

function valuesEqual(field: LoadAmendableField, a: LoadFieldValue, b: LoadFieldValue): boolean {
  return normalizeValue(field, a) === normalizeValue(field, b);
}

export function isMajorLoadField(field: LoadAmendableField): boolean {
  return MAJOR_FIELD_SET.has(field);
}

/**
 * Calcula el diff entre la carga actual y los valores propuestos. Solo se
 * comparan los campos presentes en `proposed`; un campo ausente no cambia.
 */
export function diffLoad(
  current: LoadAmendableValues,
  proposed: LoadAmendableValues,
): LoadFieldChange[] {
  const changes: LoadFieldChange[] = [];
  for (const field of LOAD_AMENDABLE_FIELDS) {
    if (!(field in proposed) || proposed[field] === undefined) continue;
    const from = current[field] ?? null;
    const to = proposed[field] ?? null;
    if (valuesEqual(field, from, to)) continue;
    changes.push({ field, from, to, major: isMajorLoadField(field) });
  }
  return changes;
}

export function classifyChanges(changes: readonly LoadFieldChange[]): LoadChangeClassification {
  if (changes.length === 0) return 'none';
  return changes.some((change) => change.major) ? 'major' : 'minor';
}

/**
 * Evalúa una modificación propuesta para la etapa indicada y devuelve el diff,
 * la clasificación y lo que debe ocurrir con el cambio.
 */
export function evaluateLoadAmendment(
  stage: LoadAmendmentStage,
  current: LoadAmendableValues,
  proposed: LoadAmendableValues,
): LoadAmendmentResult {
  const changes = diffLoad(current, proposed);
  const majorChanges = changes.filter((change) => change.major);
  const minorChanges = changes.filter((change) => !change.major);
  const classification = classifyChanges(changes);

  const base = {
    stage,
    changes,
    majorChanges,
    minorChanges,
    classification,
  };

  if (classification === 'none') {
    return {
      ...base,
      outcome: 'no_changes',
      requiresLogisticsReview: false,
      requiresAuthorization: false,
      notifyParties: false,
      canApplyDirectly: false,
    };
  }

  if (stage === 'locked') {
    return {
      ...base,
      outcome: 'blocked',
      requiresLogisticsReview: false,
      requiresAuthorization: false,
      notifyParties: false,
      canApplyDirectly: false,
    };
  }

  if (stage === 'uncontracted') {
    return {
      ...base,
      outcome: 'apply',
      requiresLogisticsReview: false,
      requiresAuthorization: false,
      notifyParties: false,
      canApplyDirectly: true,
    };
  }

  if (stage === 'contracted') {
    if (classification === 'major') {
      return {
        ...base,
        outcome: 'request_review',
        requiresLogisticsReview: true,
        requiresAuthorization: false,
        notifyParties: false,
        canApplyDirectly: false,
      };
    }
    return {
      ...base,
      outcome: 'apply',
      requiresLogisticsReview: false,
      requiresAuthorization: false,
      notifyParties: false,
      canApplyDirectly: true,
    };
  }

  // stage === 'assigned'
  if (classification === 'major') {
    return {
      ...base,
      outcome: 'request_authorization',
      requiresLogisticsReview: true,
      requiresAuthorization: true,
      notifyParties: true,
      canApplyDirectly: false,
    };
  }
  return {
    ...base,
    outcome: 'apply',
    requiresLogisticsReview: false,
    requiresAuthorization: false,
    notifyParties: true,
    canApplyDirectly: true,
  };
}

/** Indica si la carga admite alguna edición en la etapa dada. */
export function isLoadEditable(stage: LoadAmendmentStage): boolean {
  return stage !== 'locked';
}

/** Devuelve los nombres de campo cambiados, útil para auditoría. */
export function changedFieldNames(result: LoadAmendmentResult): LoadAmendableField[] {
  return result.changes.map((change) => change.field);
}