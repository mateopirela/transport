// Spanish copy of X1: the QR of the Constancia de Situación Fiscal and the
// signals that help the admin spot a fake INE or constancia.
import type { DocumentSignalCode, SignalSeverity } from '../document-authenticity';

/** The QR of the constancia, as ineQrCopy is for the INE. */
export const csfQrCopy = {
  scan: 'Escanear QR de la constancia',
  scanAgain: 'Volver a escanear',
  hint: 'Es el QR de la esquina superior izquierda de la constancia, junto a "Cédula de Identificación Fiscal". Es opcional y nos ayuda a revisarla.',
  photo: 'Leer el QR desde una foto',
  reading: 'Leyendo el QR…',
  saved: 'Guardamos el QR de la constancia.',
  notFound: 'No encontramos un QR en la imagen. Acércate al QR y vuelve a intentarlo.',
  notMatching: 'Ese QR no lleva a una página del SAT. Escanea el QR de la constancia.',
  saveFailed: 'No pudimos guardar el QR. Inténtalo de nuevo.',
  alreadyReviewed: 'Este documento ya se revisó y su QR no se puede cambiar.',
  /** The web upload form. */
  photoLabel: 'Foto o captura del QR de la constancia (opcional)',
  ready: 'Leímos el QR. Se guarda al subir el documento.',
  /** The admin's review of the document. */
  open: 'Abrir en el SAT',
  missing: 'QR del SAT: no escaneado',
  /** The app. */
  title: 'QR de la constancia',
  aim: 'Apunta al QR de la constancia. Se lee solo, sin tomar foto.',
  scanned: 'QR de la constancia: guardado',
  notScanned: 'QR de la constancia: sin escanear',
} as const;

const reasons: Record<DocumentSignalCode, string> = {
  ine_clave_ok: 'La clave de elector tiene la forma correcta.',
  ine_clave_invalid:
    'La clave de elector no tiene la forma de la INE: 6 letras, fecha de nacimiento, estado, sexo y 3 números (18 caracteres).',
  ine_curp_ok: 'La CURP tiene la forma correcta y su dígito verificador cuadra.',
  ine_curp_invalid:
    'La CURP no tiene la forma correcta (18 caracteres con fecha de nacimiento y estado).',
  ine_curp_check_digit:
    'El último dígito de la CURP no cuadra con los demás. Revisa que esté bien copiada.',
  ine_cic_ok: 'El CIC tiene 9 dígitos.',
  ine_cic_invalid: 'El CIC debe tener 9 dígitos (va después de IDMEX en el reverso).',
  ine_ocr_ok: 'El OCR o identificador del ciudadano tiene la longitud correcta.',
  ine_ocr_invalid:
    'El OCR debe tener 13 dígitos (credenciales anteriores) o el identificador del ciudadano 9 (credenciales recientes).',
  ine_validity_ok: 'La credencial está vigente.',
  ine_validity_expired: 'La vigencia ya terminó: la credencial no sirve como identificación.',
  ine_validity_invalid:
    'La vigencia no es válida. Se escribe como 2034 o 2024-2034, de máximo 10 años.',
  ine_birthdate_match: 'La fecha de nacimiento de la CURP y la de la clave de elector coinciden.',
  ine_birthdate_mismatch:
    'La fecha de nacimiento de la CURP no coincide con la de la clave de elector.',
  ine_sex_match: 'El sexo de la CURP y el de la clave de elector coinciden.',
  ine_sex_mismatch: 'El sexo de la CURP no coincide con el de la clave de elector.',
  ine_state_match: 'El estado de nacimiento de la CURP y el de la clave de elector coinciden.',
  ine_state_mismatch:
    'El estado de nacimiento de la CURP no coincide con el de la clave de elector. Puede ser un error de captura: revísalo.',
  csf_rfc_ok: 'El RFC tiene la forma correcta y su dígito verificador cuadra.',
  csf_rfc_invalid:
    'RFC por revisar: no tiene el formato del SAT. Compáralo con la constancia y con la página del SAT.',
  csf_rfc_check_digit:
    'El último carácter del RFC no cuadra con los demás. Algunos RFC antiguos no lo cumplen: compáralo con la página del SAT.',
  csf_idcif_ok: 'El idCIF tiene 11 dígitos.',
  csf_idcif_invalid: 'El idCIF debe tener 11 dígitos (va debajo del QR).',
  csf_issued_ok: 'La constancia es reciente.',
  csf_issued_future: 'La fecha de emisión está en el futuro.',
  csf_issued_old: 'La constancia tiene más de 3 meses. Pide una reciente.',
  csf_issued_invalid: 'La fecha de emisión no es válida.',
  csf_qr_missing:
    'No se escaneó el QR. Pide que lo escaneen o léelo tú con el teléfono y revisa que abra una página de sat.gob.mx.',
  csf_qr_unexpected:
    'El QR lleva al SAT pero no trae el idCIF y el RFC como suelen venir. Ábrelo en el SAT y compara los datos.',
  csf_qr_rfc_match: 'El RFC del QR coincide.',
  csf_qr_rfc_mismatch:
    'El RFC del QR no coincide con el de la constancia: es señal de una constancia alterada.',
  csf_qr_idcif_match: 'El idCIF del QR coincide.',
  csf_qr_idcif_mismatch:
    'El idCIF del QR no coincide con el impreso: es señal de una constancia alterada.',
};

/** The signals in the admin's review of a document. */
export const documentSignalsCopy = {
  title: 'Señales de autenticidad',
  disclaimer:
    'Ayuda para revisar: valida la forma y la coherencia de los datos, no consulta al INE ni al SAT. La decisión sigue siendo tuya.',
  ineHint: 'Copia los datos de la credencial para revisarlos. No se guardan.',
  csfHint: 'Copia los datos de la constancia para revisarlos. No se guardan.',
  guide: 'Cómo reconocer una INE o una constancia falsa',
  fields: {
    claveElector: 'Clave de elector',
    curp: 'CURP',
    cic: 'CIC',
    ocr: 'OCR o identificador del ciudadano',
    validity: 'Vigencia',
    validityPlaceholder: '2024-2034',
    rfc: 'RFC de la constancia',
    idCif: 'idCIF',
    issuedOn: 'Fecha de emisión',
  },
  severity: {
    ok: 'Correcto',
    warning: 'Revisa',
    alert: 'Sospechoso',
  } satisfies Record<SignalSeverity, string>,
  summary: {
    ok: 'Sin señales de alerta en lo capturado.',
    warning: 'Hay datos por revisar.',
    alert: 'Hay señales de un documento alterado o falso.',
  } satisfies Record<SignalSeverity, string>,
  empty: 'Escribe algún dato para ver las señales.',
  reasons,
} as const;
