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
    urgent: 'Solo cotización urgente',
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
