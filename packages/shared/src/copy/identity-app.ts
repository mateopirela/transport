// Spanish copy of the app's part of wave W (W4, docs/plan-ola-w.md): what its
// screens need besides the copy W1 left in identity.ts. In its own file so
// the web block (W3) and the app block (W4) do not edit the same ones.

/** Confirming the phone in the app (D15-E4). */
export const appPhoneCopy = {
  /** An operator without an email signs in with the phone of the invitation. */
  signInPhoneStays:
    'Aunque cambies el teléfono aquí, sigues entrando con el que registraste al crear tu cuenta.',
  keepCurrent: 'Volver sin cambiarlo',
} as const;

/** Changing the address of a company that has one (D57). */
export const appCompanyAddressCopy = {
  edit: 'Cambiar dirección',
} as const;

/** Reading the QR on the back of the INE with the camera (D16-E4). */
export const appIneQrCopy = {
  title: 'QR de la INE',
  aim: 'Apunta al QR chico del reverso. Se lee solo, sin tomar foto.',
  saving: 'Guardando…',
  noCamera: 'Este dispositivo no tiene cámara',
  noCameraHint: 'Puedes escanear el QR después, desde un teléfono con cámara. Es opcional.',
  denied: 'No tenemos permiso para usar la cámara',
  deniedHint: 'Actívalo en los ajustes del teléfono para escanear el QR. Es opcional.',
  openSettings: 'Abrir ajustes',
  retry: 'Intentar de nuevo',
  close: 'Cerrar',
  later: 'Ahora no',
  /** The line of the document in the list. */
  scanned: 'QR de la INE: guardado',
  notScanned: 'QR de la INE: sin escanear',
} as const;

/** The first photo of the pickup (D59). */
export const appLoadPhotoCopy = {
  title: 'Foto de la carga',
  help: 'Empieza por la foto de la carga al recibirla: se guarda con la hora y tu ubicación.',
  take: 'Tomar foto de la carga',
  locationDenied:
    'La foto de la carga lleva tu ubicación. Activa el permiso de ubicación en los ajustes del teléfono para tomarla.',
  locationUnavailable:
    'No pudimos obtener tu ubicación, y la foto de la carga la lleva. Revisa que la ubicación del teléfono esté activada e inténtalo de nuevo.',
} as const;
