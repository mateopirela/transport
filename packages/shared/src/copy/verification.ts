// Spanish copy of the shipper onboarding and the admin verification panel (B12).
import type { DocumentFileIssue, DocumentOwnerType, RequirementState } from '../verification';

export const documentOwnerTypeLabels: Record<DocumentOwnerType, string> = {
  company: 'Empresa',
  vehicle: 'Unidad',
  operator: 'Operador',
};

export const requirementStateLabels: Record<RequirementState, string> = {
  missing: 'Pendiente de subir',
  pending_review: 'En revisión',
  approved: 'Aprobado',
  rejected: 'Rechazado',
  expired: 'Vencido',
  suspended: 'Suspendido',
};

export const documentFileIssueMessages: Record<DocumentFileIssue, string> = {
  empty: 'El archivo está vacío.',
  tooLarge: 'El archivo pesa más de 10 MB.',
  type: 'Sube un PDF o una imagen (JPG, PNG, WEBP o HEIC).',
};

export const onboardingCopy = {
  steps: {
    company: 'Datos de la empresa',
    documents: 'Documentos',
    review: 'Revisión',
  },
  stepDone: 'Listo',
  stepCurrent: 'En curso',
  company: {
    title: 'Datos de la empresa',
    description:
      'Puedes corregirlos mientras tu cuenta está en revisión. El RFC no se puede cambiar.',
    readOnly: 'Para cambiar estos datos, escríbenos.',
    rfc: 'RFC',
    legalName: 'Razón social o nombre',
    contactName: 'Nombre de contacto',
    contactEmail: 'Correo de contacto',
    contactPhone: 'Teléfono de contacto',
    fiscalAddress: 'Domicilio fiscal',
    submit: 'Guardar datos',
    pending: 'Guardando…',
    saved: 'Datos guardados.',
    /** Fiscal data still missing (G2): the admin cannot approve without it. */
    missingFiscalTitle: 'Faltan datos fiscales',
    missingFiscal: (fields: string) =>
      `Para aprobar tu empresa necesitamos: ${fields}. Complétalos aquí abajo.`,
  },
  documents: {
    title: 'Documentos',
    description:
      'Sube cada documento en PDF o imagen (máximo 10 MB). Revisaremos cada uno y te avisaremos si hay que corregir algo.',
    progress: (approved: number, required: number) =>
      `${approved} de ${required} documentos obligatorios aprobados`,
    allSent: 'Recibimos todos tus documentos obligatorios. Ahora los estamos revisando.',
    required: 'Obligatorio',
    optional: 'Opcional',
    file: 'Archivo',
    expiresOn: 'Fecha de vencimiento',
    expiresOnHint: 'La que aparece en el documento.',
    submittedFile: 'Archivo enviado',
    validUntil: (date: string) => `Vigente hasta el ${date}`,
    rejectionReason: 'Motivo del rechazo',
    upload: 'Subir documento',
    replace: 'Subir otra versión',
    uploading: 'Subiendo…',
    uploaded: 'Documento enviado. Lo revisaremos pronto.',
    chooseFile: 'Selecciona un archivo.',
  },
  requestReview: {
    title: '¿Ya corregiste lo necesario?',
    description:
      'Si tus documentos ya están en orden y corregiste los datos de la empresa, pide que revisemos tu cuenta de nuevo.',
    submit: 'Solicitar nueva revisión',
    pending: 'Enviando…',
  },
  errors: {
    generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
    upload: 'No pudimos subir el archivo. Revisa tu conexión e inténtalo de nuevo.',
    notEditable: 'Tu cuenta ya no está en revisión; no puedes cambiar estos datos.',
    expiryRequired: 'Este documento necesita fecha de vencimiento.',
    expired: 'El documento ya está vencido.',
  },
} as const;

/** Names of the fiscal columns of `companies` (G2), for the missing-data notices. */
export const companyFiscalFieldLabels = {
  fiscal_street: 'calle',
  fiscal_exterior_number: 'número exterior',
  fiscal_neighborhood: 'colonia',
  fiscal_postal_code: 'código postal',
  fiscal_municipality: 'municipio',
  fiscal_state: 'estado',
  legal_representative_name: 'representante legal',
} as const;

/**
 * Authenticity signals for the INE and the Constancia de Situación Fiscal (advisory only).
 * Keyed by signal code; use `authenticitySignalCopy` to look one up safely.
 */
export const authenticityCopy = {
  title: 'Señales de autenticidad',
  disclaimer:
    'Esta revisión automática es solo una ayuda: valida formatos y consistencia, no confirma que el documento sea auténtico ni lo aprueba o rechaza. No sustituye la revisión manual.',
  severity: {
    ok: 'Sin observaciones',
    warning: 'Revisar',
    review: 'Revisar',
    suspect: 'Sospechoso',
  },
  verdict: {
    ok: 'Sin señales de alerta',
    warning: 'Hay detalles por revisar',
    review: 'Hay detalles por revisar',
    suspect: 'Hay señales sospechosas',
  },
  verdictHint: {
    ok: 'Los formatos y datos son consistentes. Revisa el documento de todos modos.',
    warning: 'Algunos datos no se pudieron validar. Compáralos con el documento antes de decidir.',
    review: 'Algunos datos no se pudieron validar. Compáralos con el documento antes de decidir.',
    suspect:
      'Hay datos que no cuadran con el formato oficial. Revisa el documento con cuidado y considera pedir uno nuevo.',
  },
  documents: {
    ine: 'INE',
    csf: 'Constancia de Situación Fiscal',
  },
  signals: {
    ine_clave_elector_invalid_format: {
      label: 'Clave de elector',
      hint: 'Debe tener 18 caracteres: 6 letras, 6 dígitos de fecha, 2 de entidad, 1 de sexo y 3 de homoclave.',
    },
    ine_curp_invalid_format: {
      label: 'Formato de la CURP',
      hint: 'La CURP debe tener 18 caracteres con la estructura oficial.',
    },
    ine_curp_invalid_check_digit: {
      label: 'Dígito verificador de la CURP',
      hint: 'El último dígito no corresponde con el resto de la CURP; puede haber un error o una alteración.',
    },
    ine_cic_invalid_format: {
      label: 'CIC',
      hint: 'El código de identificación de la credencial debe tener 9 dígitos.',
    },
    ine_ocr_invalid_format: {
      label: 'OCR',
      hint: 'El número OCR de la credencial debe tener 13 dígitos.',
    },
    ine_expired: {
      label: 'Vigencia',
      hint: 'La credencial debe estar vigente. Una credencial vencida no es válida como identificación.',
    },
    ine_curp_clave_mismatch: {
      label: 'CURP y clave de elector',
      hint: 'La fecha de nacimiento, el sexo y la entidad deben coincidir entre la CURP y la clave de elector.',
    },
    csf_rfc_invalid_format: {
      label: 'Formato del RFC',
      hint: 'El RFC debe tener la estructura oficial y una homoclave válida.',
    },
    csf_id_cif_invalid_format: {
      label: 'idCIF',
      hint: 'El identificador de la constancia (idCIF) debe tener 11 dígitos.',
    },
    csf_emission_date_invalid: {
      label: 'Fecha de emisión',
      hint: 'La fecha no puede ser futura y la constancia debe ser reciente.',
    },
    csf_qr_host_untrusted: {
      label: 'Dirección del código QR',
      hint: 'El QR debe llevar a un sitio oficial del SAT. Un dominio distinto puede ser una suplantación.',
    },
    csf_qr_params_missing: {
      label: 'Datos del código QR',
      hint: 'El QR debe incluir el RFC y el idCIF de la constancia.',
    },
    csf_qr_rfc_mismatch: {
      label: 'RFC del código QR',
      hint: 'El RFC del QR debe coincidir con el RFC declarado.',
    },
    csf_qr_id_cif_mismatch: {
      label: 'idCIF del código QR',
      hint: 'El idCIF del QR debe coincidir con el de la constancia.',
    },
  } as Record<string, { label: string; hint: string }>,
} as const;

/** Label and hint for a signal code; falls back to the raw code for unknown ones. */
export function authenticitySignalCopy(code: string): { label: string; hint: string } {
  return authenticityCopy.signals[code] ?? { label: code, hint: '' };
}

export const adminCopy = {
  nav: {
    home: 'Inicio',
    queue: 'Verificación',
    users: 'Usuarios',
    audit: 'Auditoría',
  },
  home: {
    pendingCompanies: 'Empresas por revisar',
    pendingDocuments: (owner: string) => `Documentos de ${owner.toLowerCase()} por revisar`,
    openQueue: 'Abrir la cola de verificación',
  },
  queue: {
    title: 'Cola de verificación',
    description:
      'Empresas en revisión y documentos pendientes de empresas, unidades y operadores, de la más antigua a la más reciente.',
    companies: 'Empresas en revisión',
    documents: 'Documentos pendientes',
    emptyCompanies: 'No hay empresas en revisión.',
    emptyDocuments: 'No hay documentos pendientes.',
    missing: (n: number) =>
      n === 0
        ? 'Documentos aprobados'
        : n === 1
          ? 'Falta aprobar 1 documento'
          : `Falta aprobar ${n} documentos`,
    open: 'Revisar',
  },
  pager: {
    range: (from: number, to: number, total: number) => `${from}–${to} de ${total}`,
    previous: 'Anterior',
    next: 'Siguiente',
    first: 'Volver a la primera página',
  },
  columns: {
    company: 'Empresa',
    type: 'Tipo',
    rfc: 'RFC',
    status: 'Estado',
    since: 'Desde',
    document: 'Documento',
    owner: 'Titular',
    user: 'Usuario',
    email: 'Correo',
    role: 'Rol',
    lastSignIn: 'Último acceso',
    date: 'Fecha',
    actor: 'Quién',
    action: 'Acción',
    record: 'Registro',
    changes: 'Cambios',
  },
  company: {
    back: 'Volver a la cola',
    notFound: 'No encontramos esa empresa.',
    data: 'Datos de la empresa',
    contact: 'Contacto',
    fiscalAddress: 'Domicilio fiscal',
    legalRepresentative: 'Representante legal',
    ownerOperator: 'Hombre camión',
    missingFiscal: (fields: string) => `Faltan datos fiscales: ${fields}.`,
    createdAt: 'Registrada',
    statusReason: 'Motivo',
    members: 'Usuarios',
    companyDocuments: 'Documentos de la empresa',
    vehicles: 'Unidades',
    operators: 'Operadores',
    noVehicles: 'Sin unidades registradas.',
    noOperators: 'Sin operadores registrados.',
    missingDocuments: (n: number) =>
      n === 0
        ? 'Todos los documentos obligatorios están aprobados.'
        : n === 1
          ? 'Falta aprobar 1 documento obligatorio.'
          : `Falta aprobar ${n} documentos obligatorios.`,
    audit: 'Ver auditoría de la empresa',
    unlisted: 'Otros documentos pendientes',
    unlistedHint:
      'Su requisito o su unidad u operador ya no está activo, pero siguen en la cola. Revísalos aquí.',
  },
  document: {
    view: 'Ver archivo',
    noFile: 'Sin archivo',
    submittedAt: (date: string) => `Enviado el ${date}`,
    expiresOn: 'Vence el',
    expiresOnHint: 'Obligatoria si el documento vence.',
    notes: 'Motivo (obligatorio para rechazar)',
    approve: 'Aprobar',
    reject: 'Rechazar',
    reviewed: 'Revisión guardada.',
  },
  companyActions: {
    title: 'Decisión sobre la empresa',
    notes: 'Motivo (obligatorio para rechazar o suspender)',
    approve: 'Aprobar empresa',
    reactivate: 'Reactivar empresa',
    reject: 'Rechazar empresa',
    suspend: 'Suspender empresa',
    done: 'Estado de la empresa actualizado.',
    approveHint:
      'Solo se puede aprobar con todos los documentos obligatorios aprobados y vigentes.',
  },
  users: {
    title: 'Usuarios',
    description: 'Busca por nombre, correo, empresa o RFC. Suspende o reactiva desde la empresa.',
    search: 'Buscar',
    searchPlaceholder: 'Nombre, correo, empresa o RFC',
    empty: 'No hay usuarios que coincidan.',
    noCompany: 'Sin empresa',
    manage: 'Gestionar empresa',
    never: 'Nunca',
  },
  audit: {
    title: 'Auditoría',
    description: 'Acciones administrativas registradas. La bitácora no se puede modificar.',
    filtered: 'Filtrado por empresa',
    clearFilter: 'Ver todo',
    empty: 'No hay acciones registradas.',
    unknownActor: 'Usuario eliminado',
    tables: {
      companies: 'Empresa',
      documents: 'Documento',
      document_requirements: 'Requisito',
      trip_document_requirements: 'Documento del viaje',
      trip_evidence_requirements: 'Evidencia mínima',
      license_unit_compatibility: 'Licencia y unidad',
      loads: 'Carga',
      negotiations: 'Negociación',
      offers: 'Oferta',
      trips: 'Viaje',
      incidents: 'Incidencia',
    } as Record<string, string>,
    /** Readable names of the audited columns; unknown ones show as stored. */
    fields: {
      status: 'Estado',
      status_reason: 'Motivo',
      review_notes: 'Notas',
      reviewed_at: 'Fecha de revisión',
      reviewed_by: 'Revisó',
      expires_at: 'Vencimiento',
      archived_at: 'Archivado',
      legal_name: 'Razón social',
      contact_name: 'Contacto',
      contact_email: 'Correo de contacto',
      contact_phone: 'Teléfono de contacto',
      name: 'Nombre',
      description: 'Descripción',
      is_required: 'Obligatorio',
      optional_for: 'Opcional para',
      shareable_with_shipper: 'Se comparte con el cliente',
      requires_expiry: 'Requiere vencimiento',
      sort_order: 'Orden',
      // Trip documents and license pairs (G3).
      stage: 'Etapa',
      uploader_sides: 'Quién lo sube',
      blocks_departure: 'Bloquea la salida',
      license_type: 'Tipo de licencia',
      vehicle_kind: 'Tipo de unidad',
      allowed: 'Permitido',
    } as Record<string, string>,
    actions: {
      insert: 'Alta',
      update: 'Cambio',
      delete: 'Baja',
    } as Record<string, string>,
  },
  errors: {
    generic: 'No pudimos guardar la decisión. Inténtalo de nuevo.',
    forbidden: 'No tienes permiso para esta acción.',
    notPending: 'Ya no está pendiente: alguien más lo revisó. Recarga la página.',
    missingDocuments: 'La empresa aún tiene documentos obligatorios sin aprobar o vencidos.',
    missingFiscalData:
      'La empresa aún no completa sus datos fiscales (domicilio y representante legal).',
    invalidTransition: 'Esa acción no aplica al estado actual de la empresa.',
    expiryRequired: 'Este documento necesita fecha de vencimiento.',
    expired: 'La fecha de vencimiento ya pasó.',
    fileUnavailable: 'No pudimos abrir el archivo.',
    loadFailed: 'No pudimos cargar la información. Recarga la página.',
  },
} as const;
