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
      description: 'Ve el tablero. Las cifras de Finanzas solo salen si también ve Finanzas.',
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
    'trips.coverage': {
      label: 'Confirmar el seguro',
      description:
        'Revisa la póliza del cliente y confirma que cubre el viaje. Sin esa confirmación la unidad no sale.',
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
    'finance.view': {
      label: 'Ver Finanzas',
      description:
        'Ve ingresos, costos, márgenes, lo que se debe y lo que falta por cobrar, y descarga los archivos.',
    },
    'finance.record': {
      label: 'Registrar cobros y pagos',
      description: 'Registra lo que pagó un cliente y lo que se le envió a un transportista.',
    },
    'finance.expenses': {
      label: 'Editar gastos y presupuesto',
      description: 'Agrega, cambia y elimina gastos, costos fijos y presupuestos.',
    },
    'finance.authorize': {
      label: 'Autorizar pagos rápidos',
      description:
        'Aprueba o rechaza que se le pague a un transportista antes de que pague el cliente.',
    },
    'notifications.view': {
      label: 'Ver avisos',
      description: 'Ve sus avisos, solo de lo que puede ver.',
    },
  } satisfies Record<LogisticsPermission, { label: string; description: string }>,
  /** What only the principal does: it has no switch. */
  principalOnly:
    'Solo tú puedes administrar el equipo, invitar empleados y aprobar un margen por debajo del mínimo.',
  /** Shown while `finance.authorize` is ticked (M1b). */
  authorizeWarning:
    'Con "Autorizar pagos rápidos" esta persona compromete dinero de Fulmis sin preguntarte: el transportista cobra antes que el cliente pague y Fulmis asume el riesgo. También puede aprobar pagos que pasen el límite de exposición.',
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
  /** The bar and the screens of the tabs that have no block yet (L2). */
  nav: {
    area: 'Logística',
    soonBadge: 'Pronto',
    soonTitle: (tab: string) => `${tab}: próximamente`,
    soonDescription:
      'Esta pestaña se activa con una próxima entrega. Por ahora no hay nada que hacer aquí.',
    employeeHomeTitle: 'Tu tablero llegará pronto',
    employeeHomeDescription:
      'Las pantallas de tu equipo se activan por entregas. Cuando te toque, verás aquí lo que tu permiso te deja ver.',
    soonOnlyYou: 'Solo tú ves esta pestaña mientras se construye.',
  },
  /** An employee whose account has no tab open: nothing to show, nothing to guess. */
  noAccess: {
    title: 'Aún no tienes acceso',
    description:
      'Tu cuenta ya forma parte del equipo de Logística, pero todavía no tiene permisos. Pídele al responsable de Logística que te dé los que necesitas y vuelve a entrar.',
    inactiveTitle: 'Tu acceso está desactivado',
    inactiveDescription:
      'El responsable de Logística desactivó tu cuenta del equipo. Si crees que es un error, habla con él.',
  },
  /** Pestaña Equipo (L2): only the principal. */
  team: {
    title: 'Equipo',
    description:
      'Invita a tu equipo y decide qué ve y qué hace cada persona. Cada quien entra con su propia cuenta y su segundo factor.',
    invite: {
      title: 'Invitar a un empleado',
      description: 'Se crea un enlace de un solo uso. Compártelo con la persona; vence en 7 días.',
      nameLabel: 'Nombre (opcional)',
      nameHint: 'Solo para que reconozcas el enlace en la lista.',
      submit: 'Crear enlace de invitación',
      pending: 'Creando enlace…',
      another: 'Crear otro enlace',
      linkLabel: 'Enlace de invitación',
      validUntil: (date: string) => `Vence el ${date}`,
      onlyOnce: 'Se muestra una sola vez y solo sirve una vez.',
      copy: 'Copiar enlace',
      share: 'Compartir',
      copied: 'Enlace copiado',
      shareMessage: (link: string) =>
        `Te invito al equipo de Logística de Transport. Crea tu cuenta con este enlace: ${link}`,
    },
    pending: {
      title: 'Invitaciones pendientes',
      unnamed: 'Sin nombre',
      expires: 'Vence',
      revoke: 'Revocar',
      revokePending: 'Revocando…',
      revoked: 'Invitación revocada.',
      empty: 'No hay invitaciones pendientes.',
    },
    members: {
      title: 'Empleados',
      empty: 'Todavía no hay empleados. Invita al primero con un enlace.',
      columns: {
        name: 'Nombre',
        contact: 'Contacto',
        status: 'Estado',
        permissions: 'Ve',
        actions: 'Acciones',
      },
      unnamed: 'Sin nombre',
      active: 'Activo',
      inactive: 'Desactivado',
      noPermissions: 'Sin permisos',
      /** The tabs an employee opens, by name. */
      tabs: (names: readonly string[]) => names.join(', '),
      edit: 'Editar',
    },
    member: {
      back: 'Volver al equipo',
      permissionsTitle: 'Permisos',
      permissionsDescription:
        'Enciende las pestañas que esta persona ve y marca lo que puede hacer en cada una. Los cambios valen en cuanto los guardas.',
      /** The switch of one tab. */
      tabSwitch: (tab: string) => `Ve la pestaña ${tab}`,
      tabOff: 'No la ve ni puede entrar.',
      permissionsSubmit: 'Guardar permisos',
      permissionsPending: 'Guardando…',
      permissionsSaved: 'Permisos guardados.',
      tabGroups: 'Permisos por pestaña',
      limitsTitle: 'Límites',
      limitsDescription:
        'Cuánto puede mover esta persona la tarifa del transportista y el margen mínimo que debe respetar.',
      rateLimitLabel: 'Cambio máximo de tarifa (MXN)',
      rateLimitHint: '0 si no puede mover la tarifa.',
      minMarginLabel: 'Margen mínimo propio (MXN)',
      minMarginHint: 'Déjalo vacío para usar el margen mínimo general.',
      limitsSubmit: 'Guardar límites',
      limitsPending: 'Guardando…',
      limitsSaved: 'Límites guardados.',
      statusTitle: 'Acceso',
      deactivate: 'Desactivar',
      deactivateTitle: 'Desactivar a este empleado',
      deactivateDescription: (name: string) =>
        `${name} pierde todos sus permisos y se cierran sus sesiones ahora mismo. Podrás reactivarlo, sin permisos, cuando quieras.`,
      deactivateConfirm: 'Desactivar',
      deactivatePending: 'Desactivando…',
      deactivated: 'Empleado desactivado.',
      deactivatedNotice:
        'Esta cuenta está desactivada. Reactívala para darle permisos otra vez; volverá sin ninguno.',
      reactivate: 'Reactivar',
      reactivatePending: 'Reactivando…',
      reactivated: 'Empleado reactivado, sin permisos.',
      activity: 'Ver actividad',
      joined: (date: string) => `En el equipo desde el ${date}`,
      deactivatedOn: (date: string) => `Desactivado el ${date}`,
    },
  },
  /** (auth)/invitacion/[token] for the link of an employee (L2, L-D7). */
  employeeInvitation: {
    description: (inviter: string | null) =>
      inviter
        ? `${inviter} te invita al equipo de Logística. Crea tu cuenta: al entrar te pediremos configurar el segundo factor.`
        : 'Te invitan al equipo de Logística. Crea tu cuenta: al entrar te pediremos configurar el segundo factor.',
    joinDescription:
      'Tu cuenta está lista. Únete al equipo para empezar; después configurarás el segundo factor.',
    submit: 'Crear cuenta y unirme',
    pending: 'Creando cuenta…',
    checkEmail:
      'Te enviamos un enlace para confirmar tu correo. Al abrirlo volverás aquí para unirte al equipo.',
    join: 'Unirme al equipo',
    joinPending: 'Uniéndote…',
    wrongAccount:
      'Esta invitación es para una cuenta nueva de empleado de Logística. Cierra sesión para aceptarla con otra cuenta.',
  },
} as const;

/** Spanish message for the stable errors of the team RPCs (never the database text). */
export function logisticsTeamErrorText(
  message: string | null | undefined,
  detail?: string | null,
): string {
  const text = `${message ?? ''} ${detail ?? ''}`;
  const e = logisticsCopy.errors;
  if (text.includes('logistics_employee_inactive') || text.includes('not active')) {
    return e.employeeInactive;
  }
  if (text.includes('employee not found')) return e.employeeNotFound;
  if (text.includes('unknown logistics permission')) return e.unknownPermission;
  if (text.includes('already belongs to the team')) return e.alreadyOnTeam;
  if (text.includes('invalid or expired invitation')) return e.invalidInvitation;
  if (text.includes('only the principal')) return e.notAllowed;
  return e.generic;
}
