// Spanish copy of the manual verification and the invitations of the
// Directorio of Logística (L9, ola L). Its own file so the blocks of the wave do
// not collide in logistics.ts.
import type {
  CheckResult,
  CompanyInvitationKind,
  CompanyInvitationState,
  VerificationCheckCode,
} from '../logistics-verification';
import { csfCheckCopy } from './csf-check';

export const logisticsVerificationCopy = {
  nav: {
    label: 'Secciones del Directorio',
    companies: 'Empresas',
    verification: 'Verificación',
    invitations: 'Invitaciones',
  },
  queue: {
    title: 'Verificación',
    order:
      'Orden: primero lo que falla, luego lo que no se pudo validar y al final lo que pasa las validaciones; dentro de cada grupo, lo más antiguo. La cola se lee por páginas y cada página va ordenada con todas las señales.',
    loadFailed: 'No pudimos cargar la cola de verificación. Inténtalo de nuevo.',
    documents: 'Documentos por revisar',
    companies: 'Empresas en revisión',
    documentsCount: (total: number) =>
      total === 1 ? '1 documento por revisar' : `${total} documentos por revisar`,
    companiesCount: (total: number) =>
      total === 1 ? '1 empresa en revisión' : `${total} empresas en revisión`,
    emptyDocuments: 'No hay documentos por revisar.',
    emptyCompanies: 'No hay empresas en revisión.',
    columns: {
      document: 'Documento',
      owner: 'De',
      company: 'Empresa',
      submitted: 'Enviado',
      signals: 'Señales',
      status: 'Estado',
      pending: 'En la cola',
      review: 'Acciones',
    },
    review: 'Revisar',
    openCompany: 'Abrir ficha',
    pendingDocuments: (n: number) => (n === 1 ? '1 documento' : `${n} documentos`),
    correctionDocuments: (n: number) =>
      n === 1 ? '1 corrección solicitada' : `${n} correcciones solicitadas`,
    missingDocuments: (n: number) => (n === 1 ? 'Falta 1 documento' : `Faltan ${n} documentos`),
  },
  checks: {
    names: {
      rfc: 'RFC',
      sat: 'Listas del SAT',
      qr: 'QR',
      csf: 'Comprobación con el SAT',
    } satisfies Record<VerificationCheckCode, string>,
    results: {
      pass: 'Correcta',
      fail: 'Falla',
      unknown: 'Sin validar',
    } satisfies Record<CheckResult, string>,
    /** What each check says when it is read aloud: "RFC: falla". */
    line: (name: string, result: string) => `${name}: ${result}`,
    summary: {
      fail: 'Falla una validación',
      unknown: 'Falta validar',
      pass: 'Pasa las validaciones',
    } satisfies Record<CheckResult, string>,
    explain: {
      rfc: 'La forma, la fecha y el dígito verificador del RFC de la empresa.',
      sat: 'Si el RFC está en las listas públicas del SAT (69-B y no localizados).',
      qr: 'Si quien subió el documento leyó el QR de la INE o de la constancia.',
      csf: 'Si el QR, el RFC, el nombre y la situación de la constancia coinciden con lo que muestra el SAT.',
    } satisfies Record<VerificationCheckCode, string>,
  },
  file: {
    title: 'Verificación',
    description:
      'Revisa los documentos uno por uno y decide sobre la empresa. Cada consulta y cada decisión quedan registradas.',
    sectionDocuments: 'Documentos',
    sectionHistory: 'Historial de revisiones',
    sectionCompany: 'Decisión sobre la empresa',
    pendingFirst: 'Los pendientes van primero.',
    documentsEmpty: 'La empresa todavía no sube documentos.',
    owners: { company: 'Empresa', vehicle: 'Unidad', operator: 'Operador' } as const,
    submitted: (date: string) => `Enviado ${date}`,
    expires: (date: string) => `Vence ${date}`,
    reason: 'Motivo',
    viewFile: 'Ver archivo',
    sourceManual: 'Revisión manual',
    missingFields: (names: string) => `Faltan datos fiscales: ${names}.`,
    missingDocuments: (names: string) => `Faltan documentos obligatorios: ${names}.`,
    readyHint:
      'Aprueba la empresa cuando los datos y los documentos estén completos. Si no, recházala con el motivo.',
    companyStatusReason: 'Motivo de la decisión anterior',
    legalRepresentative: 'Representante legal',
    fiscalAddress: 'Domicilio fiscal',
    notEntered: 'Sin capturar',
    fileUnavailable: 'Archivo no disponible.',
    notReviewable: 'Esta empresa no está en revisión: no hay decisión que tomar.',
    targetMissing:
      'No encontramos ese documento en esta empresa. Quizá ya no está disponible. Aquí están sus documentos.',
  },
  decisions: {
    notes: 'Motivo o nota',
    notesHint: 'Obligatorio al rechazar o pedir una corrección. La empresa lo lee.',
    expiresOn: 'Vence el',
    expiresOnHint: 'Si el documento trae vigencia, anótala. Vacío: se queda la que ya tiene.',
    approve: 'Aprobar',
    reject: 'Rechazar',
    requestCorrection: 'Solicitar corrección',
    approveCompany: 'Aprobar empresa',
    rejectCompany: 'Rechazar empresa',
    done: {
      approve: 'Documento aprobado.',
      reject: 'Documento rechazado.',
      request_correction: 'Corrección solicitada. Avisamos a la empresa.',
      companyApprove: 'Empresa aprobada.',
      companyReject: 'Empresa rechazada.',
    },
    confirm: {
      approveDocument: {
        title: '¿Aprobar este documento?',
        body: 'Queda como el documento vigente y reemplaza al anterior. La empresa recibe el aviso.',
        confirm: 'Aprobar documento',
      },
      rejectDocument: {
        title: '¿Rechazar este documento?',
        body: 'La empresa recibe tu motivo y tendrá que subir uno nuevo.',
        confirm: 'Rechazar documento',
      },
      requestCorrection: {
        title: '¿Solicitar una corrección?',
        body: 'La empresa recibe tu motivo y sube una versión corregida; la revisarás de nuevo.',
        confirm: 'Solicitar corrección',
      },
      approveCompany: {
        title: '¿Aprobar la empresa?',
        body: 'Podrá operar en la plataforma. La empresa recibe el aviso.',
        confirm: 'Aprobar empresa',
      },
      rejectCompany: {
        title: '¿Rechazar la empresa?',
        body: 'La empresa recibe tu motivo y puede corregir y volver a enviarla.',
        confirm: 'Rechazar empresa',
      },
    },
  },
  history: {
    empty: 'Todavía no hay revisiones.',
    columns: { when: 'Cuándo', what: 'Qué', decision: 'Decisión', who: 'Quién', notes: 'Motivo' },
    company: 'Empresa',
    byUnknown: 'Sin dato',
    roles: {
      admin: 'Administración',
      logistics: 'Logística',
      logistics_employee: 'Logística',
    } as Record<string, string>,
    source: { manual: 'Manual', automatic: 'Automática' } as Record<string, string>,
  },
  guide: {
    title: 'Guía para revisar la INE y la constancia',
    summary: 'Qué mirar en cada documento y de dónde salen las fuentes oficiales.',
    intro:
      'El panel de cada INE y cada constancia muestra señales de autenticidad: revisan la forma y la coherencia de los datos que copias del archivo. Esas señales no consultan al INE ni al SAT, así que un documento falso bien hecho puede pasarlas. Si algo no cuadra, solicita la corrección con el motivo.',
    ineTitle: 'INE',
    ine: [
      'La foto del frente, la foto fantasma y la del reverso deben ser de la misma persona.',
      'La tipografía y la alineación de los campos deben ser parejas. Una foto pegada con bordes marcados es mala señal.',
      'Abre el QR chico del reverso con "Abrir en el INE" y compara lo que muestra con el archivo.',
      'Una credencial vencida no sirve como identificación: revisa la vigencia.',
      'La clave de elector y la CURP deben coincidir en fecha de nacimiento, sexo y estado.',
    ],
    csfTitle: 'Constancia de Situación Fiscal',
    csf: [
      'Debe traer el recuadro "Cédula de Identificación Fiscal" con el QR, el RFC, la razón social y el idCIF.',
      'El RFC y la razón social deben ser los de la empresa.',
      'Si la fecha de emisión tiene más de 3 meses, pide una reciente. Una fecha futura es señal de alteración.',
      'Abre el QR con "Abrir en el SAT" y compara el nombre, el régimen, el estatus y el domicilio con el archivo.',
      'Mira las listas públicas del SAT (69-B y no localizados) en la ficha: no bloquean nada, tú decides.',
    ],
    limits:
      'En una foto o en un PDF no se ven el relieve, el holograma ni la tinta ultravioleta de la INE.',
    sourcesTitle: 'Fuentes oficiales',
    sources: [
      {
        label: 'INE: Conoce tu credencial para votar',
        url: 'https://www.ine.mx/conoce-tu-credencial-para-votar/',
      },
      {
        label: 'SAT: Anexo 1 de la RMF 2026, apartado B.1 Constancia de Situación Fiscal',
        url: 'https://sat.gob.mx/minisitio/NormatividadRMFyRGCE/documentos2026/rmf/anexos/Primera-Modificacion-Anexo-1-DOF-17072026.pdf',
      },
    ],
    external: 'Se abre en otra pestaña',
  },
  invitations: {
    title: 'Invitaciones',
    description:
      'Invita a un cliente o a un transportista con un enlace de un solo uso. Se registra como cualquier empresa y su cuenta pasa por tu revisión.',
    loadFailed: 'No pudimos cargar las invitaciones. Inténtalo de nuevo.',
    form: {
      kindLabel: 'A quién invitas',
      kinds: {
        client_company: 'Un cliente',
        carrier_company: 'Un transportista',
      } satisfies Record<CompanyInvitationKind, string>,
      nameLabel: 'Nombre o empresa (opcional)',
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
      shareMessage: (kind: CompanyInvitationKind, link: string) =>
        kind === 'client_company'
          ? `Te invito a mandar tus cargas con Transport. Registra tu empresa con este enlace: ${link}`
          : `Te invito a ser transportista en Transport. Registra tu empresa con este enlace: ${link}`,
    },
    list: {
      title: 'Enlaces enviados',
      empty: 'Todavía no has enviado invitaciones.',
      columns: {
        invitee: 'Para',
        kind: 'Tipo',
        state: 'Estado',
        expires: 'Vence',
        by: 'Creada por',
        company: 'Empresa',
      },
      unnamed: 'Sin nombre',
      revoke: 'Revocar',
      revokePending: 'Revocando…',
      revoked: 'Invitación revocada.',
      states: {
        pending: 'Pendiente',
        accepted: 'Usada',
        revoked: 'Revocada',
        expired: 'Vencida',
      } satisfies Record<CompanyInvitationState, string>,
      kinds: {
        client_company: 'Cliente',
        carrier_company: 'Transportista',
      } satisfies Record<CompanyInvitationKind, string>,
    },
    landing: {
      description: (inviter: string | null, kind: CompanyInvitationKind) =>
        `${inviter ?? 'El equipo de Logística'} te invita a registrar tu empresa como ${
          kind === 'client_company' ? 'cliente' : 'transportista'
        } en Transport.`,
      joinDescription:
        'Tu empresa ya está registrada. Vincúlala con esta invitación para terminar.',
      createAccount: 'Crear mi cuenta',
      haveAccount: 'Ya tengo cuenta',
      afterSignUp:
        'Después de registrar tu empresa, vuelve a abrir este enlace para vincularla con la invitación.',
      link: 'Vincular mi empresa',
      linkPending: 'Vinculando…',
      linked: 'Listo: tu empresa quedó vinculada con la invitación.',
      wrongAccount:
        'Esta invitación es para registrar una empresa nueva. Entra con la cuenta del cliente o del Gerente de esa empresa, o cierra sesión.',
      wrongKind: 'Esta invitación es para otro tipo de empresa.',
    },
  },
  notices: {
    pendingTitle: 'Verificación pendiente',
    pendingBody: (company: string | null) =>
      company
        ? `${company} espera tu revisión en el Directorio.`
        : 'Hay una empresa que espera tu revisión en el Directorio.',
    correctionTitle: 'Te pedimos una corrección',
    correctionBody: (document: string, reason: string | null) =>
      `Necesitamos que corrijas ${document}.${reason ? ` Motivo: ${reason}` : ''} Sube una versión corregida.`,
  },
  errors: {
    generic: 'No pudimos completar la acción. Inténtalo de nuevo.',
    notAllowed: 'Tu cuenta no tiene permiso para esto.',
    reasonRequired: 'Escribe el motivo.',
    notPending: 'Este documento ya no está en revisión. Recarga la página.',
    companyNotPending: 'Esta empresa ya no está en revisión. Recarga la página.',
    needsExpiry: 'Este documento necesita fecha de vigencia.',
    alreadyExpired: 'El documento ya está vencido: no se puede aprobar.',
    missingFiscal: 'A la empresa le faltan datos fiscales: no se puede aprobar todavía.',
    missingDocuments:
      'A la empresa le faltan documentos obligatorios: no se puede aprobar todavía.',
    notFound: 'No encontramos eso. Recarga la página.',
    invalidInvitation: 'La invitación no sirve: venció, ya se usó o la revocaron.',
    wrongKind: 'Esta invitación es para otro tipo de empresa.',
  },
} as const;

/** Spanish message for the stable errors of the verification and invitation RPCs (never the database text). */
export function logisticsVerificationErrorText(message: string | null | undefined): string {
  const text = message ?? '';
  const e = logisticsVerificationCopy.errors;
  if (text.includes('not an automatic approval in force')) return csfCheckCopy.revert.notInForce;
  if (text.includes('needs a reason')) return e.reasonRequired;
  if (text.includes('is not pending review')) return e.notPending;
  if (text.includes('cannot approve a company') || text.includes('cannot reject a company')) {
    return e.companyNotPending;
  }
  if (text.includes('needs an expiry date')) return e.needsExpiry;
  if (text.includes('already expired')) return e.alreadyExpired;
  if (text.includes('missing fiscal data')) return e.missingFiscal;
  if (text.includes('missing required documents')) return e.missingDocuments;
  if (text.includes('document not found') || text.includes('company not found')) return e.notFound;
  if (text.includes('invalid or expired invitation') || text.includes('no longer pending')) {
    return e.invalidInvitation;
  }
  if (text.includes('another kind of company')) return e.wrongKind;
  if (text.includes('only Logística') || text.includes('only the account')) return e.notAllowed;
  return e.generic;
}
