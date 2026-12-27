// Spanish copy of the carrier onboarding and fleet screens (B18): company
// documents, units, operators and invitations, usual routes and availability.
import type { VehicleReadiness } from '../fleet';

export const vehicleReadinessLabels: Record<VehicleReadiness, string> = {
  pending_release: 'No disponible: pendiente de liberar',
  expired_documents: 'No disponible: documentos vencidos',
  missing_documents: 'No disponible: documentos sin aprobar',
  unset: 'Sin disponibilidad registrada',
  scheduled: 'Disponible próximamente',
  available: 'Disponible',
};

export const fleetCopy = {
  loadFailed: 'No pudimos cargar la información. Revisa tu conexión e inténtalo de nuevo.',
  onboarding: {
    title: 'Alta de tu empresa',
    subtitle: 'Completa estos pasos para empezar a recibir cargas.',
    companyDocuments: 'Documentos de la empresa',
    units: 'Unidades',
    operators: 'Operadores',
    routes: 'Rutas habituales',
    documentsProgress: (approved: number, required: number) =>
      `${approved} de ${required} aprobados`,
    count: (n: number) => (n === 1 ? '1 registrada' : `${n} registradas`),
    operatorsCount: (n: number) => (n === 1 ? '1 registrado' : `${n} registrados`),
    pending: 'Pendiente',
    open: 'Abrir',
  },
  documents: {
    title: 'Documentos',
    companyTitle: 'Documentos de la empresa',
    subtitle: 'Toma una foto o elige un PDF. Los revisamos y te avisamos si hay que corregir algo.',
    /** A coordinator sees the company's documents but only the manager sends them (G1a.2). */
    readOnlySubtitle: 'Solo el gerente sube los documentos de la empresa. Aquí ves su estado.',
    required: 'Obligatorio',
    optional: 'Opcional',
    rejectionReason: (reason: string) => `Motivo del rechazo: ${reason}`,
    correctionReason: (reason: string) => `Qué corregir: ${reason}`,
    validUntil: (date: string) => `Vigente hasta el ${date}`,
    expiresOnLabel: 'Fecha de vencimiento (AAAA-MM-DD)',
    expiresOnHint: 'La que aparece en el documento.',
    takePhoto: 'Tomar foto',
    choosePhoto: 'Elegir foto',
    chooseFile: 'Elegir PDF',
    uploading: 'Subiendo…',
    uploaded: 'Documento enviado. Lo revisaremos pronto.',
    cameraDenied: 'Permite el acceso a la cámara en los ajustes del teléfono para tomar la foto.',
    expiryRequired: 'Escribe la fecha de vencimiento antes de subir el documento.',
    empty: 'No hay documentos que subir.',
  },
  /** Business unit of a unit or an operator (G1a.2). */
  businessUnit: (name: string) => `Unidad de negocio: ${name}`,
  units: {
    title: 'Unidades',
    add: 'Agregar unidad',
    empty: 'Aún no registras unidades. Agrega tus tractocamiones, camiones y remolques.',
    newTitle: 'Nueva unidad',
    editTitle: 'Unidad',
    truckLabel: 'Tipo de camión',
    plateLabel: 'Placas',
    fleetNumberLabel: 'Número económico (opcional)',
    modelYearLabel: 'Año del modelo (opcional)',
    unitTypeLabel: 'Tipo de unidad',
    lengthLabel: 'Tamaño',
    lengthOption: (feet: number) => `${feet} pies`,
    lengthOther: 'Otra medida',
    lengthOtherLabel: 'Tamaño en pies',
    lengthHint: 'Si es full, el de cada remolque.',
    capacityTonsLabel: 'Capacidad máxima de carga (toneladas)',
    capacityHint: 'Solo lo que carga, sin el peso del camión.',
    doubleTrailerLabel: 'Sencillo o full',
    /** A trip names one unit, so a tractor's axles are those it travels with. */
    tractorHint:
      'Responde con el remolque que jala: los ejes de los dos juntos deciden las casetas del viaje.',
    single: 'Sencillo (un remolque)',
    double: 'Full (dos remolques)',
    axlesLabel: 'Ejes totales',
    axlesHint:
      'En los ejes, el paréntesis separa los del camión y los del remolque. El peso es el bruto máximo de referencia de la NOM-012 para caminos ET y A: camión, remolque y carga juntos.',
    axlesOther: 'Otra configuración',
    axlesOtherLabel: 'Número de ejes totales',
    /** What the carrier declares (N-D2): ticked is yes; not ticked is no once the unit is saved. */
    equipmentLabel: 'Equipo de la unidad',
    cameraLabel: 'Cuenta con cámara',
    gpsLabel: 'Cuenta con GPS',
    equipmentHint:
      'Marca lo que tenga la unidad. Al guardar, lo que no marques queda registrado como que no lo tiene, y así lo ve el cliente.',
    capacityM3Label: 'Volumen (m³, opcional)',
    featuresLabel: 'Características',
    /** The real dimensions of the unit, for its truck route (X6). */
    measures: {
      title: 'Medidas reales (opcional)',
      hint: 'Con ellas, la ruta para camión considera los puentes bajos y las restricciones de tamaño y peso. Escribe las de la unidad como circula, con su remolque. Lo que dejes vacío usa lo típico de su tipo.',
      height: 'Alto (m)',
      width: 'Ancho (m)',
      length: 'Largo (m)',
      tare: 'Peso vacío (kg)',
      maxGross: 'Peso bruto máximo (kg)',
    },
    save: 'Guardar unidad',
    saved: 'Unidad guardada.',
    archive: 'Dar de baja la unidad',
    archiveConfirmTitle: '¿Dar de baja la unidad?',
    archiveConfirmBody: 'Dejará de aparecer en tu flota y en las recomendaciones.',
    cancel: 'Cancelar',
    documentsTitle: 'Documentos de la unidad',
    saveFirst: 'Guarda la unidad para subir sus documentos y registrar su disponibilidad.',
    plateTaken: 'Ya tienes una unidad activa con estas placas.',
  },
  availability: {
    title: 'Disponibilidad',
    subtitle: 'Dónde y desde cuándo queda libre la unidad.',
    current: (city: string, state: string, when: string) => `${city}, ${state} · desde ${when}`,
    none: 'La unidad no tiene disponibilidad registrada.',
    blocked:
      'La unidad no puede viajar: tiene documentos obligatorios vencidos o sin aprobar. Cuando estén aprobados y vigentes podrás marcarla como disponible.',
    cityLabel: 'Ciudad',
    dateLabel: 'Fecha (AAAA-MM-DD)',
    timeLabel: 'Hora (HH:MM)',
    save: 'Guardar disponibilidad',
    clear: 'Marcar como no disponible',
    saved: 'Disponibilidad guardada.',
  },
  operators: {
    title: 'Operadores',
    add: 'Agregar operador',
    empty: 'Aún no registras operadores. Agrégalos e invítalos a la app.',
    newTitle: 'Nuevo operador',
    editTitle: 'Operador',
    fullNameLabel: 'Nombre completo',
    emailLabel: 'Correo electrónico (opcional)',
    phoneLabel: 'Teléfono (opcional)',
    licenseNumberLabel: 'Número de licencia (opcional)',
    licenseTypeLabel: 'Tipo de licencia',
    licenseExpiresOnLabel: 'Vencimiento de la licencia (AAAA-MM-DD, opcional)',
    save: 'Guardar operador',
    saved: 'Operador guardado.',
    archive: 'Dar de baja al operador',
    archiveConfirmTitle: '¿Dar de baja al operador?',
    archiveConfirmBody: 'Perderá el acceso a la app y se le quitará la unidad asignada.',
    linked: 'Ya usa la app',
    invited: (date: string) => `Invitación vigente hasta el ${date}`,
    notInvited: 'Sin invitación',
    documentsTitle: 'Documentos del operador',
    /** The truck the operator usually drives (vehicles.current_operator_id, Q2). */
    truck: {
      label: 'Camión',
      current: (trucks: readonly string[]) =>
        trucks.length === 0
          ? 'Sin camión asignado'
          : `${trucks.length === 1 ? 'Camión' : 'Camiones'}: ${trucks.join(', ')}`,
      assign: 'Asignar camión',
      change: 'Cambiar camión',
      title: (operator: string) => `Camión de ${operator}`,
      description:
        'Es el camión que maneja normalmente. Los viajes que ya tienen camión y operador no cambian.',
      choose: 'Elige un camión',
      /** The option that takes the truck away. */
      none: 'Sin camión',
      option: (truck: string, holder: string | null) =>
        holder ? `${truck} (lo maneja ${holder})` : truck,
      empty: 'Todavía no hay camiones que asignarle.',
      anotherOperator: 'otro operador',
      /** The chosen truck is another operator's: said before saving. */
      replaceWarning: (truck: string, holder: string) =>
        `${truck} lo maneja hoy ${holder}. Si lo cambias, ${holder} se queda sin este camión.`,
      replaceConfirm: (holder: string) => `Sí, quitárselo a ${holder}`,
      /** What the operator stops driving with the change. */
      releases: (trucks: readonly string[]) => `Al guardar quedará libre: ${trucks.join(', ')}.`,
      save: 'Guardar camión',
      remove: 'Quitar camión',
      saved: (truck: string) => `Camión asignado: ${truck}.`,
      removed: 'El operador quedó sin camión asignado.',
      released: (trucks: readonly string[]) => `Quedó libre: ${trucks.join(', ')}.`,
      errors: {
        notConfirmed: (truck: string, holder: string) =>
          `${truck} lo maneja ${holder}. Marca la casilla para confirmar el cambio.`,
        unavailable: 'Ese camión ya no se le puede asignar a este operador. Elige otro.',
        changed: 'Alguien más cambió este camión. Revisa quién lo maneja e inténtalo de nuevo.',
        notReleased: (truck: string) =>
          `${truck} quedó asignado, pero no pudimos liberar su camión anterior y el operador tiene los dos. Guarda otra vez para liberarlo.`,
      },
    },
  },
  invitation: {
    title: 'Invitación',
    subtitle:
      'Comparte el enlace. El operador crea su cuenta con su teléfono y una contraseña, y queda ligado a esta ficha y a tu empresa.',
    create: 'Generar enlace de invitación',
    recreate: 'Generar un enlace nuevo',
    share: 'Compartir enlace',
    revoke: 'Cancelar invitación',
    link: 'Enlace',
    validUntil: (date: string) => `Vence el ${date}`,
    pendingNoLink:
      'Hay una invitación vigente. Por seguridad el enlace solo se muestra al generarlo; genera uno nuevo si lo perdiste.',
    shareMessage: (companyName: string, link: string) =>
      `${companyName} te invita a unirte como operador en Transport. Abre este enlace desde tu teléfono: ${link}`,
  },
  routes: {
    title: 'Rutas habituales',
    subtitle: 'Las usamos para recomendarte cargas y viajes de regreso.',
    empty: 'Aún no registras rutas.',
    add: 'Agregar ruta',
    originLabel: 'Origen',
    destinationLabel: 'Destino',
    unitTypesLabel: 'Tipos de unidad (opcional)',
    save: 'Guardar ruta',
    remove: 'Quitar',
    item: (origin: string, destination: string) => `${origin} → ${destination}`,
  },
  more: {
    title: 'Más',
  },
} as const;

/** Errors of the fleet screens (B18), keyed by the app's error mapping. */
export const fleetErrorCopy = {
  plateTaken: 'Ya tienes una unidad activa con estas placas.',
  expiredDocuments:
    'La unidad tiene documentos vencidos. Sube los documentos vigentes para marcarla como disponible.',
  operatorHasAccount: 'Este operador ya tiene cuenta en la app.',
  uploadFailed: 'No pudimos subir el archivo. Revisa tu conexión e inténtalo de nuevo.',
  documentExpired: 'El documento ya está vencido.',
  /** fleet_block_archive_with_trips (B06). */
  archiveBlocked: 'No se puede dar de baja: está asignado a un viaje en curso.',
  /** fleet_guard_business_unit (G1a): moving and archiving are the Gerente's. */
  managerOnly: 'Solo el Gerente puede hacer este cambio.',
  /** fleet_default_business_unit (G1a): several business units, none chosen. */
  businessUnitRequired: 'Elige la unidad de negocio.',
  /** vehicles_check_operator_business_unit (Q2). */
  operatorOtherBusinessUnit: 'El camión y el operador deben ser de la misma unidad de negocio.',
  /** vehicles_check_operator (B04). */
  operatorArchived: 'Ese operador ya está dado de baja.',
} as const;

export type FleetErrorKey = keyof typeof fleetErrorCopy;
