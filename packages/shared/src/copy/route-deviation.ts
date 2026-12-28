// Spanish copy of the alert on leaving the assigned route (T5, D31-E2): the
// warning of a trip off its route, the list of its deviations and the admin
// thresholds. The notifications themselves are in ./notifications.
import { formatDateTime, formatDistance } from '../formatters';
import type { RouteDeviation, RoutePathSource } from '../roads/route-path';

/** The anchor of the deviations on the carrier's trip, where their notifications lead. */
export const ROUTE_DEVIATIONS_SECTION_ID = 'desvios';

/** "7.2 km" of a distance, never below a meter. */
const km = (value: number) => formatDistance(Math.max(0.001, value));

export const routeDeviationCopy = {
  /** The warning while the episode lasts, for the carrier staff and the admin. */
  offRoute: 'Fuera de ruta',
  offRouteBody: (distanceKm: number, since: string) =>
    `El camión está a ${km(distanceKm)} de la ruta asignada desde ${formatDateTime(since)}. Avisamos al Gerente, a los coordinadores de la unidad y al operador.`,
  /** The operator's own warning. */
  operatorOffRoute: 'Estás fuera de la ruta asignada',
  operatorOffRouteBody: (distanceKm: number) =>
    `Estás a ${km(distanceKm)} de la ruta. Regresa a ella; tu empresa ya recibió el aviso.`,

  section: 'Desvíos de la ruta',
  description: (thresholdKm: number, source: RoutePathSource) =>
    `Cuenta como desvío estar a más de ${km(thresholdKm)} ${
      source === 'road' ? 'del trazo por carretera' : 'del trazo aproximado'
    } en dos posiciones seguidas. No bloquea el viaje.`,
  empty: 'Sin desvíos.',
  emptyHint: 'Si el camión sale de la ruta asignada, aparecerá aquí.',
  /** One episode of the list. */
  title: (d: Pick<RouteDeviation, 'startedAt'>) => `Desvío desde ${formatDateTime(d.startedAt)}`,
  ongoing: 'En curso',
  ended: (d: Pick<RouteDeviation, 'endedAt' | 'endReason'>) =>
    d.endReason === 'trip_ended'
      ? `Terminó con el viaje, ${formatDateTime(d.endedAt ?? '')}`
      : `Volvió a la ruta ${formatDateTime(d.endedAt ?? '')}`,
  farthest: (distanceKm: number) => `Hasta ${km(distanceKm)} de la ruta`,
  /** Status labels of an episode (with text, never only color). */
  status: { ongoing: 'En curso', resumed: 'Regresó', tripEnded: 'Cerrado' },

  /** The admin's thresholds (/admin/ajustes). */
  settings: {
    section: 'Desvíos de la ruta',
    help: 'A partir de qué distancia una posición del camión cuenta como fuera de la ruta asignada. Hacen falta dos posiciones seguidas para avisar, y otras dos dentro para dar el desvío por terminado.',
    road: 'Con trazo por carretera (km)',
    roadHint: 'Cuando HERE o Google Routes dibujó la ruta.',
    approximate: 'Con trazo aproximado (km)',
    approximateHint:
      'Sin trazo por carretera: la ruta une los extremos de los tramos con líneas rectas.',
    save: 'Guardar',
    invalid: 'Escribe un número de 1 a 100, con un decimal como máximo.',
  },
} as const;
