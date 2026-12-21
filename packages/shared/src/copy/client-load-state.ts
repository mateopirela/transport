// The names of the states a client sees on its loads and trips (N4, N-D5).
// The internal ones (catalogs.ts) are for the carriers, Logística and the admin.
import type { ClientLoadState } from '../client-load-state';

export const clientLoadStateLabels: Record<ClientLoadState, string> = {
  draft: 'Borrador',
  requested: 'Enviada a Logística',
  quoted: 'Esperando aprobación de cotización',
  searching: 'Buscando transportista',
  assigned: 'Transportista asignado',
  in_transit: 'En viaje',
  delivered: 'Entregada',
  cancelled: 'Cancelada',
  rejected: 'Precio rechazado',
  expired: 'Vencida',
};
