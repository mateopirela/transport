// Spanish copy of the shipper's offers inbox, negotiation, chat and
// notifications inbox (B14).

export const offersCopy = {
  board: {
    title: 'Ofertas',
    description: 'Compara las ofertas de los transportistas y responde a cada una.',
    empty: 'Todavía no hay ofertas para esta carga.',
    live: 'Se actualiza en tiempo real.',
    columns: {
      carrier: 'Transportista',
      amount: 'Oferta',
      vsProposed: 'Contra tu precio',
      unit: 'Unidad propuesta',
      status: 'Estado',
      actions: 'Acciones',
    },
    noUnit: 'Sin unidad propuesta',
    unitDocsComplete: 'Documentos completos',
    unitDocsIncomplete: 'Documentos incompletos',
    unitCapacity: (kg: string) => `${kg} kg`,
    awaitingCarrier: 'Esperando al transportista',
    yourOffer: 'Tu contraoferta',
    open: 'Negociar y chatear',
    unread: (count: number) => (count === 1 ? '1 mensaje nuevo' : `${count} mensajes nuevos`),
    same: 'Igual',
  },
  verification: {
    approved: 'Verificado',
    pending_review: 'En revisión',
    rejected: 'No verificado',
    expired: 'Documentos vencidos',
    suspended: 'Suspendido',
    correction_requested: 'En revisión',
  },
  negotiation: {
    back: 'Volver a la carga',
    title: (carrier: string) => `Negociación con ${carrier}`,
    history: 'Historial de ofertas',
    proposedPrice: (price: string) => `Tu precio propuesto: ${price}`,
    side: { shipper: 'Tú', carrier: 'Transportista' },
    conditions: 'Condiciones',
    reason: 'Motivo',
    otherOfferAccepted: 'Aceptaste otra oferta para esta carga.',
    closed: 'La negociación está cerrada.',
    contracted: 'Contrataste esta oferta. El transportista asignará unidad y operador.',
  },
  /**
   * Fixed `status_reason` values the negotiation RPCs and crons write (B05,
   * B09); anything else is a reason a person typed when rejecting.
   */
  statusReasons: {
    other_offer_accepted: 'El cliente aceptó otra oferta.',
    load_cancelled: 'El cliente canceló la carga.',
    /** N10: the offer was for the load before the change. */
    load_changed: 'El cliente cambió la carga.',
    load_expired: 'La ventana de recolección terminó sin acuerdo.',
  },
  actions: {
    accept: 'Aceptar',
    acceptTitle: '¿Aceptar esta oferta?',
    acceptHelp: (amount: string, carrier: string) =>
      `Contratarás a ${carrier} por ${amount}. Se creará el viaje y se rechazarán las demás ofertas de esta carga. No se puede deshacer.`,
    acceptConfirm: 'Sí, aceptar y contratar',
    accepting: 'Aceptando…',
    counter: 'Contraofertar',
    counterAmount: 'Monto (MXN)',
    counterConditions: 'Condiciones (opcional)',
    counterSubmit: 'Enviar contraoferta',
    countering: 'Enviando…',
    reject: 'Rechazar',
    rejectReason: 'Motivo (opcional)',
    rejectConfirm: 'Sí, rechazar',
    rejecting: 'Rechazando…',
    cancel: 'Cancelar',
    accepted: 'Oferta aceptada. El viaje quedó creado.',
  },
  errors: {
    generic: 'No pudimos procesar la oferta. Intenta de nuevo.',
    notFound: 'No encontramos esta oferta.',
    notPending: 'La oferta ya fue respondida. Actualizamos la lista.',
    loadClosed: 'La carga ya no admite cambios en sus ofertas.',
    pickupEnded: 'La ventana de recolección ya terminó. Edita las fechas de la carga.',
    /** G5: the offer's unit is pending release. */
    unitPendingRelease:
      'La unidad de esta oferta espera ser liberada (su viaje anterior se canceló en camino). Pide al transportista una oferta nueva.',
    notApproved: 'Tu empresa debe estar aprobada para negociar.',
    bothApproved: 'El transportista ya no está aprobado; no se puede contratar.',
    invalidAmount: 'Escribe un monto válido.',
  },
} as const;

export const chatCopy = {
  title: 'Chat',
  description: 'Todo lo que acuerden queda registrado aquí.',
  empty: 'Todavía no hay mensajes. Escribe el primero.',
  placeholder: 'Escribe un mensaje…',
  send: 'Enviar',
  sending: 'Enviando…',
  attach: 'Adjuntar archivo',
  attachHint: 'Fotos o PDF, hasta 10 MB cada uno (máximo 5).',
  removeAttachment: (name: string) => `Quitar ${name}`,
  you: 'Tú',
  carrier: 'Transportista',
  shipper: 'Cliente',
  operator: 'Operador',
  admin: 'Admin',
  deletedAccount: 'Cuenta eliminada',
  read: 'Leído',
  sent: 'Enviado',
  attachment: 'Adjunto',
  readOnly: 'Solo lectura.',
  errors: {
    send: 'No se pudo enviar el mensaje. Intenta de nuevo.',
    upload: 'No se pudo subir el archivo. Intenta de nuevo.',
    fileType: 'Solo se aceptan fotos (JPG, PNG, WEBP, HEIC) o PDF.',
    fileSize: 'El archivo pesa más de 10 MB.',
    tooMany: 'Máximo 5 archivos por mensaje.',
    unavailable: 'El archivo no está disponible.',
  },
} as const;

export const notificationsInboxCopy = {
  nav: 'Notificaciones',
  title: 'Notificaciones',
  description: 'Avisos sobre tus cargas, ofertas, viajes y documentos.',
  empty: 'No tienes notificaciones.',
  markAllRead: 'Marcar todas como leídas',
  markingAllRead: 'Marcando…',
  unread: 'Nueva',
  open: 'Ver',
  markRead: 'Marcar como leída',
  markFailed: 'No pudimos marcar las notificaciones como leídas. Intenta de nuevo.',
  badge: (count: number) => (count > 99 ? '99+' : String(count)),
  badgeLabel: (count: number) =>
    count === 1 ? '1 notificación sin leer' : `${count} notificaciones sin leer`,
} as const;
