// Spanish copy of the team of Logística (L1, ola L). One file for the whole
// wave (docs/plan-logistica.md §0.1) so the blocks do not collide.
import type { LogisticsPermission, LogisticsTab } from '../logistics-permissions';

export const logisticsCopy = {
  /** The seven tabs of /logistica, and no other (L-D1). */
  tabs: {
    home: 'Inicio',
    loads: 'Cargas',
    trips: 'Viajes',
    directory: 'Directorio',
    finance: 'Finanzas',
    team: 'Equipo',
    notifications: 'Notificaciones',
  } satisfies Record<LogisticsTab, string>,
  /** What the principal reads when he gives a permission: its name and what it allows. */
  permissions: {
    'home.view': {
      label: 'Ver el inicio',
      description: 'Ve el tablero, sin los mosaicos de finanzas.',
    },
    'loads.view': {
      label: 'Ver cargas',
      description: 'Ve las cargas, las cotizaciones, las ofertas y los camiones disponibles.',
    },
    'loads.quote': {
      label: 'Cotizar',
      description: 'Pone y actualiza el precio al cliente.',
    },
    'loads.edit_rate': {
      label: 'Modificar la tarifa',
      description: 'Cambia la tarifa del transportista, hasta el límite que le pongas.',
    },
    'loads.publish': { label: 'Publicar', description: 'Publica la carga a los transportistas.' },
    'offers.respond': {
      label: 'Responder ofertas',
      description: 'Acepta, rechaza o contraoferta, respetando el margen mínimo.',
    },
    'loads.cancel': { label: 'Cancelar cargas', description: 'Cancela una carga, con motivo.' },
    'loads.assign': {
      label: 'Asignar responsable',
      description: 'Elige quién se encarga de cada carga.',
    },
    'margin.view': {
      label: 'Ver el margen',
      description: 'Ve el margen como un dato. Apagado por defecto.',
    },
    'trips.view': {
      label: 'Ver viajes',
      description:
        'Ve los viajes, el mapa, los eventos, las evidencias, los documentos y las incidencias.',
    },
    'trips.cancel': {
      label: 'Cancelar viajes',
      description: 'Cancela un viaje antes de que esté en tránsito.',
    },
    'trips.chats': {
      label: 'Supervisar chats',
      description: 'Lee el chat del viaje contratado e interviene en las incidencias.',
    },
    'directory.view': {
      label: 'Ver el directorio',
      description: 'Ve las empresas y sus fichas.',
    },
    'directory.verify': {
      label: 'Verificar empresas',
      description: 'Aprueba, rechaza o pide corregir los documentos.',
    },
    'directory.invite': {
      label: 'Invitar empresas',
      description: 'Invita a clientes y transportistas.',
    },
    'notifications.view': {
      label: 'Ver avisos',
      description: 'Ve sus avisos, solo de lo que puede ver.',
    },
  } satisfies Record<LogisticsPermission, { label: string; description: string }>,
  /** What only the principal does: it has no switch. */
  principalOnly:
    'Solo tú puedes administrar el equipo, invitar empleados, ver Finanzas, autorizar pagos y aprobar un margen por debajo del mínimo.',
  /** Spanish message for the stable errors of the team RPCs. */
  errors: {
    notAllowed: 'Solo el responsable de Logística puede administrar el equipo.',
    employeeNotFound: 'No encontramos a ese empleado.',
    employeeInactive: 'Ese empleado está desactivado. Actívalo para cambiar sus permisos.',
    unknownPermission: 'Ese permiso no existe.',
    invalidInvitation: 'Este enlace ya no sirve. Pide uno nuevo.',
    alreadyOnTeam: 'Esta cuenta ya forma parte del equipo.',
    generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
  },
} as const;
