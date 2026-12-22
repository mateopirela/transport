// The client's notices of its trip (N6, N-D6): the only steps it is told of.
// Postgres decides which ones (client_notice_allowed).
export const clientNoticesCopy = {
  trip: {
    assigned: {
      title: 'Unidad y operador asignados',
      body: (route: string) => `Ya puedes ver quién lleva tu carga${route}.`,
    },
    departed: {
      title: 'La unidad va a recoger tu carga',
      body: (route: string) => `El operador ya salió hacia la recolección del viaje${route}.`,
    },
    unloading_finished: {
      title: 'Entrega completada',
      body: (route: string) => `Terminó la descarga del viaje${route}. Confirma la entrega.`,
    },
    cancelled: {
      title: 'Viaje cancelado',
      body: (route: string) => `Se canceló el viaje${route}. Ábrelo para ver el motivo.`,
    },
  },
} as const;
