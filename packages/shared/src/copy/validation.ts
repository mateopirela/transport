// Spanish validation messages used by the zod form schemas (../schemas).

export const validationMessages = {
  required: 'Este campo es obligatorio.',
  invalidText: 'Escribe un texto válido.',
  placeRequired: 'Selecciona una ubicación de la lista.',
  invalidOption: 'Selecciona una opción válida.',
  tooLong: (max: number) => `Máximo ${max} caracteres.`,
  /** Business units of the company registration (D19-E1). */
  businessUnitDuplicate: 'Ya escribiste una unidad de negocio con ese nombre.',
  businessUnitsTooMany: (max: number) =>
    `Registra hasta ${max} unidades de negocio ahora. Puedes agregar más después en Mi Empresa.`,
  businessUnitsCarrierOnly: 'Solo las empresas transportistas tienen unidades de negocio.',
  email: 'Escribe un correo electrónico válido.',
  phone: 'Escribe un teléfono de 10 dígitos.',
  loginIdentifier: 'Escribe tu correo o tu teléfono.',
  postalCode: 'Escribe un código postal de 5 dígitos.',
  mxState: 'Selecciona un estado.',
  positiveNumber: 'Escribe una cantidad mayor a cero.',
  numberTooHigh: (max: number) => `El valor máximo es ${max.toLocaleString('es-MX')}.`,
  wholeNumber: 'Escribe un número entero.',
  amount: 'Escribe un monto válido en pesos, con máximo 2 decimales.',
  amountTooHigh: 'El monto es demasiado alto.',
  dateTime: 'Escribe una fecha y hora válidas.',
  time: 'Escribe una hora válida (HH:MM).',
  documentExpired: 'El documento ya está vencido.',
  date: 'Escribe una fecha válida (AAAA-MM-DD).',
  windowOrder: 'La hora de fin debe ser posterior a la de inicio.',
  deliveryBeforePickup: 'La entrega no puede terminar antes de que empiece la recolección.',
  sameOriginDestination: 'El origen y el destino no pueden ser el mismo lugar.',
  outsideMexico: 'La ubicación debe estar en México.',
  plate: 'Escribe unas placas válidas (5 a 8 letras o números).',
  vehicleYear: 'Escribe un año de modelo válido.',
  axleConfiguration: 'Selecciona la configuración de ejes.',
  /** The load form (N2). */
  loadAxles: 'Selecciona los ejes, o deja que Logística los defina.',
  cargoOverAxles: (tons: string) =>
    `Con esos ejes el camión, el remolque y la carga pesan juntos hasta ${tons} t. Elige más ejes o revisa el peso.`,
  tollsOverPrice: 'Las casetas ya van dentro del precio: escribe un monto menor que el precio.',
  bodyLength: 'Escribe el tamaño en pies, entre 6 y 60.',
  yesOrNo: 'Responde sí o no.',
  /** All in tons; `typicalTare` when the empty weight is the usual one of its kind. */
  capacityOverGross: (t: { gross: string; tare: string; load: string; typicalTare: boolean }) =>
    `La unidad cargada no puede pasar de ${t.gross} t y vacía pesa ${t.typicalTare ? 'unas ' : ''}${t.tare} t: puede cargar hasta ${t.load} t.${
      t.typicalTare ? ' Si la tuya pesa menos, escribe su peso vacío en las medidas reales.' : ''
    }`,
  axleCount: 'Escribe un número de ejes entre 2 y 9.',
  measureRange: (min: number, max: number, unit: 'm' | 'kg') =>
    `Escribe un valor entre ${min.toLocaleString('es-MX')} y ${max.toLocaleString('es-MX')} ${unit}.`,
  tareBelowGross: 'El peso vacío debe ser menor que el peso bruto máximo.',
  roadCode: 'Usa letras, números y guiones (p. ej. SLP-LAG).',
  httpsUrl: 'Escribe un enlace que empiece con https://.',
  coordinate: 'Escribe una coordenada válida.',
  hourBand: 'Las horas van de 0 a 24 y el inicio no puede ser igual al fin.',
  roadSegments: 'Escribe las claves de los tramos, separadas por comas.',
  notFuture: 'La fecha no puede ser futura.',
  unitTypeRequired: 'Selecciona el tipo de unidad.',
  capacityRequired: 'Escribe la capacidad de carga.',
  tractorNoBody:
    'Un tractocamión no lleva tipo de unidad ni capacidad; regístralos en el remolque.',
  licenseExpired: 'La licencia está vencida.',
  duplicateItems: 'Hay opciones repetidas.',
  uuid: 'Identificador no válido.',
  invitationToken: 'El enlace de invitación no es válido.',
  reasonRequired: 'Escribe el motivo.',
  coordinates: 'La ubicación no es válida.',
  fileHash: 'La huella del archivo no es válida.',
  tooManyItems: (max: number) => `Máximo ${max} elementos por envío.`,
  messageEmpty: 'Escribe un mensaje o adjunta un archivo.',
  attachment: 'El archivo adjunto no es válido.',
  acceptTerms: 'Acepta los términos y condiciones y el aviso de privacidad para continuar.',
  termsVersion: 'La versión de los términos no es válida.',
} as const;
