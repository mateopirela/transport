// Spanish copy of the Cargas tab of Logística (L4, ola L): the filters, the
// cancellation with a reason and the quote the client rejected. Its own file so
// it does not collide with the other blocks of the wave; the rest of the wave's
// copy is in ./logistics.ts.
export const logisticsLoadsCopy = {
  title: 'Cargas',
  description:
    'Las cargas que enviaron los clientes: con su precio, la tarifa, el responsable y su etapa.',
  filters: {
    label: 'Filtros',
    stage: 'Etapa',
    stageAll: 'Todas',
    shipper: 'Cliente',
    shipperPlaceholder: 'Nombre del cliente',
    responsible: 'Responsable',
    responsibleAll: 'Todos',
    responsibleNone: 'Sin responsable',
    origin: 'Origen',
    originPlaceholder: 'Ciudad o estado',
    destination: 'Destino',
    destinationPlaceholder: 'Ciudad o estado',
    from: 'Recolección desde',
    to: 'Recolección hasta',
    apply: 'Filtrar',
    clear: 'Quitar filtros',
  },
  columns: {
    responsible: 'Responsable',
  },
  noResponsible: 'Sin responsable',
  empty: 'Todavía no hay cargas de clientes.',
  emptyFiltered: 'Ninguna carga coincide con los filtros.',
  /** The quote the client turned down, on the load of Logística. */
  rejected: {
    title: 'El cliente rechazó el precio',
    body: 'Cotiza la carga de nuevo para que el cliente reciba otro precio.',
    reason: (reason: string) => `Motivo del cliente: ${reason}`,
    noReason: 'El cliente no escribió un motivo.',
  },
  /** An employee who may act on loads but not read them. */
  noView: {
    title: 'No puedes ver las cargas',
    description:
      'Para elegir una carga y trabajar con ella hace falta el permiso para ver cargas. Pídeselo al principal de Logística.',
  },
  /** The quote of Logística to the client: send it, modify it, publish the load. */
  quote: {
    title: 'Cotización al cliente',
    description:
      'El cliente solo negocia con Logística. Ve el precio sin IVA, el IVA y las casetas por separado; nunca la tarifa del transportista ni el margen.',
    empty: 'Todavía no has enviado una cotización al cliente.',
    proposedPrice: (amount: string) => `Precio propuesto por el cliente (sin IVA): ${amount}`,
    noProposedPrice: 'El cliente no propuso un precio.',
    version: (version: number) => `Cotización ${version}`,
    amount: 'Precio sin IVA (MXN)',
    amountHint: 'No incluye IVA. El IVA se muestra aparte al cliente.',
    vat: 'IVA',
    tolls: 'Casetas',
    tollsHint: 'Solo si el cliente pidió incluirlas. No se cobran dos veces.',
    total: 'Total',
    send: 'Enviar cotización',
    sending: 'Enviando…',
    modify: 'Modificar cotización',
    modifying: 'Modificando…',
    status: {
      sent: 'Enviada al cliente',
      accepted: 'Aceptada por el cliente',
      rejected: 'Rechazada por el cliente',
      superseded: 'Reemplazada por una nueva',
    },
    errors: {
      amountRequired: 'Escribe el precio sin IVA de la cotización.',
      amountInvalid: 'El precio debe ser un monto mayor a cero.',
      tollsInvalid: 'Las casetas deben ser un monto válido.',
      notAllowed: 'No tienes permiso para cotizar cargas.',
      notFound: 'No encontramos esa carga.',
      notQuotable: 'Esta carga ya no se puede cotizar: revisa su estado.',
      generic: 'No pudimos enviar la cotización. Inténtalo de nuevo.',
    },
  },
  publish: {
    button: 'Publicar la carga',
    publishing: 'Publicando…',
    description:
      'Al publicar, la carga queda visible solo para los transportistas con una unidad compatible. Los clientes nunca publican directamente.',
    needsAcceptedQuote: 'Solo puedes publicar la carga cuando el cliente acepte la cotización.',
    published: 'La carga ya está publicada.',
    errors: {
      quoteNotAccepted: 'El cliente todavía no acepta la cotización.',
      notAllowed: 'No tienes permiso para publicar cargas.',
      notFound: 'No encontramos esa carga.',
      notPublishable: 'Esta carga ya no se puede publicar: revisa su estado.',
      generic: 'No pudimos publicar la carga. Inténtalo de nuevo.',
    },
  },
  /** What the client asked for, as Logística reads it before quoting. */
  requirements: {
    title: 'Requisitos de la carga',
    equipmentType: 'Tipo de unidad',
    trailerLength: 'Tamaño de la caja o plataforma',
    trailerAxles: 'Ejes del remolque',
    tractorAxles: 'Ejes del tractocamión',
    configuration: 'Configuración completa',
    weightLimit: 'Peso máximo de la configuración',
    extraRequirements: 'Requisitos adicionales',
    managerNotes: 'Notas para el gerente del transportista',
    managerNotesHint: 'Solo Logística y el gerente del transportista contratado las ven.',
    loadingMinutes: 'Tiempo de carga',
    unloadingMinutes: 'Tiempo de descarga',
    minutes: (minutes: number) => `${minutes} min`,
    includeTolls: 'El cliente pidió incluir casetas',
    tollEstimate: 'Estimado de casetas',
    declaredValue: 'Valor declarado de la carga',
    insuranceRequirements: 'Requisitos de seguro',
    none: 'Sin especificar',
    timesChangeNote: 'El cliente ya aceptó la cotización: los tiempos solo los cambia Logística.',
  },
  /** Whether the carriers' fleets can haul the load. */
  compatibility: {
    title: 'Compatibilidad con transportistas',
    description: 'Solo ven la carga los transportistas con una unidad compatible.',
    compatible: 'Unidad compatible',
    incompatible: 'Sin unidad compatible',
    reasons: {
      equipmentType: 'El tipo de unidad no coincide.',
      trailerLength: 'El tamaño no coincide.',
      axles: 'La configuración de ejes no coincide.',
      capacity: 'La capacidad es insuficiente.',
      weight: 'El peso supera el límite de la configuración.',
    },
    carriersCount: (count: number) =>
      count === 1
        ? '1 transportista con unidad compatible'
        : `${count} transportistas con unidades compatibles`,
    noCarriers: 'Ningún transportista tiene una unidad compatible todavía.',
  },
  readOnly: 'Tu permiso solo te deja ver esta carga.',
  readOnlyRespond: 'Puedes responder las ofertas de esta carga; cotizarla es del principal.',
  cancel: {
    button: 'Cancelar la carga',
    title: 'Cancelar la carga',
    description:
      'La carga se cancela y las ofertas pendientes se rechazan. El cliente verá el motivo y no se puede deshacer.',
    reason: 'Motivo de la cancelación',
    reasonHint: 'Obligatorio. El cliente lo ve en su carga.',
    confirm: 'Cancelar la carga',
    cancelledReason: (reason: string) => `Motivo de la cancelación: ${reason}`,
    cancelling: 'Cancelando…',
    errors: {
      reasonRequired: 'Escribe el motivo de la cancelación.',
      reasonTooLong: 'El motivo es demasiado largo (máximo 1000 caracteres).',
      notAllowed: 'No tienes permiso para cancelar cargas.',
      notFound: 'No encontramos esa carga.',
      notCancellable: 'Esta carga ya no se puede cancelar: revisa su estado.',
      generic: 'No pudimos cancelar la carga. Inténtalo de nuevo.',
    },
  },
} as const;
