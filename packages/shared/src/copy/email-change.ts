// Spanish copy of "Mi cuenta" of an employee of a client (Y2): changing the
// email they sign in with, and the page the links of that change open.

export const emailChangeCopy = {
  nav: 'Mi cuenta',
  title: 'Mi cuenta',
  description: 'Tu nombre y el correo con el que entras a Transport.',
  account: 'Tus datos',
  name: 'Nombre',
  email: 'Correo',
  unnamed: 'Sin nombre',
  changeTitle: 'Cambiar correo',
  explanation:
    'Tu correo cambia solo cuando lo confirmas en los dos: el actual y el nuevo. Mientras tanto entras igual que siempre.',
  lostInbox:
    'Si ya no puedes abrir tu correo actual, pide a quien administra tu equipo una invitación nueva con otro correo.',
  field: 'Correo nuevo',
  submit: 'Cambiar correo',
  pending: 'Enviando…',
  /**
   * After asking. The same words whether or not the address already has an
   * account (Y2-D3): nothing here says that the messages went out.
   */
  request: {
    title: 'Cambio pendiente',
    asked: (email: string, time: string) => `Pediste cambiar tu correo a ${email} (${time}).`,
    inboxes: (current: string, next: string) =>
      `Si ese correo se puede usar, en unos minutos llega un mensaje a ${current} y otro a ${next}. Abre los dos y confirma en cada uno, en una hora como máximo.`,
    missing:
      'Si no llegan, revisa la carpeta de spam y que el correo esté bien escrito. Puedes pedirlo otra vez abajo: solo sirven los mensajes más recientes.',
    still: (current: string) => `Todavía entras con ${current}.`,
  },
  codes: {
    summary: '¿El mensaje trae un código?',
    description: 'Escribe el código de cada mensaje, en cualquier orden. También sirve su enlace.',
    current: (email: string) => `Código del mensaje a ${email}`,
    submit: 'Confirmar código',
    pending: 'Confirmando…',
  },
  /** One of the two addresses confirmed. */
  half: 'Listo, confirmaste este correo. Falta confirmar en el otro.',
  changed: (email: string) => `Tu correo cambió. Desde ahora entras con ${email}.`,
  errors: {
    same: 'Ese ya es tu correo.',
    notAllowed: 'Esta cuenta no puede cambiar su correo aquí.',
    wait: (seconds: number) =>
      seconds === 1
        ? 'Espera 1 segundo para pedirlo otra vez.'
        : `Espera ${seconds} segundos para pedirlo otra vez.`,
    secondFactor:
      'Tu cuenta tiene verificación en dos pasos y aquí no se puede cambiar su correo. Escríbenos.',
    code: 'El código no es correcto, ya venció o ya se usó. Revisa el mensaje más reciente.',
    generic: 'No pudimos pedir el cambio. Inténtalo de nuevo.',
  },
  /** /confirmar-correo: where the links of the two messages end. */
  link: {
    title: 'Cambio de correo',
    confirmDescription:
      'Confirma solo si tú pediste cambiar el correo de tu cuenta de Transport. Se confirma en el correo actual y en el nuevo.',
    submit: 'Confirmar el cambio',
    pending: 'Confirmando…',
    half: 'Confirmaste este correo. Falta abrir el mensaje que llegó a tu otro correo y confirmar ahí. Hasta entonces entras con el de siempre.',
    done: 'Confirmaste el cambio en los dos correos. Desde ahora entras con el nuevo y la misma contraseña.',
    error:
      'Este enlace venció o ya se usó. Si ya confirmaste en los dos correos, entra con el nuevo. Si no, pide el cambio otra vez en Mi cuenta.',
    resultDescription: 'El correo con el que entras a Transport.',
    goOn: 'Ir a Transport',
  },
} as const;
