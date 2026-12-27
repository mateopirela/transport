// Spanish copy of the admin operations panel (B16): supervision of loads and
// trips, manual contracting, incidents and the pilot dashboard.

export const adminOpsCopy = {
  nav: {
    loads: 'Cargas',
    trips: 'Viajes',
    incidents: 'Incidencias',
  },
  filters: {
    status: 'Estado',
    allStatuses: 'Todos',
    city: 'Ciudad de origen o destino',
    cityPlaceholder: 'Monterrey, Guadalajara…',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
  },
  columns: {
    route: 'Ruta',
    shipper: 'Cliente',
    carrier: 'Transportista',
    pickup: 'Recolección',
    status: 'Estado',
    price: 'Precio',
    created: 'Creado',
    amount: 'Monto',
    side: 'Lado',
    createdBy: 'Hecha por',
    kind: 'Tipo',
    description: 'Descripción',
    reportedAt: 'Reportada',
    reporter: 'Reportó',
  },
  loads: {
    title: 'Cargas',
    description: 'Supervisa todas las cargas de la plataforma y contrata en nombre de las partes.',
    empty: 'No hay cargas con estos filtros.',
    open: 'Ver',
  },
  load: {
    back: 'Volver a cargas',
    notFound: 'No encontramos esa carga.',
    proposedPrice: (amount: string) => `Precio propuesto: ${amount}`,
    agreedPrice: (amount: string) => `Precio acordado: ${amount}`,
    offers: 'Ofertas',
    noOffers: 'Todavía no hay ofertas.',
    byAdmin: 'Admin',
    byParty: 'La empresa',
    trip: 'Viaje',
    /** The admin accepts in the name of the side that did not make the offer. */
    acceptFor: (side: 'shipper' | 'carrier') =>
      side === 'carrier' ? 'Aceptar en nombre del cliente' : 'Aceptar en nombre del transportista',
    accepting: 'Aceptando…',
    acceptConfirm:
      '¿Aceptar esta oferta en nombre de la otra parte? Se contrata la carga, se cierran las demás ofertas y queda en la auditoría.',
    accepted: 'Oferta aceptada. Se creó el viaje.',
  },
  contract: {
    title: 'Asignación manual',
    help: 'Registra una oferta en nombre de un transportista aprobado. Puedes dejarla pendiente para que el cliente la responda o contratar de inmediato. Queda en la auditoría.',
    carrier: 'Transportista',
    noCarriers: 'No hay transportistas aprobados.',
    amount: 'Monto (MXN)',
    conditions: 'Condiciones (opcional)',
    accept: 'Contratar de inmediato (aceptar en nombre del cliente)',
    submit: 'Registrar',
    pending: 'Registrando…',
    created: 'Oferta registrada en nombre del transportista.',
    contracted: 'Carga contratada. Se creó el viaje.',
    closed: 'La carga ya no admite ofertas.',
  },
  trips: {
    title: 'Viajes',
    description: 'Todos los viajes de la plataforma, del más reciente al más antiguo.',
    empty: 'No hay viajes con estos filtros.',
    openLoad: 'Ver carga',
    openIncidents: (n: number) => (n === 1 ? '1 incidencia abierta' : `${n} incidencias abiertas`),
  },
  incidents: {
    title: 'Incidencias',
    description: 'Da seguimiento a las incidencias reportadas en los viajes y resuélvelas.',
    tabs: { open: 'Abiertas', resolved: 'Resueltas' },
    emptyOpen: 'No hay incidencias abiertas.',
    emptyResolved: 'Todavía no hay incidencias resueltas.',
    resolution: 'Resolución',
    resolve: 'Resolver',
    resolving: 'Guardando…',
    resolved: 'Incidencia resuelta.',
    resolvedAt: (at: string) => `Resuelta el ${at}`,
  },
  kpis: {
    title: 'Indicadores del piloto',
    description:
      'Monterrey ↔ Guadalajara. Distancias estimadas por carretera a partir de la línea recta.',
    unavailable: 'No pudimos calcular los indicadores.',
    noData: 'Sin datos',
    loadsPublished: 'Cargas publicadas',
    offers: 'Ofertas',
    trips: 'Viajes',
    tripsClosed: (n: number) => `${n} cerrados`,
    returnTrips: 'Viajes de regreso',
    returnTripsGoal: (goal: number) => `Meta: los primeros ${goal}`,
    avgEmptyKm: 'Km en vacío por viaje',
    avoidedKm: 'Km en vacío evitados',
    avoidedKmHint: (perTrip: string) => `${perTrip} por viaje`,
    timeToFirstOffer: 'Publicación → primera oferta',
    timeToContract: 'Publicación → contratación',
    carrierOnboarding: 'Alta de transportista',
    unloadAccuracy: 'Error del fin estimado de descarga',
    unloadAccuracyHint: (n: number) => (n === 1 ? '1 descarga medida' : `${n} descargas medidas`),
    median: 'Mediana',
  },
  /** Durations of a day or more (shorter ones use formatDuration). */
  days: (d: number, h: number) => (h === 0 ? `${d} d` : `${d} d ${h} h`),
  errors: {
    generic: 'No pudimos completar la acción. Inténtalo de nuevo.',
    notAdmin: 'Solo un administrador puede hacer esto.',
    carrierNotFound: 'Elige un transportista válido.',
    businessUnitRequired:
      'Ese transportista tiene varias unidades de negocio: elige el camión con el que oferta.',
    notApproved: 'El transportista no está aprobado.',
    bothApproved: 'Las dos empresas deben estar aprobadas para contratar.',
    pendingExists:
      'Ese transportista ya tiene una oferta pendiente en esta carga. Acéptala desde la lista de ofertas.',
    loadClosed: 'La carga ya no está abierta.',
    /** N10: the client corrected it and it was published again since the screen was read. */
    loadChanged: 'La carga cambió desde que la abriste. Revísala antes de contratar.',
    pickupEnded: 'La ventana de recolección ya terminó.',
    /** N11: Logística paused the carrier (N7) and it was not negotiating this load. */
    publishingStopped:
      'Logística detuvo la publicación de cargas a este transportista. Para negociar esta carga con él, primero hay que reanudarla en el Directorio de Logística.',
    /** G5: the offer's unit is pending release. */
    unitPendingRelease:
      'La unidad de esta oferta espera ser liberada (su viaje anterior se canceló en camino). Pide al transportista una oferta nueva.',
    notPending: 'La oferta ya no está pendiente.',
    invalidAmount: 'El monto no es válido.',
    incidentResolved: 'La incidencia ya estaba resuelta.',
  },
} as const;
