// Spanish copy of the client's web in "Fulmis" (V3, docs/plan-fulmis.md §2):
// the dashboard of the start page, the tables of the lists and the pieces of
// the detail pages that are new. The rest of the client's text stays where it
// was (loads.ts, client-trips.ts, freight.ts).
//
// The client no longer negotiates with carriers. The final flow is: the client
// creates the load, Logística quotes it, the client accepts, Logística offers
// it to carriers, the carriers bid, Logística negotiates, the coordinator
// assigns and the client follows the trip.

const plural = (count: number, one: string, many: string) =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** The start page of the client: a dashboard (§1.5). */
export const clientHomeCopy = {
  title: 'Inicio',
  /** What the row of indicators is, for a screen reader. */
  summary: 'Resumen',
  kpis: {
    quotes: 'Cotizaciones por aceptar',
    quotesHint: (loads: number) =>
      loads === 0 ? 'Ninguna espera tu respuesta' : `En ${plural(loads, 'carga', 'cargas')}`,
    published: 'Cargas en proceso',
    publishedHint: (total: number, waiting: number) => {
      if (total === 0) return 'Ninguna en proceso';
      if (waiting === 0) return 'Logística las está atendiendo';
      return `${plural(waiting, 'espera', 'esperan')} la cotización de Logística`;
    },
    trips: 'Viajes en curso',
    tripsHint: (toConfirm: number) =>
      toConfirm === 0
        ? 'Ninguno por confirmar'
        : `${plural(toConfirm, 'entrega', 'entregas')} por confirmar`,
    balance: 'Saldo por pagar',
    balanceOverdue: (amount: string) => `Vencido: ${amount}`,
    balanceClear: 'Nada vencido',
  },
  attention: {
    title: 'Requiere tu atención',
    empty: 'Nada espera tu respuesta.',
    emptyHelp: 'Aquí aparecen las cotizaciones por aceptar y las entregas por confirmar.',
    more: (count: number) => `Y ${plural(count, 'pendiente más', 'pendientes más')}.`,
    quote: {
      tag: 'Cotización lista',
      detail: (amount: string) =>
        `Logística cotizó tu carga en ${amount}. Acéptala para que la pongan en marcha.`,
      action: 'Revisar cotización',
    },
    delivery: {
      tag: 'Por confirmar',
      detail: 'El operador marcó la entrega. Confírmala para cerrar el viaje.',
      action: 'Confirmar entrega',
    },
    overdue: {
      tag: 'Vencido',
      detail: (amount: string, date: string) => `${amount} por pagar desde el ${date}`,
      action: 'Ver cartera',
    },
    draft: {
      tag: 'Borrador',
      detail: 'Todavía no la envías.',
      action: 'Revisar y enviar',
    },
  },
  activeLoads: {
    title: 'Cargas activas',
    seeAll: 'Ver todas',
    empty: 'No tienes cargas activas.',
    emptyHelp: 'Registra una carga y aquí verás su estado y su cotización.',
  },
  currentTrip: {
    title: 'Viaje en curso',
    none: 'Ningún viaje en camino.',
    noneHelp: 'Cuando aceptes la cotización y se asigne el transporte, aquí verás el avance.',
    open: 'Ver viaje',
    seeAll: 'Ver viajes',
  },
  portfolio: {
    title: 'Cartera',
    open: 'Ver cartera',
  },
} as const;

/** The four steps of a trip as the client follows it (§1.5 "avance por pasos"). */
export const tripProgressCopy = {
  label: 'Avance del viaje',
  steps: {
    assignment: 'Asignación',
    pickup: 'Recolección',
    transit: 'En tránsito',
    delivery: 'Entrega',
  },
} as const;

/** The tables and the details of the client's loads and trips. */
export const clientListsCopy = {
  loads: {
    emptyHelp: 'Registra tu primera carga y aquí seguirás su precio y su viaje.',
    emptyFiltered: 'No hay cargas con este estado.',
    seeAll: 'Ver todas',
    price: 'Cotización',
  },
  trips: {
    emptyHelp: 'Cuando aceptes la cotización y se asigne el transporte, el viaje aparece aquí.',
  },
  load: {
    details: 'Detalles de la carga',
  },
  trip: {
    assignment: 'Asignación',
  },
  loadForm: {
    /** The index of the form's steps, beside it. */
    steps: 'Pasos',
  },
} as const;

/** The final flow as the client sees it: Logística quotes, the client accepts, the client follows. */
export const clientFlowCopy = {
  title: 'Cómo funciona',
  steps: {
    create: 'Registras tu carga',
    quote: 'Logística te envía la cotización',
    accept: 'Aceptas la cotización',
    assign: 'Logística asigna el transporte',
    follow: 'Sigues tu viaje hasta la entrega',
  },
  quote: {
    title: 'Cotización de Logística',
    waiting: 'Logística está preparando tu cotización.',
    ready: (amount: string) => `Logística cotizó tu carga en ${amount}.`,
    accept: 'Aceptar cotización',
    accepted: 'Aceptaste la cotización. Logística se encarga del transporte.',
    noPermission: 'No tienes permiso para aceptar cotizaciones.',
  },
  follow: {
    title: 'Sigue tu viaje',
    help: 'Logística asigna al transportista; tú ves aquí el avance hasta la entrega.',
    open: 'Seguir viaje',
  },
} as const;
