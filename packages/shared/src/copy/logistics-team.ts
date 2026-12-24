export const logisticsTeamCopy = {
  permissionsEditor: {
    title: "Permisos del empleado",
    description:
      "Elige a qué pestañas y funciones de Logística puede acceder esta persona. Los cambios se aplican de inmediato.",
    currentPermissions: "Permisos actuales",
    noPermissions: "Este empleado no tiene permisos asignados.",
    ownerNote:
      "El dueño de Logística siempre tiene todos los permisos y no se pueden modificar.",
    save: "Guardar permisos",
    saving: "Guardando…",
    saved: "Permisos actualizados.",
    selectAll: "Seleccionar todo",
    clearAll: "Quitar todo",
    dependencyHint:
      "Registrar o exportar requiere también poder ver. Lo activamos por ti.",
    selfEditBlocked: "No puedes cambiar tus propios permisos.",
    countSelected: (count: number) =>
      count === 1 ? "1 permiso concedido" : `${count} permisos concedidos`,
  },
  groups: {
    finance: "Finanzas",
    directory: "Directorio",
    verification: "Verificación",
    loads: "Cargas",
    trips: "Viajes",
    team: "Equipo",
    settings: "Ajustes",
  },
  permissions: {
    finance_view: {
      label: "Ver finanzas",
      description:
        "Consultar cobros, pagos, saldos pendientes, presupuestos y UAFIR.",
    },
    finance_register: {
      label: "Registrar cobros y pagos",
      description:
        "Registrar movimientos, reversos y presupuestos. Requiere ver finanzas.",
    },
    finance_export: {
      label: "Exportar finanzas",
      description:
        "Descargar el reporte en XLSX o CSV (compatible con Google Sheets). Requiere ver finanzas.",
    },
    directory: {
      label: "Directorio",
      description: "Consultar clientes y transportistas.",
    },
    verification: {
      label: "Verificación",
      description: "Revisar y resolver verificaciones de documentos y perfiles.",
    },
    loads: {
      label: "Cargas",
      description: "Ver, cotizar, negociar y publicar cargas.",
    },
    trips: {
      label: "Viajes",
      description: "Dar seguimiento a viajes, asignaciones y entregas.",
    },
    team: {
      label: "Equipo",
      description: "Consultar y administrar al equipo de Logística.",
    },
    settings: {
      label: "Ajustes",
      description: "Ver los ajustes de Logística.",
    },
  } as Record<string, { label: string; description: string }>,
  templates: {
    title: "Plantillas rápidas",
    description:
      "Aplica un conjunto de permisos según el rol y ajústalo después si hace falta.",
    apply: "Aplicar plantilla",
    roles: {
      manager: "Gerente",
      coordinator: "Coordinador",
      operator: "Operador",
      finance: "Finanzas",
      none: "Sin permisos",
    } as Record<string, string>,
  },
  tabs: {
    finance: "Finanzas",
    directory: "Directorio",
    verification: "Verificación",
    loads: "Cargas",
    trips: "Viajes",
    team: "Equipo",
    settings: "Ajustes",
  },
  denied: {
    title: "Acceso denegado",
    page: "No tienes permiso para ver esta sección de Logística.",
    action: "No tienes permiso para realizar esta acción.",
    export: "No tienes permiso para exportar esta información.",
    contactOwner:
      "Si necesitas acceso, pídeselo al dueño de Logística.",
    backToStart: "Volver al inicio de Logística",
  },
  errors: {
    invalidKey: "Se envió un permiso desconocido. Recarga la página e inténtalo de nuevo.",
    employeeNotFound: "No encontramos al empleado.",
    saveFailed: "No pudimos guardar los permisos. Inténtalo de nuevo.",
    notAuthorized: "No tienes permiso para cambiar permisos.",
  },
} as const;

export type LogisticsTeamCopy = typeof logisticsTeamCopy;