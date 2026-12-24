// "Mi empresa" of the Gerente (G4, D19), in the app and the web, and the
// invitation buttons the Coordinador sees in the fleet. Terms of §G.0:
// "Unidad de negocio" is a group; "camión" or "unidad" is the vehicle.

export const managerCompanyCopy = {
  title: 'Mi empresa',
  description:
    'Organiza tus unidades de negocio, coordinadores, camiones y operadores. Las bajas nunca dejan un viaje activo sin camión u operador.',
  managerOnly: 'Solo el Gerente administra la empresa.',
  columns: {
    name: 'Nombre',
    content: 'Contenido',
    actions: 'Acciones',
    kind: 'Tipo',
    invitee: 'Para',
    units: 'Unidades de negocio',
    expires: 'Vigencia',
  },
  sections: {
    businessUnits: 'Unidades de negocio',
    coordinators: 'Coordinadores',
    units: 'Camiones',
    operators: 'Operadores',
    invitations: 'Invitaciones pendientes',
  },
  businessUnits: {
    description:
      'Cada camión y operador pertenece a una unidad de negocio. Los coordinadores operan solo las suyas.',
    nameLabel: 'Nombre',
    /** Example shown in the empty name input (first row). */
    namePlaceholder: 'U.O 1 pago por viaje',
    /** Example for later rows: "U.O 2 pago por viaje". */
    namePlaceholderNumbered: (position: number) => `U.O ${position} pago por viaje`,
    detailPlaceholder: 'Ej. Rutas Monterrey ↔ Guadalajara, pago al cierre del viaje',
    create: 'Crear unidad de negocio',
    created: 'Unidad de negocio creada.',
    rename: 'Renombrar',
    renamed: 'Nombre guardado.',
    save: 'Guardar',
    cancel: 'Cancelar',
    archive: 'Archivar',
    archiveConfirmTitle: '¿Archivar la unidad de negocio?',
    archiveConfirmBody:
      'Sus coordinadores dejarán de verla. Solo se puede archivar si no tiene camiones, operadores, ofertas pendientes ni viajes abiertos.',
    archived: 'Unidad de negocio archivada.',
    counts: (units: number, operators: number, coordinators: number) =>
      `${units} ${units === 1 ? 'camión' : 'camiones'} · ${operators} ${
        operators === 1 ? 'operador' : 'operadores'
      } · ${coordinators} ${coordinators === 1 ? 'coordinador' : 'coordinadores'}`,
    viewTrips: 'Ver viajes',
  },
  /** Example values for the free-text fields of the company forms. */
  placeholders: {
    legalName: 'Ej. Transportes del Norte S.A. de C.V.',
    tradeName: 'Ej. Transportes del Norte',
    contactName: 'Ej. Juan Pérez García',
    comments: 'Ej. Atendemos cargas refrigeradas y contamos con seguro de carga',
    street: 'Ej. Av. Constitución 1234',
    neighborhood: 'Ej. Centro',
    city: 'Ej. Monterrey',
    reference: 'Ej. Entre calle Zaragoza y calle Juárez, portón azul',
  },
  /**
   * Flota (T1, D52): the trucks, the operators and the coordinators of the
   * company, in the web and the app. "Unidad de negocio" appears only here
   * and in Mi Empresa (D19-E2).
   */
  fleetSections: {
    units: 'Unidades',
    operators: 'Operadores',
    coordinators: 'Coordinadores',
    coordinatorsDescription: 'Quién coordina cada unidad de negocio de tu empresa.',
    /** A coordinator's units in the list: "Corredor Norte, Bajío". */
    coordinatorUnits: (names: readonly string[]) =>
      names.length === 0 ? 'Sin unidades de negocio asignadas' : names.join(', '),
    coordinatorsManagerOnly: 'Solo el Gerente ve y administra a los coordinadores.',
    /** The filter of Flota (it replaces the picker of the top bar). */
    filterLabel: 'Unidad de negocio',
    filterAll: 'Todas',
    /** The company registered no business unit: nothing to filter or to assign. */
    noBusinessUnits: 'Tu empresa todavía no registra unidades de negocio.',
    noBusinessUnitsHint:
      'Créalas en Mi Empresa para organizar tus camiones, operadores y coordinadores.',
    /** Inviting a coordinator needs a business unit for them to run. */
    coordinatorNeedsBusinessUnit:
      'Para invitar a un coordinador, primero registra una unidad de negocio en Mi Empresa.',
    goToCompany: 'Ir a Mi Empresa',
  },
  coordinators: {
    description: 'Invítalos por enlace y elige qué unidades de negocio operan.',
    empty: 'Aún no tienes coordinadores.',
    invite: 'Invitar coordinador',
    inviteUnitsLabel: 'Unidades de negocio que operará',
    inviteeLabel: 'Nombre (opcional)',
    unitsLabel: 'Unidades de negocio',
    noUnits: 'Sin unidades de negocio asignadas',
    editUnits: 'Cambiar unidades de negocio',
    saveUnits: 'Guardar unidades de negocio',
    unitsSaved: 'Unidades de negocio guardadas.',
    remove: 'Dar de baja',
    removeConfirmTitle: '¿Dar de baja al coordinador?',
    removeConfirmBody:
      'Perderá el acceso a la empresa al instante. Sus mensajes se conservan y se cancelan los enlaces que haya generado.',
    removed: 'Coordinador dado de baja.',
  },
  fleet: {
    move: 'Mover a…',
    moveLabel: 'Unidad de negocio',
    moveSubmit: 'Mover',
    moved: 'Movido de unidad de negocio.',
    archive: 'Dar de baja',
    archivedUnit: 'Camión dado de baja.',
    archivedOperator: 'Operador dado de baja.',
    open: 'Abrir',
    unitsEmpty: 'Sin camiones.',
    operatorsEmpty: 'Sin operadores.',
    noBusinessUnit: 'Sin unidad de negocio',
  },
  operators: {
    invite: 'Invitar operador',
    inviteTitle: 'Invitar operador',
    inviteDescription:
      'Genera un enlace de un solo uso. El operador crea su cuenta con su teléfono y una contraseña, y queda en la unidad de negocio que elijas.',
    inviteeLabel: 'Nombre del operador (opcional)',
    unitLabel: 'Unidad de negocio',
    resetAccess: 'Restablecer acceso',
    resetTitle: 'Restablecer acceso',
    resetDescription:
      'Si el operador olvidó su contraseña o cambió de teléfono, genera un enlace para que elija una nueva. Al usarlo se cierran sus sesiones.',
    resetShareMessage: (companyName: string, link: string) =>
      `${companyName}: abre este enlace desde tu teléfono para restablecer tu acceso a Transport: ${link}`,
  },
  invitationLink: {
    generate: 'Generar enlace',
    generating: 'Generando…',
    link: 'Enlace',
    share: 'Compartir enlace',
    copy: 'Copiar enlace',
    copied: 'Enlace copiado.',
    validUntil: (date: string) => `Vence el ${date}`,
    // A link for an existing operator replaces their previous one (create_invitation
    // revokes it); a coordinator or new-operator link does not.
    onlyOnceReplaces:
      'Por seguridad el enlace solo se muestra ahora. Si lo pierdes, genera otro: el anterior deja de servir.',
    onlyOnce:
      'Por seguridad el enlace solo se muestra ahora. Si lo pierdes, genera otro; el anterior sigue sirviendo hasta que venza o se cancele en "Invitaciones pendientes".',
    coordinatorShareMessage: (companyName: string, link: string) =>
      `${companyName} te invita a unirte como coordinador en Transport. Abre este enlace para crear tu cuenta: ${link}`,
    operatorShareMessage: (companyName: string, link: string) =>
      `${companyName} te invita a unirte como operador en Transport. Abre este enlace desde tu teléfono: ${link}`,
  },
  invitations: {
    description: 'Enlaces que todavía no se usan. Cancélalos si ya no deben servir.',
    empty: 'No hay invitaciones pendientes.',
    kind: {
      coordinator: 'Coordinador',
      operator: 'Operador',
      operator_access_reset: 'Restablecer acceso',
      // Never in a company's list (it belongs to none); the type asks for it.
      logistics_employee: 'Empleado de Logística',
      client_company: 'Cliente',
      carrier_company: 'Transportista',
      client_employee: 'Empleado',
    },
    invitee: (name: string | null) => name ?? 'Sin nombre',
    revoke: 'Cancelar',
    revoked: 'Invitación cancelada.',
  },
} as const;

/** Errors of the "Mi empresa" RPCs (supabase/migrations/…_manager_company.sql). */
export const managerCompanyErrorCopy = {
  managerOnly: 'Solo el Gerente puede hacer este cambio.',
  nameLength: 'El nombre debe tener entre 1 y 80 caracteres.',
  nameTaken: 'Ya tienes una unidad de negocio con ese nombre.',
  businessUnitNotFound: 'No encontramos esa unidad de negocio.',
  businessUnitArchived: 'Esa unidad de negocio está archivada.',
  onlyBusinessUnit: 'Tu empresa necesita al menos una unidad de negocio activa.',
  businessUnitNotEmpty: 'Primero mueve o da de baja sus camiones y operadores.',
  businessUnitOpenWork: 'Tiene ofertas pendientes o viajes abiertos. Archívala cuando terminen.',
  unitsRequired: 'Elige al menos una unidad de negocio.',
  coordinatorNotFound: 'No encontramos a ese coordinador.',
  cannotRemoveSelf: 'No puedes darte de baja a ti mismo.',
  onlyCoordinators:
    'Solo se da de baja a coordinadores. A un operador se le da de baja en su ficha.',
  notFound: 'No encontramos ese camión u operador.',
  archived: 'Ya está dado de baja.',
  committed:
    'No se puede mover: está en un viaje, comprometido para uno o propuesto en una oferta pendiente.',
  pendingRelease:
    'La unidad está pendiente de liberar. Libérala antes de moverla de unidad de negocio.',
  operatorHasNoAccount: 'El operador todavía no tiene cuenta. Envíale una invitación.',
  generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
} as const;
