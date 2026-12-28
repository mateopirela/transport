// Spanish copy of the web adjustments of wave T (T2; docs/plan-ajustes.md):
// the texts T1 did not leave in the shared copy. In a file of its own so the
// web (T2) and the app (T3) do not edit the same files in parallel.
// "Unidad de negocio" is named only in Flota and Mi Empresa (D19-E2).
export const adjustmentsWebCopy = {
  home: {
    /** A Coordinador the Gerente has not given anything to run yet. */
    nothingAssigned:
      'Todavía no tienes camiones ni operadores a tu cargo. El Gerente te los asigna desde Mi Empresa.',
  },
  /** Assigning a trip: who may be chosen, without naming business units. */
  assign: {
    managerHint: 'Como Gerente puedes elegir entre todos los camiones y operadores de tu empresa.',
    coordinatorHint: 'Solo aparecen los camiones y operadores que puedes asignar a este viaje.',
  },
  fleet: {
    /** The button of Flota's filter (keyboards and browsers without JavaScript). */
    filterApply: 'Filtrar',
    unitsEmpty: 'Todavía no hay camiones.',
    unitsEmptyFiltered: 'No hay camiones en esta unidad de negocio.',
    operatorsEmpty: 'Todavía no hay operadores.',
    operatorsEmptyFiltered: 'No hay operadores en esta unidad de negocio.',
    /** A Coordinador without business units sees nothing of the fleet (G1a). */
    nothingAssigned:
      'Todavía no coordinas ninguna unidad de negocio. El Gerente te las asigna desde Mi Empresa.',
  },
  /** Flota → Coordinadores (D52): the Gerente's list and invitation. */
  coordinators: {
    title: 'Coordinadores',
    columns: {
      name: 'Coordinador',
      phone: 'Teléfono',
      units: 'Unidades de negocio',
    },
    noName: 'Sin nombre',
    noPhone: 'Sin teléfono',
    inviteTitle: 'Invitar coordinador',
    inviteDescription:
      'Genera un enlace de un solo uso y elige qué unidades de negocio va a coordinar.',
    back: 'Volver a coordinadores',
    /** Changing their units or removing them stays in Mi Empresa. */
    manage: 'Administrar en Mi Empresa',
  },
  /** The assigned route on the map and its list (D31-E1). */
  route: {
    /** "Monterrey → Saltillo". */
    segmentEnds: (from: string, to: string) => `${from} → ${to}`,
    total: (km: string) => `${km} en total`,
    tolls: (amount: string) => `Casetas: ${amount}`,
    /** The trip was assigned before routes were stored, or before every trip had one (X8). */
    none: 'Este viaje no tiene una ruta asignada.',
    noneHint: 'Se asignó antes de que todos los viajes tuvieran ruta.',
  },
} as const;
