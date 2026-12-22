// Spanish copy of the trips of Logística (L7, ola L): the list, the map, the
// detail, the incidents, the closing list, the cancellation and the
// supervision of the chat. Its own file so it does not collide with the other
// blocks of the wave; the rest of the wave's copy is in ./logistics.ts.

export const logisticsTripsCopy = {
  title: 'Viajes',
  description:
    'Los viajes de las cargas que cotiza Logística: dónde van, qué incidencias tienen y qué falta para cerrarlos.',
  views: {
    label: 'Vista',
    active: 'En curso',
    history: 'Historial',
    map: 'Mapa',
    incidents: 'Incidencias',
  },
  filters: {
    status: 'Estado',
    allStatuses: 'Todos los estados',
    search: 'Buscar',
    searchPlaceholder: 'Ciudad, cliente, transportista o placas',
    withIncidents: 'Con incidencias abiertas',
    delayed: 'Con retraso',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
  },
  columns: {
    route: 'Ruta',
    client: 'Cliente',
    carrier: 'Transportista',
    pickup: 'Recolección',
    status: 'Estado',
    signal: 'Última señal',
  },
  count: (n: number) => (n === 1 ? '1 viaje' : `${n} viajes`),
  empty: 'Todavía no hay viajes',
  emptyHelp: 'Cuando un transportista acepte una carga, el viaje aparece aquí.',
  emptyFiltered: 'Ningún viaje coincide con los filtros.',
  open: 'Abrir',
  openIncidents: (n: number) => (n === 1 ? '1 incidencia abierta' : `${n} incidencias abiertas`),
  delayedTag: 'Con retraso',
  noSignalTag: 'Sin señal',
  noPosition: 'Sin ubicación todavía',
  lastSeen: (when: string) => `Última señal a las ${when}`,
  map: {
    title: 'Viajes en carretera',
    description:
      'Los viajes que van hacia la recolección o a la entrega, con su última ubicación. Se actualiza solo.',
    empty: 'No hay viajes en carretera.',
    emptyHelp: 'Cuando una unidad salga hacia la recolección, la verás aquí.',
    withoutPosition: (n: number) =>
      n === 1
        ? '1 viaje todavía no manda su ubicación.'
        : `${n} viajes todavía no mandan su ubicación.`,
    unavailable: 'El mapa no está disponible. Estas son las posiciones de los viajes.',
    positionLabel: (route: string, status: string) => `${route} · ${status}`,
    list: 'Viajes en el mapa',
  },
  detail: {
    back: 'Volver a viajes',
    carrier: 'Transportista',
    client: 'Cliente',
    unit: 'Unidad',
    unitValue: (type: string, plate: string) => (type ? `${type} · ${plate}` : plate),
    operator: 'Operador',
    notAssigned: 'Sin asignar',
    pickup: 'Recolección',
    delivery: 'Entrega',
    window: (start: string, end: string) => `${start} a ${end}`,
    load: 'Ver la carga',
    cancelledNotice: (reason: string) => `Este viaje se canceló. ${reason}`,
    assignment: 'Asignación',
    mapTitle: 'Mapa',
    origin: 'Origen',
    destination: 'Destino',
    lastPoint: 'Última ubicación',
    mapNotStarted: 'La unidad todavía no sale.',
    mapFinished: 'El viaje ya no está en carretera.',
    mapWaiting: 'Esperando la primera ubicación.',
    mapLive: (when: string) => `Última señal a las ${when}.`,
    mapNoSignal: (since: string) => `Sin señal desde las ${since}.`,
    timeline: 'Línea de tiempo',
    timelineEmpty: 'Todavía no hay eventos.',
    evidence: 'Evidencias',
    evidenceEmpty: 'Todavía no hay fotos.',
    evidenceOpen: 'Abrir la foto',
    capturedAt: (when: string) => `Tomada el ${when}`,
    documents: 'Documentos',
    documentsEmpty: 'Todavía no hay documentos.',
    uploadedAt: (when: string) => `Subido el ${when}`,
    estimate: (when: string) => `Descarga estimada: ${when}`,
    receivedBy: (name: string) => `Recibió: ${name}`,
    incidentLine: (kind: string, description: string) => `${kind}: ${description}`,
  },
  incidents: {
    title: 'Incidencias',
    description: 'Lo que reportaron el operador, el transportista o el cliente durante el viaje.',
    empty: 'Este viaje no tiene incidencias.',
    resolution: (text: string) => `Resolución: ${text}`,
    occurredAt: (when: string) => `Ocurrió el ${when}`,
    inTransitHelp:
      'Un viaje en tránsito no se cancela. Si hay un problema, el operador, el transportista o el cliente abren una incidencia y la sigues aquí.',
  },
  followUp: {
    title: 'Seguimiento de incidencias',
    description: 'Las incidencias de todos los viajes, de la más reciente a la más antigua.',
    status: 'Estado',
    all: 'Todas',
    open: 'Abiertas',
    resolved: 'Resueltas',
    empty: 'No hay incidencias.',
    emptyFiltered: 'No hay incidencias con ese estado.',
    kind: 'Tipo',
    route: 'Ruta',
    carrier: 'Transportista',
    when: 'Cuándo',
    viewTrip: 'Ver el viaje',
    count: (n: number) => (n === 1 ? '1 incidencia' : `${n} incidencias`),
  },
  /** N2: Logística checks the policy of the client before the unit leaves. */
  coverage: {
    title: 'Seguro de la mercancía',
    description:
      'Revisa que la póliza cubra el valor declarado y los requisitos del cliente. La unidad no puede salir hasta que confirmes.',
    declaredValue: 'Valor declarado',
    noDeclaredValue: 'El cliente no lo declaró',
    requirements: 'Requisitos del seguro',
    policy: 'Póliza',
    tripPolicy: (when: string) => `Del viaje, subida el ${when}`,
    annualPolicy: (when: string) => `Anual, vence el ${when}`,
    noPolicy: 'El cliente todavía no comprueba su seguro',
    openPolicy: 'Abrir la póliza',
    pending: 'Por confirmar',
    confirmed: 'Confirmado',
    confirmedBy: (name: string | null, when: string) =>
      name ? `${name} confirmó la cobertura el ${when}` : `Cobertura confirmada el ${when}`,
    notRequired: 'Este viaje se contrató antes de pedir esta confirmación.',
    confirm: 'Confirmar cobertura',
    confirming: 'Confirmando…',
    confirmTitle: '¿La póliza cubre este viaje?',
    confirmHelp:
      'Queda registrado que lo confirmaste tú y no se puede deshacer. El seguro deja de detener la salida.',
    noPermission: 'No tienes permiso para confirmar la cobertura.',
    errors: {
      changed: 'El cliente cambió la póliza. Revisa la nueva antes de confirmar.',
      status: 'Este viaje ya no espera la confirmación del seguro.',
    },
  },
  closure: {
    title: 'Cierre del viaje',
    description:
      'Para cerrar un viaje deben estar las evidencias y los documentos que se piden, y registrado el flete.',
    evidence: 'Evidencias y documentos',
    evidencePending: (n: number) =>
      n === 1 ? 'Falta 1 elemento requerido.' : `Faltan ${n} elementos requeridos.`,
    evidenceDone: 'Están todos los elementos requeridos.',
    costs: 'Costos finales',
    costsDone: 'El flete del viaje está registrado.',
    costsPending: 'Todavía no se registra el flete del viaje.',
    ready: 'Listo para cerrar',
    notReady: 'Aún falta algo',
    checklist: 'Lista del viaje',
  },
  cancel: {
    title: 'Cancelar el viaje',
    help: 'El transportista y el cliente ven el motivo. Esto no se puede deshacer.',
    notAllowed: 'Un viaje en tránsito no se cancela. Abre una incidencia y síguela aquí.',
    closed: 'Este viaje ya no se puede cancelar.',
  },
  chat: {
    title: 'Chat del viaje',
    description:
      'Lo que hablan el cliente y el transportista del viaje contratado. Tú lo lees; escribes solo mientras hay una incidencia abierta.',
    empty: 'Todavía no hay mensajes.',
    noAccess: 'No tienes permiso para leer el chat de este viaje.',
    readOnly: 'Solo puedes escribir mientras el viaje tiene una incidencia abierta.',
    bodyLabel: 'Mensaje',
    bodyPlaceholder: 'Escribe el mensaje para el cliente y el transportista',
    send: 'Enviar mensaje',
    sent: 'Enviamos el mensaje.',
    sending: 'Enviando…',
    senderFallback: 'Logística',
    errors: {
      notAllowed: 'No tienes permiso para escribir en este chat.',
      noOpenIncident: 'Solo puedes escribir mientras el viaje tiene una incidencia abierta.',
      tripNotFound: 'No encontramos ese viaje.',
      empty: 'Escribe un mensaje.',
      tooLong: 'El mensaje es muy largo.',
      generic: 'No pudimos enviar el mensaje. Inténtalo de nuevo.',
    },
  },
  /**
   * What the client and the carrier read in the chat of a trip of a brokered
   * load (L-D8): permanent, so nobody writes without knowing. The privacy
   * notice says the same (apps/web/src/app/aviso-de-privacidad).
   */
  chatNotice: {
    title: 'Logística puede leer este chat',
    body: 'Este viaje lo coordina Logística. Su equipo puede leer los mensajes y escribir aquí si hay una incidencia. El chat de negociación nunca se lee: no existe.',
  },
  errors: {
    notAllowed: 'No tienes permiso para esta acción.',
    tripNotFound: 'No encontramos ese viaje.',
    inTransit: 'Un viaje en tránsito no se cancela. Abre una incidencia.',
    notCancellable: 'Este viaje ya no se puede cancelar.',
    reasonRequired: 'Escribe el motivo.',
    generic: 'No pudimos completar la acción. Inténtalo de nuevo.',
  },
  /** Notices of Logística about a trip (L7): in the inbox and by email. */
  notices: {
    confirmedTitle: 'Viaje confirmado',
    confirmedBody: (route: string) =>
      `Un transportista tomó la carga${route}. El viaje ya está creado.`,
    coverageTitle: 'Confirma el seguro de un viaje',
    coverageBody: (route: string) =>
      `Revisa la póliza del cliente para el viaje${route}. La unidad no puede salir hasta que confirmes la cobertura.`,
    incidentTitle: 'Incidencia en un viaje',
    incidentBody: (kind: string | null, route: string) =>
      `${kind ?? 'Reportaron una incidencia'} en el viaje${route}.`,
  },
} as const;
