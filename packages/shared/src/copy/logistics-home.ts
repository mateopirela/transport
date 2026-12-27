// Spanish copy of Inicio de Logística (L12, ola L): the board with its counts,
// the urgent loads and the month's figures. Its own file so it does not collide
// with the other blocks of the wave.
import type { LogisticsHomeTileKey } from '../logistics-home';

export const logisticsHomeCopy = {
  title: 'Inicio',
  description: 'Lo que pide tu atención hoy: cargas, viajes e incidencias.',
  openLoads: 'Ir a Cargas',
  sections: {
    loads: 'Cargas',
    trips: 'Viajes',
    payments: 'Pagos',
    finance: 'Finanzas del mes',
  },
  tiles: {
    toQuote: { label: 'Por cotizar', hint: 'Cargas nuevas o con cotización rechazada' },
    quotesWaiting: { label: 'Esperan al cliente', hint: 'Cotizaciones sin respuesta' },
    pendingOffers: { label: 'Ofertas pendientes', hint: 'Ofertas de transportistas sin responder' },
    activeTrips: { label: 'Viajes activos', hint: 'Viajes que no han cerrado' },
    openIncidents: { label: 'Incidencias abiertas', hint: 'Sin resolver' },
    pendingPayments: {
      label: 'Pagos por autorizar',
      hint: 'Solicitudes de pago rápido sin decidir',
    },
    revenue: { label: 'Ingresos del mes', hint: 'Lo facturado a clientes por viajes entregados' },
    margin: { label: 'Margen del mes', hint: 'Ingresos menos costos directos' },
  } satisfies Record<LogisticsHomeTileKey, { label: string; hint: string }>,
  delayedHint: (count: number) =>
    count === 1 ? '1 viaje va con retraso' : `${count} viajes van con retraso`,
  marginHint: (percent: string) => `${percent} de los ingresos`,
  /** Q5: the quotes the clients asked for as urgent, whenever the pickup is. */
  urgentQuotes: {
    title: 'Cotizaciones urgentes',
    count: (n: number) => (n === 1 ? '1 solicitud' : `${n} solicitudes`),
    tag: 'Urgente',
    action: 'Abrir carga',
    detail: (shipper: string, asked: string, pickup: string) =>
      `${shipper} · Pedida ${asked} · Recolección ${pickup}`,
    more: (n: number) => (n === 1 ? 'Hay 1 solicitud más.' : `Hay ${n} solicitudes más.`),
    seeAll: 'Ver todas',
  },
  urgent: {
    title: 'Cargas urgentes',
    count: (n: number) => (n === 1 ? '1 carga' : `${n} cargas`),
    tagSoon: 'Urgente',
    tagLate: 'Atrasada',
    action: 'Abrir carga',
    detail: (shipper: string, pickup: string) => `${shipper} · Recolección ${pickup}`,
    offers: (n: number) => (n === 1 ? '1 oferta pendiente' : `${n} ofertas pendientes`),
    quoteStatus: {
      requested: 'Por cotizar',
      quoted: 'Espera al cliente',
      approved: 'Cotización aceptada',
      rejected: 'Cotización rechazada',
    },
    more: (n: number) => (n === 1 ? 'Hay 1 carga urgente más.' : `Hay ${n} cargas urgentes más.`),
    seeAll: 'Ver en Cargas',
    emptyTitle: 'No hay cargas urgentes',
    emptyBody: 'Ninguna carga sin transportista se recoge en las próximas 48 horas.',
  },
  empty: {
    title: 'Tu tablero no tiene nada que mostrar',
    description:
      'Tu permiso de inicio abre el tablero, pero no el de cargas ni el de viajes. Pídele a quien administra el equipo que te dé acceso a lo que necesitas ver.',
  },
  unavailable: 'No pudimos leer el tablero. Recarga la página en un momento.',
} as const;
