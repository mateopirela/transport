// Spanish copy of the check of a Constancia de Situación Fiscal against the
// SAT and its automatic approval (M3, M-D3).
import type { CsfCheckMode, CsfCheckReason, CsfCheckState } from '../csf-check';

export const csfCheckCopy = {
  /**
   * The notice to companies, next to the upload of the constancia. It shows
   * only while the switch is on. JP reviews this text before that.
   */
  companyNotice:
    'Al subir tu constancia leemos su código QR y consultamos en la página del SAT que el RFC, el nombre y la situación coincidan con los de tu empresa. Si todo coincide, el documento puede aprobarse sin que lo revise una persona. Si algo no coincide o el SAT no contesta, lo revisa nuestro equipo.',
  /** The check of one document, for the reviewer. */
  check: {
    title: 'Comprobación con el SAT',
    states: {
      checking: 'Comprobando',
      passed: 'Coincide con el SAT',
      partial: 'Coincide en parte',
      mismatch: 'No coincide',
      unreadable: 'No se pudo leer',
      unreachable: 'No se pudo comprobar',
    } satisfies Record<CsfCheckState, string>,
    reasons: {
      file_unsupported: 'El archivo no es un PDF, un JPG o un PNG.',
      file_too_large: 'El archivo pesa más de 5 MB.',
      file_unreadable: 'El archivo no se pudo abrir.',
      qr_not_found: 'No se encontró el QR en el archivo.',
      qr_not_validator: 'El QR del archivo no es el de una constancia del SAT.',
      qr_ambiguous: 'El archivo trae más de un QR de constancia.',
      printed_unreadable:
        'El SAT confirma los datos del QR, pero el archivo es una imagen y no se pudo leer lo que trae impreso. Compáralo tú.',
      printed_doubtful:
        'El archivo trae algo que puede tapar o contradecir lo que se leyó: texto oculto, imágenes encima, notas, otro QR o páginas de más. Ábrelo y compáralo tú.',
      issue_date_unread: 'No se encontró la fecha de emisión.',
      issued_long_ago: 'Se emitió hace más de 3 meses, o con una fecha que todavía no llega.',
      regime_unread: 'No se pudo leer el régimen de capital en el archivo o en el SAT.',
      needs_person:
        'Alguien del equipo rechazó, regresó a revisión o pidió corregir la anterior. Esta la aprueba una persona.',
      qr_rfc_mismatch: 'El QR es de otro RFC.',
      sat_not_found: 'El SAT no tiene una constancia con ese QR.',
      sat_rfc_mismatch: 'El SAT muestra otro RFC.',
      sat_name_mismatch: 'El nombre que muestra el SAT no es el que registró la empresa.',
      sat_not_active: 'El SAT no muestra al contribuyente como activo.',
      printed_rfc_mismatch: 'El RFC impreso en el archivo no es el de la empresa.',
      printed_name_mismatch: 'El nombre impreso en el archivo no es el que muestra el SAT.',
      printed_idcif_mismatch: 'El idCIF impreso en el archivo no es el del QR.',
      sat_unreachable: 'La página del SAT no contestó.',
      sat_unexpected: 'La página del SAT contestó algo que no reconocemos.',
      rfc_check_digit: 'El último carácter del RFC no cuadra con los demás.',
      sat_listed: 'El RFC está en una lista pública del SAT.',
      sat_lists_unknown: 'Falta cargar una lista pública del SAT.',
      not_eligible: 'El catálogo de documentos no permite aprobarla sola.',
      approval_off: 'La aprobación automática está apagada.',
      expired: 'El documento ya venció.',
    } satisfies Record<CsfCheckReason, string>,
    checkedAt: (date: string) => `Comprobado ${date}`,
    /** The link of the QR the server read from the file. */
    openRead: 'Abrir en el SAT el QR del archivo',
  },
  /** What was approved on its own. */
  approvals: {
    title: 'Aprobadas solas',
    count: (total: number) =>
      total === 1
        ? '1 constancia aprobada sin revisión de una persona'
        : `${total} constancias aprobadas sin revisión de una persona`,
    columns: { approved: 'Aprobada', status: 'Estado' },
    inForce: 'Vigente',
    reverted: 'Revertida',
    replaced: 'Ya no es la vigente',
    open: 'Ver documento',
    /** Next to a document approved on its own. */
    document: (date: string) => `Se aprobó sola ${date}, comprobada con el SAT.`,
    revertedDocument: (date: string) =>
      `Se aprobó sola y alguien del equipo la regresó a revisión ${date}. No se vuelve a aprobar sola.`,
    reviewer: 'Comprobación con el SAT',
  },
  revert: {
    reason: 'Motivo para regresarla a revisión',
    reasonHint: 'Obligatorio. Queda en el historial; la empresa no lo ve.',
    submit: 'Regresar a revisión',
    title: '¿Regresar esta constancia a revisión?',
    body: 'Deja de estar aprobada y vuelve a la cola. Si reemplazó a otra que sigue vigente, esa vuelve a contar.',
    done: 'La constancia volvió a la cola de revisión.',
    notInForce: 'Esta aprobación ya no está vigente. Recarga la página.',
  },
  /** The queue, by what the switch says. */
  queue: {
    description: (mode: CsfCheckMode) =>
      mode === 'approve'
        ? 'Documentos y empresas que esperan tu revisión. La Constancia de Situación Fiscal se aprueba sola cuando coincide con el SAT; todo lo demás lo decides tú.'
        : 'Documentos y empresas que esperan tu revisión. Nada se aprueba solo: las señales solo ponen primero lo que falla o no se pudo validar.',
  },
  /** The switch in /admin/ajustes. */
  setting: {
    section: 'Constancias',
    title: 'Constancia de Situación Fiscal contra el SAT',
    description:
      'El servidor lee el QR del archivo, consulta la página del SAT y compara el RFC, el nombre y la situación con los de la empresa.',
    label: 'Qué hacer con cada constancia nueva',
    modes: {
      off: 'Apagado',
      check: 'Solo comprobar',
      approve: 'Comprobar y aprobar',
    } satisfies Record<CsfCheckMode, string>,
    explain: {
      off: 'No se consulta al SAT. Tu equipo revisa todas las constancias.',
      check: 'El resultado aparece en la cola de verificación. No aprueba nada.',
      approve:
        'La constancia se aprueba sola si todo coincide, el RFC es válido y no está en las listas del SAT. Lo demás se queda en la cola.',
    } satisfies Record<CsfCheckMode, string>,
    current: 'Ahora',
    save: 'Guardar',
    confirmTitle: (mode: string) => `¿Cambiar a "${mode}"?`,
    confirmOn:
      'Las empresas verán el aviso de la consulta al SAT al subir su constancia. Antes de prenderlo, confirma que JP ya revisó ese texto.',
    confirmOff: 'Se deja de consultar al SAT. Lo que ya se aprobó se queda aprobado.',
    done: 'Guardamos el cambio.',
  },
} as const;
