// Spanish copy of which loads reach a carrier (N3): what the carrier has to
// complete of its units, and how many carriers a load reaches for Logística.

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

/** "tamaño y configuración de ejes"; a key this version does not know is left out. */
function missingDataText(missing: readonly string[]): string {
  const labels: string[] = missing.filter(isMissingUnitData).map((key) => missingDataLabels[key]);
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
