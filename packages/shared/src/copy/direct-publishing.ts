// Spanish copy of the switch of loads.direct_publishing in /admin/ajustes (X3,
// D39-E1). Before X3 the setting was changed only by RPC.

/** Admin → Ajustes: whether the clients publish their loads directly. */
export const directPublishingCopy = {
  section: 'Publicación directa',
  description:
    'Apagado, como viene, toda carga de un cliente llega a Logística, que le pone precio y la publica a los transportistas. Prendido, el cliente publica su carga directo a los transportistas y recibe sus ofertas.',
  current: 'Ahora',
  on: 'Prendida',
  off: 'Apagada',
  turnOn: 'Prender',
  turnOff: 'Apagar',
  onTitle: '¿Dejar que los clientes publiquen directo?',
  onBody:
    'Cada cliente publica su carga a los transportistas y recibe las ofertas sin pasar por Logística. Logística (JP) ya no le pone precio a cada carga, solo a las que el cliente decida enviarle. Las cargas que ya están con Logística siguen igual. El cambio queda en la auditoría.',
  offTitle: '¿Mandar otra vez toda carga a Logística?',
  offBody:
    'Los clientes ya no publican directo: cada carga nueva llega a Logística para que le ponga precio. Las cargas que ya se publicaron siguen su curso. El cambio queda en la auditoría.',
  onDone: 'Listo. Desde ahora los clientes publican sus cargas directo.',
  offDone: 'Listo. Desde ahora toda carga nueva pasa por Logística.',
} as const;
