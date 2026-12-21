// Spanish copy of road intelligence (H4, D31): the route of a load, assigned
// to its trip and mandatory since T1 (D31-E1), the tolls and risk warnings,
// the carrier's preferred and avoided segments, the axles of a unit and the
// admin catalog.
import { formatCalendarDate, formatDate, formatMoney } from '../formatters';
import type {
  RoadDataStatus,
  RoadPreference,
  RoadRiskLevel,
  TollVehicleClass,
} from '../roads/catalog';
import type { TruckRoutePathProvider } from '../roads/route-path';
import type { RiskWarning, RoadSuggestion, SuggestedRoute } from '../roads/suggest';
import { formatMxnWhole } from './matching';

/** Who drew a truck's trace and counted its tolls, as the screens name it (AWS2). */
export const truckPathProviderLabels: Record<TruckRoutePathProvider, string> = {
  aws: 'Amazon Location',
  here: 'HERE',
};

export const roadRiskLevelLabels: Record<RoadRiskLevel, string> = {
  low: 'bajo',
  medium: 'medio',
  high: 'alto',
};

export const roadDataStatusLabels: Record<RoadDataStatus, string> = {
  estimated: 'estimado',
  verified: 'verificado',
};

export const roadPreferenceLabels: Record<RoadPreference, string> = {
  prefer: 'Preferir',
  avoid: 'Evitar',
};

export const tollClassLabels: Record<TollVehicleClass, string> = {
  c2: 'C2 · 2 ejes',
  c3: 'C3 · 3 ejes',
  c4: 'C4 · 4 ejes',
  c5: 'C5 · 5 ejes',
  c6: 'C6 · 6 ejes',
  c7: 'C7 · 7 ejes',
  c8: 'C8 · 8 ejes',
  c9: 'C9 · 9 ejes',
};

/** "todo el día", "de noche" (a band inside 18:00–7:00 crossing midnight) or "de 10:00 a 16:00". */
export function hourBandLabel(fromHour: number, toHour: number): string {
  if (fromHour === 0 && toHour === 24) return 'todo el día';
  if (fromHour > toHour && fromHour >= 18 && toHour <= 7) return 'de noche';
  return `de ${fromHour}:00 a ${toHour}:00`;
}

/** e.g. "Tramo con riesgo alto de noche: Lagos de Moreno – Zapotlanejo (robo a transporte)". */
export function riskWarningText(
  w: Pick<RiskWarning, 'level' | 'fromHour' | 'toHour' | 'segmentName' | 'description'>,
): string {
  return `Tramo con riesgo ${roadRiskLevelLabels[w.level]} ${hourBandLabel(w.fromHour, w.toHour)}: ${w.segmentName} (${w.description})`;
}

/** "$1,059", "desde $748" when some tariff is missing, or "Sin dato" (no `.00`, §1.5). */
export function tollsAmount(route: Pick<SuggestedRoute, 'tollsCents' | 'tollsMissing'>): string {
  if (route.tollsMissing && route.tollsCents === 0) return roadsCopy.noData;
  return `${route.tollsMissing ? 'desde ' : ''}${formatMoney(route.tollsCents)}`;
}

/** "Casetas estimadas: $1,059" (see tollsAmount). */
export function tollsText(route: Pick<SuggestedRoute, 'tollsCents' | 'tollsMissing'>): string {
  return `${roadsCopy.tolls}: ${tollsAmount(route)}`;
}

/**
 * What a recommendation card says of its road: "Casetas ~$748", "Casetas
 * desde $748" (some tariff missing), "Casetas: sin dato" or nothing.
 */
export function cardRoad(road: RoadSuggestion | undefined): {
  tolls: string | null;
  risky: boolean;
} {
  if (road?.source !== 'catalog') return { tolls: null, risky: false };
  const tolls =
    road.tollsCents > 0
      ? (road.tollsMissing ? roadsCopy.cardTollsFloor : roadsCopy.cardTolls)(
          formatMxnWhole(road.tollsCents),
        )
      : road.tollsMissing
        ? roadsCopy.cardTollsUnknown
        : null;
  return { tolls, risky: road.highRiskCount > 0 };
}

/** Legend shown next to any route the carrier sees: Logística proposes it, it does not certify it. */
export const suggestedRouteLegend = 'Ruta sugerida por Logística';

/** Disclaimer next to the legend: the suggestion does not guarantee the roads are suitable for trucks. */
export const suggestedRouteDisclaimer =
  'Ruta sugerida por Logística. No garantiza que las carreteras sean aptas para camiones; sigue los señalamientos y las restricciones para camión.';

export const roadsCopy = {
  /** Legend of the route suggested by Logística (carrier views). */
  suggestedLegend: suggestedRouteLegend,
  /** Note that the suggested route does not guarantee roads suitable for trucks. */
  suggestedDisclaimer: suggestedRouteDisclaimer,
  /** D31-E1: the route is assigned by the platform, not a suggestion. */
  section: 'Ruta asignada',
  /** The label next to the title: the operator must follow it. */
  mandatory: 'Ruta obligatoria',
  mandatoryHint: 'El operador debe seguir esta ruta. La confirma antes de iniciar el viaje.',
  /** Load detail, before the trip exists: the route its trip will be assigned. */
  beforeAssignment: 'Es la ruta que se asigna al viaje cuando eliges camión y operador.',
  /** "Monterrey → Guadalajara · MTY–GDL por Saltillo y San Luis Potosí". */
  corridor: (name: string) => `Corredor: ${name}`,
  /** A segment of the list: "Cuota" or "Libre", never only a color. */
  segmentKind: (isToll: boolean) => (isToll ? 'Cuota' : 'Libre'),
  /** "6 tramos: 5 de cuota y 1 libre". */
  segmentsSummary: (toll: number, free: number) => {
    const total = toll + free;
    const count = `${total} ${total === 1 ? 'tramo' : 'tramos'}`;
    if (free === 0) return `${count} de cuota`;
    if (toll === 0) return `${count} ${total === 1 ? 'libre' : 'libres'}`;
    return `${count}: ${toll} de cuota y ${free} ${free === 1 ? 'libre' : 'libres'}`;
  },
  segmentDistance: (km: string) => `${km} km`,
  /** The operator's confirmation before leaving (D31-E1). */
  acknowledge: {
    title: 'Confirma la ruta asignada',
    body: 'Este viaje tiene una ruta obligatoria. Revísala y confirma que la vas a seguir antes de salir.',
    checkbox: 'Seguiré la ruta asignada',
    submit: 'Confirmar ruta',
    done: 'Ruta confirmada',
    doneAt: (when: string) => `Confirmaste la ruta el ${when}.`,
    /** For the Gerente and the Coordinador. */
    pendingStaff: 'El operador todavía no confirma la ruta.',
    doneStaff: (when: string) => `El operador confirmó la ruta el ${when}.`,
    /** record_trip_event refused the departure: the route is not confirmed. */
    required: 'Confirma la ruta asignada antes de salir a recolección.',
    errors: {
      none: 'Este viaje no tiene una ruta asignada.',
      started: 'El viaje ya inició; la ruta ya no se confirma.',
      changed: 'La ruta cambió mientras la revisabas. Revísala otra vez y confírmala.',
      notFound: 'No encontramos este viaje entre los tuyos.',
      generic: 'No pudimos confirmar la ruta. Intenta de nuevo.',
    },
  },
  /** The map of the route and its alternative without a Google Maps key. */
  map: {
    label: 'Mapa de la ruta asignada',
    /** Opens the navigation with the points of the corridor (directionsUrl). */
    openGoogleMaps: 'Abrir en Google Maps',
    openGoogleMapsHint: 'La navegación pasa por los puntos de la ruta asignada.',
    /** No key on the web: the diagram stands in for the map. */
    unavailable: 'El mapa no está disponible en este momento.',
    unavailableHint: 'Puedes abrir la ruta asignada en Google Maps.',
    /** X9, the app without a map (Android without its key, or without connection, X11): the route drawn alone. */
    withoutStreets: 'Este mapa muestra el trazo de la ruta, sin calles.',
    /** A street map without a road to draw (X13): its points are never joined by straight lines. */
    noRoad: 'Todavía no hay un trazo por carretera. El mapa solo marca los puntos.',
    /** The app's drawing without streets: the points are joined by straight lines. */
    straightLines: 'Trazo aproximado: une los puntos de la ruta con líneas rectas.',
    /** Waze takes only a destination: it does not follow the corridor. */
    openWaze: 'Abrir en Waze',
    openWazeHint: 'Waze va directo a la entrega, sin pasar por los puntos de la ruta.',
    navigationNotForTrucks: 'Waze y Google Maps no consideran restricciones para camión.',
    origin: 'Origen',
    destination: 'Destino',
    waypoint: (city: string) => `Paso por ${city}`,
  },
  /** What the trace considers (W5, D31-E3; AWS2): only Amazon Location's and HERE's are for a truck. */
  truck: {
    label: 'Ruta para camión',
    profile:
      'El trazo usa las medidas y el peso del tipo de unidad, no los medidos en el camión. Sigue los señalamientos.',
    /** The unit has real dimensions in Flota (X6), all or some. */
    profileMeasured:
      'El trazo usa las medidas registradas en Flota; las que faltan son las típicas del tipo de unidad. Sigue los señalamientos.',
    unchecked:
      'Esta ruta no considera restricciones para camión (altura, peso). Sigue los señalamientos.',
    /** "Casetas según HERE: $1,120 · 10 dic 2026" (or "según Amazon Location"). */
    tolls: (cents: number, at: string, provider: TruckRoutePathProvider = 'here') =>
      `Casetas según ${truckPathProviderLabels[provider]}: ${formatMoney(cents)} · ${formatDate(at)}`,
  },
  /** Load detail, without a corridor: its route comes with the trip (X8, D31-E4). */
  none: 'La ruta definitiva se calcula al asignar',
  noneHint:
    'Cuando elijas camión y operador calculamos la ruta del viaje por carretera, con sus kilómetros y casetas.',
  /** The road of a load before it has a trip (X13, D31-E5). */
  preview: {
    loading: 'Calculando la ruta por carretera…',
    unavailable:
      'No pudimos trazar la ruta por carretera. El mapa solo marca la recolección y la entrega.',
    /** "905 km por carretera · Casetas $1,120", or without the tolls when the provider gave none. */
    summary: (km: string, tollsCents: number | null) =>
      tollsCents === null
        ? `${km} por carretera`
        : `${km} por carretera · Casetas ${formatMoney(tollsCents)}`,
    /** Whose figures they are, before anyone chose a truck. */
    estimatedFor: (unit: string) =>
      `Kilómetros y casetas estimados para el tipo de unidad que pide la carga (${unit}) y su peso. Con el camión que se asigne pueden cambiar.`,
    /** The road of a provider that only knows cars. */
    estimatedWithoutTruck:
      'Kilómetros estimados, sin considerar las medidas ni el peso de la unidad que pide la carga.',
  },
  /** A trip whose road is not drawn yet, or never was (X8). */
  pending: {
    title: 'La ruta todavía no está disponible',
    staff:
      'Estamos calculando la ruta por carretera. Mientras no esté lista, el operador puede salir sin confirmarla.',
    operator:
      'Estamos calculando la ruta por carretera. Si no está lista cuando te toque salir, puedes salir sin confirmarla.',
    /** The trip left without it: it is not drawn any more. */
    started:
      'El viaje salió antes de que la ruta estuviera lista, así que no hay ruta obligatoria.',
  },
  tolls: 'Casetas estimadas',
  noData: 'Sin dato',
  tollsMissing: 'Faltan tarifas de algunos tramos; el total es un mínimo.',
  tollClass: (label: string) => `Tarifa de camión ${label}`,
  /** The tolls of the catalog before the assignment (X13): for the unit the load asks for. */
  estimateForLoad: (unit: string, axles: number) =>
    `Estimado para el tipo de unidad que pide la carga: ${unit} (${axles} ejes). Con otro camión la tarifa puede cambiar.`,
  /** Which truck the tolls were estimated for (the unit the carrier would send). */
  estimateFor: (unit: string | null, axles: number) =>
    unit
      ? `Calculado para ${unit} (${axles} ejes). Con otro camión la tarifa puede cambiar.`
      : `Calculado para un camión de ${axles} ejes: no hay un camión compatible disponible.`,
  /** "estimado · CAPUFE …, 13 abr 2026". */
  source: (status: RoadDataStatus, source: string, date: string) =>
    `${roadDataStatusLabels[status]} · ${source}, ${formatCalendarDate(date)}`,
  distance: (km: string) => `${km} por carretera (estimado)`,
  segmentToll: (amount: string) => `Caseta ${amount}`,
  segmentPass: (time: string) => `Paso estimado ${time}`,
  usesAvoided: 'Todas las rutas del catálogo usan un tramo que marcaste como "evitar".',
  preferred: 'Tramo preferido',
  avoided: 'Tramo a evitar',
  noRisks: 'Sin avisos de inseguridad a la hora de paso.',
  /** Recommendation card. */
  cardTolls: (amount: string) => `Casetas ~${amount}`,
  cardTollsFloor: (amount: string) => `Casetas desde ${amount}`,
  cardTollsUnknown: 'Casetas: sin dato',
  cardHighRisk: 'Tramo inseguro',
  cardHighRiskLabel: 'Tramo con riesgo alto a la hora de paso',
  preferences: {
    sectionTitle: 'Tramos preferidos y a evitar',
    forRoute: (route: string) => `Tramos de ${route}`,
    preferredTitle: 'Tramos preferidos',
    avoidedTitle: 'Tramos a evitar',
    empty: 'Ninguno',
    add: 'Agregar tramo',
    segmentLabel: 'Tramo',
    segmentRequired: 'Elige un tramo.',
    kindLabel: 'Preferencia',
    remove: 'Quitar',
    save: 'Guardar tramo',
    saved: 'Tramo guardado.',
    removed: 'Tramo quitado.',
    noCatalog: 'No hay tramos del catálogo cerca de esta ruta.',
    hint: 'La ruta asignada evita los tramos marcados y prefiere los preferidos.',
  },
  axles: {
    label: 'Ejes del camión',
    hint: (n: number) =>
      `Con remolque, si aplica. Decide la tarifa de casetas. Si lo dejas vacío usamos ${n} ejes.`,
    value: (n: number) => `${n} ejes`,
    defaulted: (n: number) => `${n} ejes (por omisión)`,
  },
  admin: {
    title: 'Carreteras',
    description:
      'Tramos, casetas, inseguridad y corredores que usa la ruta asignada. Cada dato lleva su fuente y fecha; lo que no tiene fuente queda "Sin dato".',
    /** The tolls the truck's provider (HERE or Amazon Location) counted for the trips against the catalog's (W5, AWS2). */
    tollDifferences: {
      title: 'Casetas por revisar',
      body: 'El total del catálogo difiere mucho del que calcula el proveedor de rutas para camión (HERE o Amazon Location). Revisa las tarifas de los tramos.',
      item: (corridor: string, reversed: boolean, tollClass: string) =>
        `${corridor}${reversed ? ' (sentido inverso)' : ''} · ${tollClass}`,
      amounts: (catalogCents: number, routeCents: number, at: string) =>
        `Catálogo ${formatMoney(catalogCents)} · Ruta para camión ${formatMoney(routeCents)}, ${formatDate(at)}`,
    },
    corridors: 'Corredores',
    segments: 'Tramos',
    tollsTitle: 'Casetas por clase',
    risksTitle: 'Inseguridad',
    columns: {
      code: 'Clave',
      name: 'Nombre',
      highway: 'Carretera',
      distance: 'Distancia',
      toll: 'Cuota',
      source: 'Fuente',
      status: 'Estado',
      segments: 'Tramos',
      level: 'Nivel',
      band: 'Horario',
      description: 'Descripción',
      amount: 'Tarifa',
      class: 'Clase',
      validFrom: 'Vigente desde',
      actions: 'Acciones',
    },
    yes: 'Sí',
    no: 'No',
    archived: 'Archivado',
    empty: 'Todavía no hay datos en el catálogo.',
    noRisks: 'Sin riesgos registrados.',
    form: {
      editSegment: 'Editar tramo',
      newSegment: 'Nuevo tramo',
      code: 'Clave (p. ej. SLP-LAG)',
      name: 'Nombre',
      highway: 'Carretera',
      fromCity: 'Ciudad de inicio',
      fromState: 'Estado de inicio',
      fromLat: 'Latitud de inicio',
      fromLng: 'Longitud de inicio',
      toCity: 'Ciudad final',
      toState: 'Estado final',
      toLat: 'Latitud final',
      toLng: 'Longitud final',
      distanceKm: 'Distancia (km)',
      isToll: 'Cobra casetas',
      notes: 'Notas',
      source: 'Fuente',
      sourceUrl: 'Enlace de la fuente (https)',
      sourceDate: 'Fecha de la fuente',
      dataStatus: 'Estado del dato',
      archived: 'Archivar',
      editToll: 'Cambiar una tarifa',
      setToll: 'Guardar tarifa',
      tollAmount: 'Tarifa en pesos (vacío = sin dato)',
      tollClass: 'Clase',
      validFrom: 'Vigente desde',
      newRisk: 'Nuevo aviso de inseguridad',
      level: 'Nivel',
      fromHour: 'Desde la hora (0–23)',
      toHour: 'Hasta la hora (1–24)',
      description: 'Descripción (p. ej. robo a transporte de carga)',
      observedOn: 'Fecha de la observación',
      archiveRisk: 'Archivar aviso',
      save: 'Guardar',
      saved: 'Cambios guardados.',
      corridorSegments: 'Claves de los tramos, en orden y separadas por comas',
      newCorridor: 'Nuevo corredor',
      editCorridor: 'Editar corredor',
      originCity: 'Ciudad de origen',
      originState: 'Estado de origen',
      originLat: 'Latitud de origen',
      originLng: 'Longitud de origen',
      originRadius: 'Radio de origen (km)',
      destinationCity: 'Ciudad de destino',
      destinationState: 'Estado de destino',
      destinationLat: 'Latitud de destino',
      destinationLng: 'Longitud de destino',
      destinationRadius: 'Radio de destino (km)',
      bidirectional: 'En ambos sentidos',
    },
    errors: {
      invalid: 'Revisa los datos: la fuente y su fecha son obligatorias y las horas van de 0 a 24.',
      unknownSegment:
        'Alguna clave de tramo no existe, está archivada o los tramos no se conectan en orden.',
      duplicate: 'Ya existe un registro con esa clave.',
      generic: 'No se pudo guardar. Intenta de nuevo.',
    },
  },
};
