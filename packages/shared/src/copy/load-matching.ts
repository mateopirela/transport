// Spanish copy of which loads reach a carrier (N3): what the carrier has to
// complete of its units, how many carriers a load reaches for Logística, and
// why a unit is not assigned to a trip (Y4).

/** What load_unit_matches reports as not recorded, in the order it is read. */
const missingDataLabels = {
  trailer: 'remolque',
  truck_type: 'tipo de camión',
  body: 'tipo de unidad',
  length: 'tamaño',
  double_trailer: 'sencillo o full',
  axles: 'configuración de ejes',
} as const;

export type MissingUnitData = keyof typeof missingDataLabels;

const isMissingUnitData = (key: string): key is MissingUnitData => key in missingDataLabels;

/** What load_unit_conflicts reports as known not to match (Y4), in the order it is read. */
const conflictLabels = {
  truck_type: missingDataLabels.truck_type,
  body: missingDataLabels.body,
  length: missingDataLabels.length,
  double_trailer: missingDataLabels.double_trailer,
  axles: missingDataLabels.axles,
  weight: 'capacidad de carga',
  volume: 'volumen',
} as const;

const isUnitConflict = (key: string): key is keyof typeof conflictLabels => key in conflictLabels;

/** "tamaño y configuración de ejes"; a key this version does not know is left out. */
const missingDataText = (missing: readonly string[]) =>
  listText(missing.filter(isMissingUnitData).map((key) => missingDataLabels[key]));

const conflictsText = (conflicts: readonly string[]) =>
  listText(conflicts.filter(isUnitConflict).map((key) => conflictLabels[key]));

function listText(names: readonly string[]): string {
  const labels = [...names];
  // By hand: the app's engine (Hermes) has no Intl.ListFormat.
  const last = labels.pop();
  return last === undefined || labels.length === 0
    ? (last ?? '')
    : `${labels.join(', ')} y ${last}`;
}

const carriersText = (count: number) =>
  count === 1 ? '1 transportista' : `${count} transportistas`;

export const loadMatchingCopy = {
  carrier: {
    tag: 'Faltan datos de tu unidad',
    title: 'Faltan datos de tu unidad',
    /** Without its trailer there is nothing else to complete yet. */
    body: (missing: readonly string[]) => {
      if (missing.includes('trailer')) {
        return 'Tienes un tractocamión registrado, pero no su remolque. Regístralo para saber si cumple con lo que pide esta carga.';
      }
      const text = missingDataText(missing);
      return text
        ? `No sabemos si cumple con lo que pide esta carga. Falta registrar: ${text}.`
        : 'No sabemos si cumple con lo que pide esta carga.';
    },
    complete: 'Completar los datos',
    addTrailer: 'Registrar el remolque',
    otherUnit: 'La unidad es de otra unidad de negocio: pídele a tu gerente que los complete.',
    /** Why a load may not be in the list. */
    onlyMatching:
      'Aquí ves las cargas que puede llevar alguna de tus unidades registradas. Si te falta alguna, regístrala en tu flota.',
    fleet: 'Ver mis unidades',
  },
  /** A unit known not to match the load of a contracted trip (Y4). */
  assign: {
    tag: (conflicts: readonly string[]) => {
      const text = conflictsText(conflicts);
      return text ? `No cumple: ${text}` : 'No cumple con la carga';
    },
    refused: (conflicts: readonly string[]) => {
      const text = conflictsText(conflicts);
      return `Esta unidad no cumple con lo que pide la carga${text ? `: ${text}` : ''}. Elige otra, o corrige sus datos en tu flota si están mal registrados.`;
    },
    noneFits:
      'Ninguna de estas unidades cumple con lo que pide la carga. Registra otra en tu flota, o corrige sus datos si están mal registrados.',
  },
  logistics: {
    title: 'A quién le llega',
    count: (companies: number, carriers: number) => `${companies} de ${carriersText(carriers)}`,
    incomplete: (count: number) =>
      count === 1
        ? '1 la ve aunque le faltan datos a su unidad.'
        : `${count} la ven aunque les faltan datos a sus unidades.`,
    noneTitle: 'Esta carga no le llega a ningún transportista',
    noneBody:
      'Ninguno de los que reciben cargas tiene registrada una unidad que cumpla con lo que pidió el cliente. Puedes buscar un transportista por tu cuenta o pedirle al cliente que cambie la unidad.',
  },
} as const;
