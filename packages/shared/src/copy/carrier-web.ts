// Spanish copy of the carrier web (G10a, D06-E1): the area the Gerente and the
// Coordinador use in the browser. Recommendations, load detail, negotiation
// states, offer actions and their errors reuse carrierLoadsCopy (B19), so the
// app and the web say the same thing; the chat reuses chatCopy. Trips and the
// fleet (G10b) reuse carrierTripsCopy (B20) and fleetCopy (B18) the same way.
import type { CarrierTripGroup } from '../carrier-trips';

export const carrierWebCopy = {
  nav: {
    home: 'Inicio',
    loads: 'Cargas',
    /** D54: the section is called "Historial"; its routes (`/negociaciones`) do not change. */
    negotiations: 'Historial',
    trips: 'Viajes',
    fleet: 'Flota',
  },
  businessUnit: {
    label: 'Unidad de negocio',
    /** Option that shows every business unit the viewer operates. */
    all: 'Todas las unidades de negocio',
    /** A Coordinador without business units sees nothing of the fleet (G1a). */
    none: 'Sin unidades de negocio asignadas',
    apply: 'Cambiar',
    column: 'Unidad de negocio',
  },
  home: {
    title: 'Inicio',
    description: 'Viajes de regreso y cargas recomendadas para tus camiones.',
    seeLoad: 'Ver carga',
    forUnit: (unit: string) => `Para ${unit}`,
    rank: (position: number) => `#${position}`,
    score: (points: number) => `${points} pts`,
    noUnitsSelected: 'La unidad de negocio seleccionada no tiene camiones con tipo de unidad.',
  },
  /** The home as a dashboard (docs/plan-fulmis.md §1.5, V4). */
  dashboard: {
    description: 'Lo que requiere tu atención y las cargas para tus camiones.',
    kpis: {
      respond: 'Por responder',
      respondHint: (count: number) =>
        count === 0 ? 'Ninguna contraoferta pendiente' : 'Contraofertas del cliente',
      active: 'Viajes en curso',
      activeHint: (toAssign: number) =>
        toAssign === 0 ? 'Ninguno por asignar' : `${toAssign} por asignar`,
      receivable: 'Por cobrar',
      receivableHint: (onHold: string | null) =>
        onHold ? `${onHold} retenido` : 'Neto de tus viajes',
      expiring: 'Por vencer',
      expiringHint: (days: number) => `Documentos en ${days} días`,
    },
    attention: {
      title: 'Requiere tu atención',
      empty: 'Nada pendiente',
      emptyHelp:
        'Aquí aparecen las contraofertas, los viajes por asignar, los camiones por liberar y los documentos por vencer.',
      moreRespond: (count: number) =>
        count === 1 ? 'Ver 1 contraoferta más' : `Ver ${count} contraofertas más`,
      moreAssign: (count: number) =>
        count === 1 ? 'Ver 1 viaje más por asignar' : `Ver ${count} viajes más por asignar`,
      tags: {
        release: 'Por liberar',
        respond: 'Contraoferta',
        assign: 'Por asignar',
        expiring: 'Por vencer',
      },
      respondDetail: (price: string) => `El cliente propone ${price}`,
      respondAction: 'Responder',
      assignDetail: (date: string) => `Recolección: ${date}`,
      assignAction: 'Asignar',
      expiringTitle: (count: number) =>
        count === 1 ? '1 documento por vencer' : `${count} documentos por vencer`,
      expiringFirst: (document: string, owner: string, due: string) =>
        `El primero: ${document} de ${owner}, ${due.toLowerCase()}`,
      expiringDetail: (days: number) =>
        days <= 0 ? 'Vence hoy' : days === 1 ? 'Vence mañana' : `Vence en ${days} días`,
      expiringAction: 'Ver documentos',
    },
    expiring: {
      title: 'Documentos por vencer',
      description: (days: number) =>
        `Los documentos aprobados de tus camiones y operadores que vencen en los próximos ${days} días. Sube el nuevo antes de que venza.`,
      columns: { document: 'Documento', owner: 'De', due: 'Vence' },
      vehicle: 'Camión',
      operator: 'Operador',
    },
    activeTrips: {
      title: 'Viajes en curso',
      all: 'Ver todos',
      empty: 'Ningún viaje en camino ahora.',
    },
  },
  loads: {
    title: 'Cargas publicadas',
    description: 'Cargas que aceptan ofertas, de la recolección más próxima a la más lejana.',
    filters: {
      origin: 'Origen',
      destination: 'Destino',
      unitType: 'Tipo de unidad',
      any: 'Cualquiera',
      apply: 'Filtrar',
      clear: 'Quitar filtros',
    },
    columns: {
      route: 'Ruta',
      pickup: 'Recolección',
      unit: 'Unidad requerida',
      weight: 'Peso',
      price: 'Precio propuesto',
      actions: '',
    },
    weight: (kg: string) => `${kg} kg`,
    open: 'Ver',
    empty: 'No hay cargas con estos filtros.',
    results: (count: number) => (count === 1 ? '1 carga' : `${count} cargas`),
    negotiating: 'En negociación',
  },
  detail: {
    back: 'Volver a las cargas',
    notFound: 'Esta carga ya no está disponible.',
    route: 'Ruta',
    emptyLeg: (km: string, unit: string, city: string) =>
      `${km} en vacío para ${unit} desde ${city} (estimado)`,
    emptyLegUnknown: 'Sin camión compatible y disponible para calcular los km en vacío.',
    details: 'Datos de la carga',
    labels: {
      pickup: 'Ventana de recolección',
      delivery: 'Ventana de entrega',
      cargoType: 'Tipo de carga',
      cargo: 'Mercancía',
      weight: 'Peso',
      volume: 'Volumen',
      unitType: 'Unidad requerida',
      requirements: 'Requisitos especiales',
      noRequirements: 'Ninguno',
      price: 'Precio propuesto',
      notes: 'Notas del cliente',
      status: 'Estado',
    },
    weightValue: (kg: string) => `${kg} kg`,
    volumeValue: (m3: string) => `${m3} m³`,
    window: (from: string, to: string) => `${from} – ${to}`,
  },
  negotiations: {
    title: 'Historial',
    description: 'Las ofertas de tu empresa, de la más reciente a la más antigua.',
    columns: {
      route: 'Carga',
      businessUnit: 'Unidad de negocio',
      latest: 'Última oferta',
      state: 'Estado',
      actions: '',
    },
    open: 'Ver',
    empty: 'Todavía no has ofertado en ninguna carga.',
    unavailableLoad: 'Carga ya no disponible',
    back: 'Volver al historial',
    title2: (route: string) => `Negociación · ${route}`,
    seeLoad: 'Ver la carga',
    lastOffer: (price: string, side: string) => `${price} · ${side}`,
    stateLabels: {
      open: 'Sin oferta',
      respond: 'Contraoferta del cliente',
      awaiting_shipper: 'Esperando al cliente',
      reopen: 'Sin ofertas pendientes',
      won: 'Ganada',
      lost: 'El cliente eligió otra oferta',
      closed: 'Cerrada',
    },
  },
  offer: {
    title: 'Negociación',
    history: 'Historial de ofertas',
    side: { carrier: 'Tu empresa', shipper: 'Cliente' },
    unit: 'Camión propuesto',
    noUnit: 'Sin camión propuesto',
    conditions: 'Condiciones',
    reason: 'Motivo',
    acceptProposedTitle: '¿Aceptar el precio propuesto?',
    acceptProposedConfirm: 'Sí, ofertar ese precio',
    acceptProposedBusinessUnitHint:
      'No hay un camión disponible que decida la unidad de negocio: elige con cuál ofertas.',
    negotiateTitle: 'Tu oferta',
    counterTitle: 'Tu contraoferta',
    amount: 'Tu precio (MXN)',
    conditionsField: 'Condiciones (opcional)',
    unitField: 'Camión que propones',
    unitNone: 'Sin camión por ahora',
    unitHint: 'Solo aparecen los camiones de tus unidades de negocio con tipo de unidad.',
    businessUnitField: 'Unidad de negocio',
    businessUnitHint:
      'Si no eliges camión, la oferta queda en esta unidad de negocio. Con camión, se toma la del camión.',
    submit: 'Enviar oferta',
    counterSubmit: 'Enviar contraoferta',
    sending: 'Enviando…',
    acceptTitle: '¿Aceptar la contraoferta?',
    acceptConfirm: 'Sí, aceptar y contratar',
    accepting: 'Aceptando…',
    rejectTitle: '¿Rechazar la contraoferta?',
    rejectReason: 'Motivo (opcional)',
    rejectConfirm: 'Sí, rechazar',
    rejecting: 'Rechazando…',
    withdrawTitle: '¿Retirar tu oferta?',
    withdrawHelp:
      'El cliente dejará de verla. Podrás ofertar de nuevo mientras la carga siga abierta.',
    withdrawConfirm: 'Sí, retirar',
    withdrawing: 'Retirando…',
    withdrawn: 'Retiraste tu oferta.',
    rejected: 'Rechazaste la contraoferta.',
  },
  review: {
    description:
      'Sube los documentos de tu empresa para que podamos verificarla. Mientras tu cuenta está en revisión no podrás ofertar.',
    coordinator:
      'Tu empresa está en revisión. El Gerente sube los documentos; aquí puedes consultar su estado.',
  },
  trips: {
    title: 'Viajes',
    description:
      'Los viajes ganados de tus unidades de negocio: asigna camión y operador y sigue los que van en camino.',
    /** Link from a won negotiation or load to its trip. */
    seeTrip: 'Ver el viaje',
    tabs: {
      open: 'Abiertos',
      to_assign: 'Por asignar',
      upcoming: 'Próximos',
      active: 'En curso',
      history: 'Historial',
    } satisfies Record<'open' | CarrierTripGroup, string>,
    emptyOpen: 'No hay viajes abiertos en las unidades de negocio seleccionadas.',
    /** The list narrowed to one business unit by the `unidad` parameter (G4 links here). */
    forBusinessUnit: (name: string) => `Viajes de la unidad de negocio ${name}`,
    allBusinessUnits: 'Ver todas las unidades de negocio',
    columns: {
      route: 'Ruta',
      businessUnit: 'Unidad de negocio',
      pickup: 'Recolección',
      assignment: 'Camión y operador',
      status: 'Estado',
      actions: '',
    },
    open: 'Ver',
    detail: {
      back: 'Volver a viajes',
      load: 'Ver la carga',
      data: 'Datos del viaje',
      assignment: 'Asignación',
      /** Live map section; the messages reuse clientTripsCopy.map. */
      map: 'Ubicación',
      evidence: 'Evidencia fotográfica',
      evidenceEmpty: 'Aún no hay fotos.',
      openPhoto: 'Abrir foto',
      capturedAt: (at: string) => `Tomada el ${at}`,
      files: 'Archivos',
      uploadedAt: (at: string) => `Subido el ${at}`,
      incidentReported: (kind: string, description: string) => `${kind}: ${description}`,
      receivedBy: (name: string) => `Recibió: ${name}`,
      estimate: (at: string) => `Fin estimado: ${at}`,
      /** The anchors over the long sections of the trip (docs/plan-fulmis.md §1.5). */
      sections: 'Secciones del viaje',
      documents: 'Documentos',
      chat: 'Chat',
    },
    assign: {
      unit: 'Camión',
      operator: 'Operador',
      choose: 'Elige…',
      managerHint:
        'Como Gerente puedes asignar camiones y operadores de cualquier unidad de negocio; el viaje pasa a la unidad de negocio del camión.',
      coordinatorHint: 'Solo aparecen los camiones y operadores de la unidad de negocio del viaje.',
      submit: 'Asignar operador',
      resubmit: 'Guardar cambios',
      confirmTitle: 'Confirmar asignación',
      confirm: 'Sí, asignar',
      cancel: 'Cancelar',
      submitting: 'Asignando…',
      done: 'Asignación guardada. Avisamos al operador con una notificación.',
    },
    // The cancellation dialog is tripCancelCopy (G5), shared with the shipper.
    documents: {
      upload: 'Subir un documento',
      done: 'Documento guardado. El cliente ya lo ve en su viaje.',
    },
    incidents: {
      sent: 'Incidencia enviada. El cliente y el equipo de soporte ya la ven.',
    },
    errors: {
      notFound: 'Este viaje ya no está disponible.',
      cancelNotAllowed:
        'El viaje ya no se puede cancelar: el operador ya está cargando o en camino.',
      cancelReason: 'Escribe el motivo de la cancelación.',
      generic: 'No pudimos completar la acción. Inténtalo de nuevo.',
    },
  },
  fleet: {
    title: 'Flota',
    tabs: {
      units: 'Camiones',
      operators: 'Operadores',
      routes: 'Rutas habituales',
    },
    /** A Coordinador only edits; adding and archiving are the Gerente's (G1a, G4). */
    managerOnly: 'Solo el Gerente da de alta y de baja camiones y operadores.',
    businessUnitField: 'Unidad de negocio',
    businessUnitHint: 'A qué unidad de negocio pertenece. Después solo el Gerente puede cambiarla.',
    units: {
      title: 'Camiones',
      description:
        'Los camiones de tus unidades de negocio, con sus documentos y su disponibilidad.',
      add: 'Agregar camión',
      newTitle: 'Nuevo camión',
      columns: {
        unit: 'Camión',
        kind: 'Tipo',
        businessUnit: 'Unidad de negocio',
        readiness: 'Estado',
        availability: 'Disponibilidad',
        actions: '',
      },
      empty: 'No hay camiones en las unidades de negocio seleccionadas.',
      open: 'Ver',
      back: 'Volver a camiones',
      notFound: 'Este camión ya no está disponible.',
      data: 'Datos del camión',
      kindLocked: 'El tipo de vehículo no se puede cambiar después del alta.',
      saved: 'Camión guardado.',
      created: 'Camión registrado. Ahora sube sus documentos y registra su disponibilidad.',
      archived: 'El camión quedó dado de baja.',
      noAvailability: 'Sin disponibilidad',
      /** Where a unit is free (list column). */
      availableAt: (city: string, when: string) => `${city} · desde ${when}`,
    },
    availability: {
      dateTimeHint: 'Hora de la Ciudad de México.',
      clearConfirm: '¿Marcar el camión como no disponible?',
      cleared: 'El camión quedó como no disponible.',
    },
    operators: {
      title: 'Operadores',
      description: 'Los operadores de tus unidades de negocio, con sus documentos y su licencia.',
      add: 'Agregar operador',
      newTitle: 'Nuevo operador',
      columns: {
        name: 'Operador',
        contact: 'Contacto',
        license: 'Licencia',
        businessUnit: 'Unidad de negocio',
        account: 'Cuenta',
        actions: '',
      },
      empty: 'No hay operadores en las unidades de negocio seleccionadas.',
      open: 'Ver',
      back: 'Volver a operadores',
      notFound: 'Este operador ya no está disponible.',
      data: 'Datos del operador',
      licenseTypeNone: 'Sin tipo',
      /** License type and its expiry date. */
      license: (type: string, expiresOn: string | null) =>
        expiresOn ? `Tipo ${type} · vence el ${expiresOn}` : `Tipo ${type}`,
      noLicense: 'Sin licencia registrada',
      emailLocked: 'El correo no se puede cambiar: el operador ya tiene cuenta en la app.',
      saved: 'Operador guardado.',
      created: 'Operador registrado. Ahora sube sus documentos y genera su enlace de invitación.',
      archived: 'El operador quedó dado de baja.',
      /** Invitations by link arrive with G1b/G4; until then the app issues the code. */
      invitationHint:
        'Después de registrarlo, genera desde su ficha el enlace para que entre a la app con su teléfono.',
    },
    routes: {
      description: 'Rutas de la empresa; las usamos para recomendarte cargas y viajes de regreso.',
      columns: { route: 'Ruta', unitTypes: 'Tipos de unidad', actions: '' },
      anyUnitType: 'Cualquiera',
      added: 'Ruta guardada.',
      removed: 'Ruta quitada.',
      removeConfirm: '¿Quitar esta ruta?',
    },
    documents: {
      title: 'Documentos',
      description:
        'Sube cada documento en PDF o imagen (máximo 10 MB). Los revisamos y te avisamos si hay que corregir algo.',
      file: 'Ver archivo',
      fileUnavailable: 'El archivo no está disponible.',
    },
    archive: {
      unit: 'Dar de baja el camión',
      operator: 'Dar de baja al operador',
      confirm: 'Sí, dar de baja',
      cancel: 'Cancelar',
      archiving: 'Dando de baja…',
    },
    errors: {
      notFound: 'No encontramos este registro.',
      generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
    },
  },
} as const;
