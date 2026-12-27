// Brokered loads (I6, D39): the client sends its load to the platform,
// Transport sets the client's price and publishes it to the carriers at a
// lower rate. The carrier only reads "Publicada por Transport"; the client
// only reads its price; the margin is only for the admin and Logística (W2).

/** The name the platform negotiates under (D25: "Transport" until there is one). */
export const PLATFORM_NAME = 'Transport';

export const brokeredCopy = {
  /** The badge of a brokered load for the carriers (web and app). */
  badge: `Publicada por ${PLATFORM_NAME}`,
  /** The counterpart of the carrier in the negotiation of a brokered load. */
  counterpart: PLATFORM_NAME,
  /** The negotiation of a brokered load has no chat: Transport answers with offers. */
  carrierChatClosed: `${PLATFORM_NAME} responde tus ofertas aquí; esta negociación no tiene chat.`,
  /** Shipper (web): the new load form, the list and the detail. */
  shipper: {
    targetPrice: 'Precio objetivo sin IVA (MXN, opcional)',
    targetPriceHint: 'Déjalo vacío para pedir cotización.',
    submit: 'Enviar carga a Logística',
    submitting: 'Enviando…',
    /** Every load goes through Logística (N-D4): there is no choice to make. */
    formDescription:
      'Describe tu carga y envíala a Logística. Te responde con un precio y, cuando lo aceptas, busca al transportista. También puedes guardarla como borrador.',
    /** The price of a draft: its target once it is sent. */
    draftTargetPrice: 'Precio objetivo sin IVA (MXN, opcional)',
    draftTargetPriceHint:
      'Logística lo toma en cuenta al cotizar. Déjalo vacío para pedir cotización.',
    draftNotice: 'Esta carga es un borrador. Envíala a Logística para recibir tu precio.',
    toQuote: 'Por cotizar',
    /** What each state means, under the title of a load Logística handles. */
    stageHelp: {
      requested: 'Logística revisa tu carga y te envía el precio.',
      quoted: 'Logística cotizó tu carga. Acepta el precio para que busque al transportista.',
      /** N10: the client changed the load after its price. */
      reopened:
        'Cambiaste la carga después de recibir el precio, así que ese precio ya no vale. Logística la revisa y te envía otro.',
      rejected: 'Rechazaste el precio. Logística revisa tu carga y te envía otro.',
      searching: 'Logística negocia con los transportistas. Te avisamos cuando haya uno asignado.',
    },
    title: 'Gestionada por Logística',
    targetLabel: 'Tu precio objetivo (sin IVA)',
    priceLabel: 'Tu precio (sin IVA)',
    approve: (price: string) => `Aceptar ${price}`,
    approving: 'Aceptando…',
    cancelHint: 'Si no te conviene el precio, puedes rechazarlo o cancelar la carga.',
    /** L4: the client turns the price down; Logística quotes the load again. */
    reject: 'Rechazar el precio',
    rejecting: 'Rechazando…',
    rejectTitle: 'Rechazar el precio',
    rejectDescription:
      'Logística verá tu motivo y te enviará otro precio. La carga sigue en tu lista.',
    rejectReason: 'Motivo (opcional)',
    rejectReasonHint: 'Por ejemplo: el precio es más alto de lo que esperabas.',
    rejectConfirm: 'Rechazar precio',
    /** Q5: asking for the quote as urgent. It promises an order, never a time. */
    urgent: {
      option: 'Cotización urgente',
      optionHint:
        'Logística verá tu solicitud antes que las demás. Si guardas un borrador, pídela después de enviarlo.',
      button: 'Pedir cotización urgente',
      pending: 'Enviando…',
      buttonHint: 'Logística verá tu solicitud antes que las demás.',
      asked: (when: string) =>
        `Pediste cotización urgente el ${when}. Logística la ve antes que las demás.`,
      notMarked:
        'Tu carga llegó a Logística, pero no quedó como urgente. Pídelo otra vez con el botón de abajo.',
    },
  },
  /** Admin (web): the inbox /admin/intermediadas and its detail. */
  admin: {
    title: 'Cargas intermediadas',
    description: `Cargas que los clientes enviaron a la plataforma: fija el precio al cliente y la tarifa a los transportistas, y responde sus ofertas en nombre de ${PLATFORM_NAME}.`,
    empty: 'No hay cargas intermediadas.',
    /** L4: the client turned the quote down; the load waits to be quoted again. */
    rejectedQuote: 'El cliente rechazó el precio',
    /** Q5: the client asked for this quote as urgent and it still waits. Short, to fit in the table. */
    urgentQuote: 'Urgente',
    urgentQuoteTitle: 'El cliente pidió cotización urgente',
    urgentQuoteBody: (when: string) => `La pidió el ${when}. Cotízala antes que las demás.`,
    rejectedQuoteReason: (reason: string) => `Motivo: ${reason}`,
    stage: {
      toQuote: 'Por cotizar',
      waitingClient: 'Esperando al cliente',
      published: 'Publicada',
      contracted: 'Contratada',
      closed: 'Cerrada',
    },
    shipper: 'Cliente',
    pickup: 'Recolección',
    target: 'Precio objetivo del cliente (sin IVA)',
    clientPrice: 'Precio al cliente sin IVA (MXN)',
    carrierPrice: 'Tarifa al transportista sin IVA (MXN)',
    agreedPrice: 'Precio acordado con el transportista',
    margin: 'Margen',
    pendingOffers: (count: number) =>
      count === 1 ? '1 oferta pendiente' : `${count} ofertas pendientes`,
    quoteTitle: 'Precios',
    quoteHelp:
      'El cliente ve solo su precio; los transportistas, solo la tarifa. Una vez que el cliente acepta, solo cambia la tarifa.',
    /** N2: what the client wrote in the form, so that nobody charges the tolls twice. */
    quoteTolls: (tolls: string) =>
      `El cliente estimó ${tolls} de casetas (sin IVA). Cotiza con las casetas ya incluidas en el precio.`,
    quote: 'Guardar y enviar al cliente',
    updateRate: 'Cambiar la tarifa',
    saving: 'Guardando…',
    saved: 'Precios guardados.',
    offersTitle: `Ofertas de los transportistas (respondes como ${PLATFORM_NAME})`,
    noOffers: 'Todavía no hay ofertas.',
    offerFrom: { carrier: 'Transportista', shipper: PLATFORM_NAME },
    accept: 'Aceptar',
    reject: 'Rechazar',
    counter: 'Contraofertar',
    counterAmount: 'Contraoferta (MXN)',
    conditions: 'Condiciones',
    send: 'Enviar',
    columns: {
      carrier: 'Transportista',
      from: 'De',
      amount: 'Monto',
      created: 'Fecha',
      status: 'Estado',
    },
    loadDetail: 'Ver la carga y su viaje',
    back: 'Volver a cargas intermediadas',
    nav: 'Intermediadas',
  },
  /** Logística (W2, D39-E1): the area of who quotes and negotiates for the platform. */
  logistics: {
    area: 'Logística',
    nav: 'Cargas',
    title: 'Cargas de los clientes',
    description: 'Cada carga que un cliente envió, con su precio, la tarifa y su etapa.',
    empty: 'Todavía no hay cargas de clientes.',
  },
  errors: {
    clientPrice: 'Escribe el precio al cliente.',
    carrierPrice: 'Escribe la tarifa al transportista.',
    carrierOverClient: 'La tarifa al transportista no puede ser mayor que el precio al cliente.',
    overClientPrice: 'El monto no puede ser mayor que el precio al cliente.',
    amount: 'Escribe un monto válido.',
    quoteChanged: 'Logística cambió el precio. Revisa el nuevo precio antes de aceptarlo.',
    clientApproved: 'El cliente ya aceptó su precio: solo puedes cambiar la tarifa.',
    notRejectable: 'Esta cotización ya no se puede rechazar: revisa el estado de la carga.',
    reasonTooLong: 'El motivo es demasiado largo (máximo 1000 caracteres).',
    notQuotable: 'Esta carga ya no admite cambios de precio.',
    noQuote: 'Esta carga no tiene una cotización por aceptar.',
    noPendingQuote: 'Esta carga ya no espera cotización: revisa su estado.',
    directPublishingClosed: 'Envía tu carga a Logística para recibir tu precio.',
    alreadySent: 'Esta carga ya se envió a Logística.',
    /** N10: a correction, a quote or an answer over a load that changed meanwhile. */
    loadChanged:
      'La carga cambió desde que la abriste. Revisa los datos nuevos antes de continuar.',
    generic: 'No pudimos guardar el cambio. Intenta de nuevo.',
  },
} as const;
