// Spanish copy of the minimum margin and its approvals (L5, ola L). Its own
// file so it does not collide with the other blocks of the wave.
import { formatMoney } from '../formatters';

export const logisticsMarginCopy = {
  /** The global minimum, in Equipo (the principal only). */
  policy: {
    title: 'Margen mínimo',
    description:
      'Lo menos que debe quedar a la plataforma en una carga: el precio del cliente menos lo que se acuerda con el transportista. Si un empleado acepta una oferta que deja menos, tú decides. Tú no necesitas aprobación.',
    label: 'Margen mínimo general (MXN)',
    hint: '0 si no quieres un mínimo. Cada empleado puede tener el suyo en su ficha.',
    submit: 'Guardar margen mínimo',
    pending: 'Guardando…',
    saved: 'Margen mínimo guardado.',
    errors: {
      invalid: 'Escribe un monto válido, en pesos.',
      notAllowed: 'Solo el principal de Logística cambia el margen mínimo.',
      generic: 'No pudimos guardar el margen mínimo. Inténtalo de nuevo.',
    },
  },
  /** The inbox of the principal, in Cargas. */
  inbox: {
    title: 'Aprobaciones de margen',
    description:
      'Ofertas que un empleado quiso aceptar y dejan el margen por debajo del mínimo. Siguen sin contratar hasta que decidas.',
    requestedBy: (name: string | null) => (name ? `Pidió ${name}` : 'Lo pidió un empleado'),
    columns: {
      load: 'Carga',
      carrier: 'Transportista',
      amount: 'Oferta',
      margin: 'Margen',
      minimum: 'Mínimo',
      requester: 'Pidió',
      actions: 'Acciones',
    },
    shortfall: (cents: number) => `${formatMoney(cents)} por debajo`,
    open: 'Abrir carga',
  },
  /** What the buttons and the answer say. */
  decide: {
    approve: 'Aprobar y contratar',
    approveTitle: 'Aprobar y contratar',
    approveBody:
      'Se contrata a este transportista con el margen por debajo del mínimo, se rechazan las otras ofertas pendientes y se crea el viaje.',
    approveConfirm: 'Aprobar y contratar',
    reject: 'No aprobar',
    rejectTitle: 'No aprobar',
    rejectBody:
      'La oferta queda pendiente y el empleado no puede volver a aceptarla; puede contraofertar o rechazarla.',
    rejectConfirm: 'No aprobar',
    note: 'Nota para el empleado (opcional)',
    noteTooLong: 'La nota es demasiado larga (máximo 1000 caracteres).',
    working: 'Un momento…',
    approved: 'Aprobado: la carga quedó contratada.',
    rejected: 'Respuesta enviada al empleado.',
  },
  /** On the offer of a load. */
  offer: {
    waitingPill: 'En espera de aprobación',
    waitingBody: 'Dejaría el margen por debajo del mínimo. Espera la respuesta del principal.',
    rejectedPill: 'Aprobación negada',
    rejectedBody: (note: string | null) =>
      `El principal no aprobó contratarla con ese margen.${note ? ` Nota: ${note}` : ''} Puedes contraofertar o rechazarla.`,
    requestedBy: (name: string | null) => (name ? `La pidió ${name}.` : 'La pidió un empleado.'),
    shortfall: (margin: string, minimum: string) => `Margen ${margin}; mínimo ${minimum}.`,
    /** The section of the principal on the load, above its offers. */
    sectionTitle: 'Aprobaciones de margen',
    sectionHint:
      'Aprueba para contratar esta oferta o niégala; la oferta sigue pendiente hasta entonces.',
    see: 'Decide en la sección Aprobaciones de margen.',
  },
  /** What an employee reads after accepting. */
  accepted: {
    contracted: 'Oferta aceptada: la carga quedó contratada.',
    waiting:
      'La oferta deja el margen por debajo del mínimo. Mandamos la solicitud al principal y la oferta sigue pendiente.',
  },
  errors: {
    notAllowed: 'No tienes permiso para responder ofertas.',
    notFound: 'No encontramos esa solicitud.',
    gone: 'La oferta ya no está disponible: alguien la respondió o la carga cambió.',
    answered: 'Esta solicitud ya tiene respuesta.',
    notApproved:
      'El principal no aprobó contratar esta oferta con ese margen. Puedes contraofertar o rechazarla.',
    belowMinimum:
      'La contraoferta deja el margen por debajo de tu mínimo. Pide al principal que la haga.',
    generic: 'No pudimos completar la acción. Inténtalo de nuevo.',
  },
  /** The notices (notifications.ts). */
  notices: {
    requestedTitle: 'Aprobación de margen pendiente',
    requestedBody: (who: string | null, route: string, amount: string) =>
      `${who ?? 'Un empleado'} quiere aceptar una oferta${amount} en la carga${route} y deja el margen por debajo del mínimo. Decide si se contrata.`,
    approvedTitle: 'Aprobaron tu solicitud',
    approvedBody: (route: string, note: string | null) =>
      `La oferta de la carga${route} se contrató.${note ? ` Nota: ${note}` : ''}`,
    rejectedTitle: 'No aprobaron tu solicitud',
    rejectedBody: (route: string, note: string | null) =>
      `La oferta de la carga${route} sigue pendiente.${note ? ` Nota: ${note}` : ''}`,
  },
} as const;
