// Spanish copy of the web of wave W (W3, docs/plan-ola-w.md): the texts W1
// and W2 did not leave in identity.ts and brokered.ts. In a file of its own so
// the web (W3) and the app (W4) do not edit the same files in parallel.
import { PLATFORM_NAME } from './brokered';

export const waveWWebCopy = {
  /** The switch of /admin/ajustes (D15-E4). */
  phoneSetting: {
    section: 'Teléfono',
    current: 'Ahora',
    turnOn: 'Prender',
    turnOff: 'Apagar',
    onTitle: '¿Pedir el código por SMS a todas las cuentas?',
    offTitle: '¿Dejar de pedir el código por SMS?',
    offBody:
      'Las cuentas entran sin confirmar su teléfono. Antes de apagarlo, prende "Confirm email" en Supabase para que se siga confirmando el correo.',
    onDone: 'Desde ahora cada cuenta confirma su teléfono al entrar.',
    offDone: 'Las cuentas ya no confirman su teléfono al entrar.',
  },
  /** Reading the QR of the INE in the browser (D16-E4). */
  ineQr: {
    photoLabel: 'Foto del reverso de la INE (opcional)',
    ready: 'Leímos el QR. Se guarda al subir el documento.',
    invalidImage: 'No pudimos abrir la foto. Usa una imagen JPG o PNG.',
    private: 'La foto se lee en tu navegador y no se sube.',
  },
  /** Admin → Usuarios: the role of Logística (D39-E1). */
  logisticsRole: {
    give: 'Dar rol de Logística',
    take: 'Quitar rol de Logística',
    giveTitle: (name: string) => `¿Dar el rol de Logística a ${name}?`,
    giveBody:
      'Verá las cargas que envían los clientes con sus precios, las cotizará y responderá las ofertas. Al entrar se le pide un segundo factor. Queda en la auditoría.',
    takeTitle: (name: string) => `¿Quitar el rol de Logística a ${name}?`,
    takeBody:
      'Vuelve a su rol anterior y deja de ver las cargas de los clientes. Queda en la auditoría.',
    unnamed: 'esta cuenta',
    errors: {
      hasCompany: 'La cuenta tiene empresa o es de un operador. Logística usa una cuenta aparte.',
      notAllowed: 'Ese tipo de cuenta no puede ser de Logística.',
      generic: 'No pudimos cambiar el rol. Inténtalo de nuevo.',
    },
  },
  /** The area of Logística (D39-E1). */
  logistics: {
    nav: { trips: 'Viajes' },
    filters: { label: 'Etapa', all: 'Todas' },
    emptyStage: 'No hay cargas en esta etapa.',
    seeAll: 'Ver todas',
    back: 'Volver a las cargas',
    load: {
      title: 'Datos de la carga',
      origin: 'Origen',
      destination: 'Destino',
      delivery: 'Entrega',
    },
    offeredUnit: 'Unidad',
    trip: {
      title: 'Viaje',
      carrier: 'Transportista',
      estimatedEnd: 'Fin estimado de descarga',
      delivered: 'Entregado',
    },
    trips: {
      title: 'Viajes',
      description: 'Los viajes de las cargas de los clientes, con su estado.',
      empty: 'Todavía no hay viajes.',
      emptyHelp: 'Cuando aceptas la oferta de un transportista, su viaje aparece aquí.',
      open: 'Abrir carga',
    },
  },
  /** The client's loads and trips, without direct publishing (D39-E1). */
  clientLoads: {
    quotedAt: 'Cotizada',
    /** The first indicator of the start page when no carrier's offer waits. */
    quotesKpi: 'Precios por aceptar',
    quotesHint: (waiting: number) =>
      waiting === 0
        ? 'Nada por cotizar'
        : waiting === 1
          ? '1 carga espera su precio'
          : `${waiting} cargas esperan su precio`,
    activeHelp: 'Envía una carga y aquí verás su cotización y su estado.',
    tripsHelp: `Cuando ${PLATFORM_NAME} asigna un transportista a tu carga, el viaje aparece aquí con su avance.`,
    noTrips: 'No tienes viajes activos.',
  },
} as const;
