// Spanish copy of "Pagos por autorizar" (M1, ola M): the view of Finanzas where
// the principal of Logística decides the quick pay requests of the carriers
// (L-D2: only he authorizes payments). Its own file so it does not collide with
// the other blocks of the wave.

/** Why a request cannot be approved: the carrier's CFDI to Fulmis (QuickPayInvoiceBlocker). */
const blockers = {
  invoice_missing: 'El transportista no ha subido su CFDI a Fulmis.',
  fulmis_rfc_missing:
    'El CFDI del transportista está "Sin validar" porque Fulmis aún no tiene su RFC. Avisa al administrador.',
  invoice_unvalidated:
    'El CFDI del transportista está "Sin validar": no está a nombre del RFC de Fulmis.',
} as const;

export const logisticsPaymentsCopy = {
  title: 'Pagos por autorizar',
  description:
    'Solicitudes de pago rápido de los transportistas y pagos ya autorizados que faltan por enviar. Solo tú autorizas pagos.',
  empty: {
    title: 'No hay pagos por autorizar',
    description: 'Cuando un transportista pida pago rápido, su solicitud aparece aquí.',
  },
  exposure: {
    title: 'Exposición del pago rápido',
    hint: 'Lo aprobado en pago rápido que el cliente todavía no paga.',
    line: (exposure: string, limit: string | null) =>
      limit === null ? `${exposure} · sin límite` : `${exposure} de ${limit}`,
    over: 'Pasó el límite',
    used: (percent: number) => `${percent} % del límite`,
  },
  requests: {
    title: 'Esperan tu decisión',
    count: (n: number) => (n === 1 ? '1 solicitud' : `${n} solicitudes`),
    empty: 'No hay solicitudes esperando tu decisión.',
  },
  scheduled: {
    title: 'Autorizados, por enviar',
    count: (n: number) => (n === 1 ? '1 pago' : `${n} pagos`),
    empty: 'No hay pagos autorizados pendientes de enviar.',
    hint: 'Ya los autorizaste. El administrador registra el pago cuando lo envía.',
  },
  fields: {
    carrier: 'Transportista',
    amount: 'Recibe el transportista',
    fee: 'Tarifa de pago rápido',
    dueOn: 'Vence',
    requestedAt: 'Solicitado',
    approvedAt: 'Autorizado',
    noDate: 'Sin fecha',
  },
  blockers,
  blockedTitle: 'No se puede aprobar',
  blockedHint: 'Puedes rechazarla con el motivo.',
  approve: {
    label: 'Aprobar pago rápido',
    title: '¿Aprobar el pago rápido?',
    body: (amount: string, carrier: string) =>
      `Se programa el pago de ${amount} a ${carrier} antes de que pague el cliente. Fulmis asume el riesgo.`,
    confirm: 'Aprobar pago rápido',
    done: 'Listo: el pago rápido quedó aprobado y programado.',
    overLimit:
      'Esta aprobación pasa el límite de exposición. Marca "Aprobar aunque pase el límite" para confirmarla.',
    confirmOverLimit: 'Aprobar aunque pase el límite',
  },
  reject: {
    label: 'Rechazar',
    reason: 'Motivo del rechazo',
    reasonHelp: 'Lo verá el transportista. Hasta 500 caracteres.',
    submit: 'Rechazar solicitud',
    title: '¿Rechazar la solicitud?',
    body: 'El transportista verá el motivo. Se le pagará cuando el cliente pague.',
    confirm: 'Rechazar solicitud',
    done: 'Listo: la solicitud quedó rechazada.',
  },
  errors: {
    notAllowed: 'Solo el responsable de Logística autoriza pagos.',
    notRequested: 'Esta solicitud ya se resolvió. Actualiza la página.',
    reason: 'Escribe un motivo de hasta 500 caracteres.',
    generic: 'No se pudo completar. Intenta de nuevo.',
  },
} as const;
