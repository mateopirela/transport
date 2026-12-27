// Spanish copy of the identity block (W1, docs/plan-ola-w.md): the phone
// confirmed by SMS (D15-E4), the RFC and the lists of the SAT (D58), the QR
// of the INE (D16-E4) and the address of the company (D57). The web (W3) and
// the app (W4) only read it, so they do not edit the same file in parallel.
import { PLATFORM_NAME } from './brokered';

/** Confirming the phone before entering (D15-E4). */
export const phoneVerificationCopy = {
  title: 'Confirma tu teléfono',
  /** Before the first code is asked for. */
  willSendTo: (phone: string) => `Te enviaremos un código por SMS al ${phone}.`,
  sentTo: (phone: string) => `Enviamos un código por SMS al ${phone}.`,
  send: 'Enviar código',
  sending: 'Enviando…',
  codeLabel: 'Código de 6 dígitos',
  codeInvalid: 'Escribe los 6 dígitos del código.',
  submit: 'Confirmar teléfono',
  pending: 'Confirmando…',
  resend: 'Reenviar código',
  resending: 'Reenviando…',
  resent: 'Te enviamos otro código. Usa el más reciente.',
  resendIn: (seconds: number) =>
    seconds === 1 ? 'Podrás pedir otro en 1 segundo.' : `Podrás pedir otro en ${seconds} segundos.`,
  change: 'Cambiar teléfono',
  /** An account without a phone, or one that is changing it. */
  captureTitle: 'Escribe tu teléfono',
  captureDescription: 'Lo necesitamos para confirmar tu cuenta con un código por SMS.',
  captureLabel: 'Teléfono (10 dígitos)',
  captureSubmit: 'Guardar teléfono',
  /** X7: an operator without an email signs in with their phone. */
  signInPhoneChanges:
    'Cuando confirmes el número nuevo con el código, entrarás con él. El anterior dejará de servir para entrar.',
  confirmed: 'Tu teléfono quedó confirmado.',
  errors: {
    /** Auth answers the same for a wrong and for an expired code. */
    code_rejected: 'El código no es correcto o ya venció. Revisa el SMS más reciente o pide otro.',
    phone_taken:
      'Otra cuenta ya confirmó este teléfono. Escribe otro número o escríbenos para revisarlo.',
    /** X7: an operator without an email; another account signs in with that phone. */
    login_phone_taken:
      'Otra cuenta ya entra con este teléfono. Sigues entrando con tu teléfono anterior. Escribe otro número o escríbenos para revisarlo.',
    /** X7: confirmed, but the sign-in could not be changed yet (Cognito). */
    login_phone_pending:
      'Confirmamos tu teléfono, pero todavía entras con el anterior. Inténtalo de nuevo en unos minutos.',
    rate_limited: 'Pediste demasiados códigos. Espera unos minutos e inténtalo de nuevo.',
    not_sent: 'No pudimos enviar el SMS. Revisa el número o inténtalo de nuevo en unos minutos.',
    generic: 'No pudimos confirmar tu teléfono. Inténtalo de nuevo en unos minutos.',
  },
  /** The text of the SMS when the send-sms hook sends it. Without links. */
  sms: (code: string) => `${code} es tu código de ${PLATFORM_NAME}. No lo compartas con nadie.`,
  /** The switch in /admin/ajustes. */
  setting: {
    title: 'Confirmar el teléfono por SMS',
    description:
      'Cada cuenta escribe un código que le llega por SMS antes de entrar a su panel. Las cuentas que ya existen lo hacen la próxima vez que entren.',
    warning:
      'Antes de prenderlo, configura el proveedor de SMS en Supabase. Sin proveedor nadie recibe el código y las cuentas se quedan sin entrar.',
    on: 'Prendido',
    off: 'Apagado',
  },
} as const;

/** The RFC in the registration forms (D58, D58-E1: any format, the team reviews it). */
export const rfcCopy = {
  mexicanOnly: 'Solo empresas mexicanas con RFC.',
  hint: 'Escríbelo como aparece en tu Constancia de Situación Fiscal.',
} as const;

/**
 * The admin's warning on an RFC to review by hand (D58-E1), by
 * rfcReviewIssue. It blocks nothing: the admin decides.
 */
export const rfcReviewCopy = {
  /** Short, next to the RFC in the queue. */
  pill: 'RFC por revisar',
  issues: {
    format:
      'RFC por revisar: no tiene el formato del SAT. Compáralo con la Constancia de Situación Fiscal.',
    checkDigit:
      'RFC por revisar: el último carácter no cuadra con los demás. Algunos RFC antiguos no lo cumplen; compáralo con la Constancia de Situación Fiscal.',
    personType: (personType: 'moral' | 'fisica') =>
      personType === 'moral'
        ? 'RFC por revisar: la empresa se registró como persona moral, pero el RFC tiene la forma de una persona física (13 caracteres).'
        : 'RFC por revisar: la empresa se registró como persona física, pero el RFC tiene la forma de una persona moral (12 caracteres).',
  },
} as const;

/** The admin corrects the person type of a company (X4). */
export const taxpayerTypeCopy = {
  change: 'Cambiar',
  label: 'Tipo de persona',
  representative: 'Representante legal',
  representativeHelp: 'Una persona moral necesita su representante legal y la empresa no lo tiene.',
  save: 'Cambiar tipo de persona',
  cancel: 'Cancelar',
  confirmTitle: 'Cambiar el tipo de persona',
  confirm: 'Cambiar',
  /** `to`: the label of the new type. `added` and `removed`: document names. */
  confirmBody: (to: string, added: readonly string[], removed: readonly string[]) =>
    [
      `La empresa quedará como ${to}.`,
      added.length > 0
        ? `Se le pedirán: ${added.join(', ')}.`
        : 'No se le piden documentos nuevos.',
      removed.length > 0 ? `Ya no se le pedirán: ${removed.join(', ')}.` : null,
      'Los documentos que ya subió se conservan. El estado de la empresa no cambia y el cambio queda en la bitácora.',
    ]
      .filter(Boolean)
      .join(' '),
  done: 'Tipo de persona actualizado.',
  unchanged: 'La empresa ya tenía ese tipo de persona.',
  errors: {
    forbidden: 'Solo un administrador con segundo factor puede cambiarlo.',
    representative: 'Escribe el representante legal de la persona moral.',
    archived: 'La empresa está archivada.',
    generic: 'No se pudo cambiar el tipo de persona. Intenta de nuevo.',
  },
} as const;

/** The public lists of the SAT in the admin's detail of a company (D58). */
export const satListsCopy = {
  title: 'Listas públicas del SAT',
  /** `date`: already formatted. */
  listDate: (date: string) => `Lista del SAT con fecha ${date}`,
  publishedOn: (date: string) => `Publicado el ${date}`,
  listed: {
    '69b': 'RFC en lista 69-B del SAT',
    not_located: 'RFC no localizado por el SAT',
  },
  notListed: {
    '69b': 'El RFC no aparece en la lista 69-B',
    not_located: 'El RFC no aparece como no localizado',
  },
  notLoaded: {
    '69b': 'Todavía no se carga la lista 69-B',
    not_located: 'Todavía no se carga la lista de no localizados',
  },
  status: {
    presumed: 'Presunto: el SAT presume que factura operaciones inexistentes',
    definitive: 'Definitivo: el SAT determinó que factura operaciones inexistentes',
    cleared: 'Desvirtuado: la empresa aclaró su situación con el SAT',
    favorable_ruling: 'Sentencia favorable: un tribunal le dio la razón a la empresa',
    not_located: 'El SAT no encontró a la empresa en su domicilio fiscal',
    other: 'Revisa su situación en la lista del SAT',
  },
  /** The lists do not block anything. */
  hint: 'Este aviso no bloquea a la empresa. Tú decides si la apruebas.',
} as const;

/** The small QR on the back of the INE (D16-E4). */
export const ineQrCopy = {
  scan: 'Escanear QR del reverso',
  scanAgain: 'Volver a escanear',
  hint: 'Es el QR chico de la parte de atrás de la INE. Es opcional y nos ayuda a revisarla.',
  photo: 'Leer el QR desde una foto',
  reading: 'Leyendo el QR…',
  saved: 'Guardamos el QR de la INE.',
  notFound: 'No encontramos un QR en la imagen. Acércate al QR chico y vuelve a intentarlo.',
  notIne: 'Ese QR no lleva a la página del INE. Escanea el QR chico del reverso.',
  saveFailed: 'No pudimos guardar el QR. Inténtalo de nuevo.',
  alreadyReviewed: 'Este documento ya se revisó y su QR no se puede cambiar.',
  /** The admin's review of the document. */
  open: 'Abrir en el INE',
  missing: 'QR del INE: no escaneado',
} as const;

/** The address of the company (D57). */
export const companyAddressCopy = {
  label: 'Dirección de la empresa',
  hint: 'Donde opera tu empresa: calle, número, colonia, ciudad y estado.',
  /** An example in the empty field. */
  placeholder: 'Por ejemplo, Av. Industrial 1200, Parque Industrial, Apodaca, Nuevo León',
  sameAsFiscal: 'Igual que el domicilio fiscal',
  fiscalIncomplete: 'Primero completa el domicilio fiscal.',
  missing: 'Sin dirección',
  add: 'Agregar dirección',
  save: 'Guardar dirección',
  saving: 'Guardando…',
  saved: 'Guardamos la dirección.',
  tooShort: 'Escribe la dirección completa (mínimo 10 caracteres).',
  saveFailed: 'No pudimos guardar la dirección. Inténtalo de nuevo.',
} as const;
