export const logisticsDirectoryCopy = {
  title: 'Directorio',
  subtitle: 'Clientes, transportistas, camiones y operadores con su estado de verificación.',
  navLabel: 'Directorio',
  pendingBadgeLabel: 'Pendientes de revisión',

  tabs: {
    client: 'Clientes',
    carrier: 'Transportistas',
    vehicle: 'Camiones',
    operator: 'Operadores',
  },

  entityKind: {
    client: 'Cliente',
    carrier: 'Transportista',
    vehicle: 'Camión',
    operator: 'Operador',
  },

  filters: {
    searchLabel: 'Buscar',
    searchPlaceholder: 'Buscar por nombre, correo o teléfono',
    statusLabel: 'Estado de verificación',
    allStatuses: 'Todos los estados',
    onlyPending: 'Solo pendientes de revisión',
    clear: 'Limpiar filtros',
  },

  table: {
    name: 'Nombre',
    contact: 'Contacto',
    status: 'Verificación',
    pending: 'Pendientes',
    createdAt: 'Alta',
    actions: 'Acciones',
    view: 'Ver detalle',
    pendingCount: (count: number): string =>
      count === 1 ? '1 documento por revisar' : `${count} documentos por revisar`,
    noPending: 'Sin pendientes',
    previous: 'Anterior',
    next: 'Siguiente',
  },

  status: {
    pending: 'Pendiente',
    in_review: 'En revisión',
    manual_review: 'Requiere revisión manual',
    verified: 'Verificado',
    approved: 'Aprobado',
    rejected: 'Rechazado',
    correction_requested: 'Corrección solicitada',
    expired: 'Vencido',
  },

  queue: {
    title: 'Pendientes de revisión manual',
    description:
      'Documentos que la verificación automática no pudo resolver y que requieren una decisión de logística.',
    empty: 'No hay documentos pendientes de revisión manual.',
    emptyHint: 'Cuando un documento requiera revisión, aparecerá aquí.',
    submittedAt: 'Recibido',
    openEntity: 'Abrir ficha',
  },

  manualReason: {
    unverifiable: 'No se pudo validar automáticamente',
    inconsistencies: 'Se detectaron inconsistencias',
    special_authorization: 'Requiere autorización especial',
  },

  detail: {
    back: 'Volver al directorio',
    documentsTitle: 'Documentos',
    documentsEmpty: 'Esta entidad aún no tiene documentos cargados.',
    signalsTitle: 'Señales de validación automática',
    signalsEmpty: 'Sin señales automáticas registradas.',
    openFile: 'Abrir archivo',
    autoValidated: 'Validado automáticamente. No requiere revisión manual.',
    manualRequired: 'Requiere revisión manual',
    alreadyReviewed: 'Documento ya revisado',
    documentType: 'Tipo de documento',
    uploadedAt: 'Cargado',
    expiresAt: 'Vence',
    notFound: 'No encontramos esta entidad en el directorio.',
  },

  actions: {
    approve: 'Aprobar',
    reject: 'Rechazar',
    requestCorrection: 'Solicitar corrección',
    cancel: 'Cancelar',
    confirm: 'Confirmar',
    submitting: 'Guardando…',
    reasonLabel: 'Motivo',
    reasonPlaceholder: 'Explica el motivo para que el dueño del documento pueda atenderlo',
    reasonRequired: 'El motivo es obligatorio.',
    reasonTooShort: 'El motivo debe tener al menos 5 caracteres.',
    reasonTooLong: 'El motivo no puede exceder 500 caracteres.',
    reasonOptionalLabel: 'Motivo (opcional)',
  },

  confirm: {
    approveTitle: 'Aprobar documento',
    approveBody: 'El documento quedará como verificado. Esta decisión se guarda en el historial.',
    rejectTitle: 'Rechazar documento',
    rejectBody:
      'El documento quedará rechazado y se avisará al dueño con el motivo. Esta decisión se guarda en el historial.',
    requestCorrectionTitle: 'Solicitar corrección',
    requestCorrectionBody:
      'Se avisará al dueño del documento para que cargue una versión corregida. Esta decisión se guarda en el historial.',
  },

  success: {
    approved: 'Documento aprobado.',
    rejected: 'Documento rechazado.',
    correction_requested: 'Corrección solicitada.',
  },

  history: {
    title: 'Historial de revisiones',
    empty: 'Aún no hay revisiones registradas.',
    reviewer: 'Revisor',
    decision: 'Decisión',
    reason: 'Motivo',
    date: 'Fecha',
    noReason: 'Sin motivo registrado',
    decisionLabel: {
      approve: 'Aprobado',
      reject: 'Rechazado',
      request_correction: 'Corrección solicitada',
    },
  },

  invite: {
    button: 'Invitar',
    title: 'Invitar a una cuenta nueva',
    description: 'Enviaremos una invitación para que se registre en la plataforma.',
    kindLabel: 'Tipo de cuenta',
    kindClient: 'Cliente',
    kindCarrier: 'Transportista',
    emailLabel: 'Correo electrónico',
    emailPlaceholder: 'correo@empresa.com',
    phoneLabel: 'Teléfono',
    phonePlaceholder: '10 dígitos',
    contactHint: 'Indica al menos un correo o un teléfono.',
    nameLabel: 'Nombre o razón social (opcional)',
    submit: 'Enviar invitación',
    submitting: 'Enviando…',
    cancel: 'Cancelar',
    success: 'Invitación enviada.',
    errors: {
      contactRequired: 'Indica un correo o un teléfono.',
      invalidEmail: 'Escribe un correo válido.',
      invalidPhone: 'Escribe un teléfono válido de 10 dígitos.',
      invalidKind: 'Elige si es cliente o transportista.',
      alreadyRegistered: 'Ya existe una cuenta con ese correo o teléfono.',
      alreadyInvited: 'Ya se envió una invitación a ese contacto.',
    },
  },

  errors: {
    forbidden: 'No tienes permiso para realizar esta acción.',
    notAuthenticated: 'Tu sesión expiró. Inicia sesión de nuevo.',
    documentNotFound: 'No encontramos el documento.',
    entityNotFound: 'No encontramos la entidad.',
    notReviewable: 'Este documento no requiere revisión manual.',
    alreadyValidated: 'Este documento ya fue validado automáticamente.',
    alreadyReviewed: 'Este documento ya fue revisado.',
    invalidDecision: 'La decisión no es válida.',
    loadFailed: 'No pudimos cargar el directorio. Intenta de nuevo.',
    generic: 'Ocurrió un error inesperado. Intenta de nuevo.',
  },
} as const;

export type LogisticsDirectoryCopy = typeof logisticsDirectoryCopy;