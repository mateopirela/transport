// Spanish copy of the carrier/operator app shell (B17): authentication,
// invitations, navigation and connectivity.
import { LOGIN_LOCKOUT } from '../auth-security';
import { authCopy } from './auth';
import { accessSecurityCopy } from './auth-security';

import { PLATFORM_NAME } from './brokered';

export const mobileAuthCopy = {
  /** The brand (§1.4): one constant, PLATFORM_NAME. */
  appName: PLATFORM_NAME,
  tagline: 'Tu siguiente viaje, antes de terminar el actual.',
  emailLabel: 'Correo electrónico',
  identifierLabel: 'Correo o teléfono',
  optionalEmailLabel: 'Correo electrónico (opcional)',
  passwordLabel: 'Contraseña',
  passwordConfirmLabel: 'Confirma tu contraseña',
  fullNameLabel: 'Nombre completo',
  phoneLabel: 'Teléfono',
  signInTitle: 'Iniciar sesión',
  signInAction: 'Entrar',
  signUpTitle: authCopy.signUp.title,
  signUpSubtitle:
    'Registra tu empresa como transportista u hombre-camión. La revisaremos antes de activarla.',
  signUpKindLabel: authCopy.registrationKinds.label,
  /** The kinds of D42, as in the web (R1); each with its line under it. */
  signUpKindCarrier: authCopy.registrationKinds.carrier,
  signUpKindCarrierHint: authCopy.registrationKinds.carrierHint,
  signUpKindOwnerOperator: authCopy.registrationKinds.owner_operator,
  signUpKindOwnerOperatorHint: authCopy.registrationKinds.ownerOperatorHint,
  /** Under the kinds when the Gerente is chosen (D42). */
  signUpManagerNote: authCopy.registrationKinds.managerNote,
  /** Under the kinds when the hombre-camión is chosen (D13). */
  signUpOwnerOperatorNote:
    'Manejas tu propio camión: tendrás las pantallas del transportista y las del operador.',
  /** The five steps of the sign-up (D42); the app fills the first two, as the web. */
  signUpSteps: authCopy.signUp.steps,
  signUpNext: authCopy.signUp.next,
  signUpBack: authCopy.signUp.back,
  signUpAction: authCopy.signUp.submit,
  goToSignUp: 'Soy transportista: crear cuenta',
  /** D49: until the app has its own steps, the link opens the web's. */
  forgotPassword: authCopy.signIn.forgotPassword,
  forgotPasswordByPhone:
    'Si entras con tu teléfono, pide a tu Gerente o Coordinador un enlace para elegir otra contraseña.',
  /** The way in for people whose company already uses Transport (D43). */
  invitationQuestion: authCopy.invitationEntry.question,
  invitationLink: authCopy.invitationEntry.link,
  goToSignIn: 'Ya tengo cuenta: iniciar sesión',
  checkEmailTitle: 'Confirma tu correo',
  checkEmailBody: (email: string) =>
    `Te enviamos un enlace a ${email}. Ábrelo desde este teléfono para activar tu cuenta.`,
  /** AWS12 (Cognito): the email brings a code typed in the app. */
  checkEmailCodeBody: (email: string) =>
    `Te enviamos un código de 6 dígitos a ${email}. Escríbelo aquí para activar tu cuenta.`,
  emailCodeLabel: authCopy.fields.emailCode,
  confirmEmailAction: authCopy.emailCode.submit,
  resendEmailCode: authCopy.emailCode.resend,
  emailCodeResent: authCopy.emailCode.resent,
  emailCodeConfirmed: authCopy.emailCode.confirmed,
  confirmingEmail: 'Confirmando tu correo…',
  confirmEmailFailed:
    'No pudimos confirmar tu correo. El enlace pudo haber vencido; inicia sesión o pide uno nuevo.',
  signOut: 'Cerrar sesión',
  loading: 'Cargando…',
  retry: 'Reintentar',
} as const;

/** Invitation links in the app (G1b, G2): transport://invitacion/<token>. */
export const mobileInviteCopy = {
  title: 'Unirme con invitación',
  subtitle: 'Tu Gerente o Coordinador te envió un enlace. Ábrelo desde este teléfono.',
  linkLabel: 'Enlace o código de invitación',
  openLinkAction: 'Abrir invitación',
  webOnlyTitle: 'Esta invitación se abre en la web',
  webOnlyBody:
    'Una empresa se registra en el sitio web. Ábrela allí con el mismo enlace y sigue los pasos.',
  openWebAction: 'Abrir en la web',
  noLinkTitle: 'Falta tu invitación',
  noLinkBody:
    'Tu cuenta aún no pertenece a una empresa. Pide a tu Gerente el enlace de invitación y ábrelo desde este teléfono, o pégalo aquí.',
  loading: 'Revisando la invitación…',
  invalidTitle: 'Este enlace no sirve',
  invalidBody:
    'La invitación no es válida, ya se usó o venció. Pide a tu Gerente o Coordinador un enlace nuevo.',
  invitedBy: (name: string) => `Te invita ${name}.`,
  expires: (date: string) => `Vence el ${date}.`,
  coordinatorSubtitle: (company: string) =>
    `${company} te invita como Coordinador. Crea tu cuenta para operar sus unidades de negocio.`,
  coordinatorUnits: 'Unidades de negocio',
  coordinatorJoin: 'Unirme',
  coordinatorJoinSubtitle: (company: string) =>
    `Tu cuenta está lista. Únete a ${company} para empezar.`,
  coordinatorWrongAccount:
    'Esta invitación es para una cuenta nueva de Coordinador. Cierra sesión para aceptarla con otra cuenta.',
  operatorSubtitle: (company: string) =>
    `${company} te invita como Operador. Crea tu cuenta con tu teléfono: con él entrarás a la app.`,
  operatorUnit: 'Unidad de negocio',
  operatorSubmit: 'Crear mi cuenta',
  operatorSigningIn: 'Entrando con tu teléfono…',
  operatorDone: 'Tu cuenta está lista. Entra con tu teléfono y tu contraseña.',
  resetSubtitle: (company: string) =>
    `${company} te generó este enlace para restablecer tu acceso. Escribe una contraseña nueva.`,
  resetSubmit: 'Guardar contraseña',
  resetDone: 'Contraseña actualizada. Entra con tu teléfono (o tu correo) y tu nueva contraseña.',
  createAccountAction: 'Crear cuenta y unirme',
  accepting: 'Uniéndote a tu transportista…',
  pendingTokenNotice: 'Al confirmar tu correo te uniremos automáticamente a la empresa.',
  signOutHint: 'Si quieres usar otra cuenta, cierra sesión primero.',
} as const;

export const mobileCompanyCopy = {
  title: 'Datos de tu empresa',
  subtitle:
    'Como aparecen en tu constancia de situación fiscal. Los revisaremos antes de que puedas ofertar.',
  kindLabel: 'Tipo de registro',
  /** While the company saved at sign-up is registered, once the email is confirmed (R2). */
  registering: 'Registrando tu empresa…',
  rfcLabel: 'RFC',
  personTypeLabel: 'Tipo de persona',
  personTypeMoral: 'Persona moral',
  personTypeFisica: 'Persona física',
  fiscalAddressTitle: 'Domicilio fiscal',
  streetLabel: 'Calle',
  exteriorNumberLabel: 'Número exterior',
  interiorNumberLabel: 'Número interior (opcional)',
  neighborhoodLabel: 'Colonia',
  postalCodeLabel: 'Código postal',
  municipalityLabel: 'Municipio o alcaldía',
  stateLabel: 'Estado',
  statePlaceholder: 'Selecciona un estado',
  legalRepresentativeLabel: authCopy.fields.legalRepresentativeName,
  contactTitle: 'Contacto',
  saveAction: 'Guardar y continuar',
  inReviewTitle: 'Tu cuenta está en revisión',
  inReviewBody:
    'Puedes completar tu perfil y tu flota, pero no podrás ofertar hasta que aprobemos tu empresa.',
  rejectedTitle: 'Tu empresa no fue aprobada',
  suspendedTitle: 'Tu cuenta está suspendida',
  expiredTitle: 'La verificación de tu empresa venció',
  contactSupport: 'Escríbenos para revisar tu caso.',
} as const;

export const mobileNavCopy = {
  home: 'Inicio',
  /** D52: the tab with the trucks, the operators and the coordinators of the company. */
  fleet: 'Flota',
  loads: 'Cargas',
  trips: 'Viajes',
  more: 'Más',
  assignedTrip: 'Viaje asignado',
  comingSoon: 'Esta sección estará disponible pronto.',
  noAssignedTrip: 'No tienes un viaje asignado por ahora.',
  wrongPlatformTitle: 'Usa la versión web',
  wrongPlatformBody:
    'La app móvil es para Gerentes, Coordinadores y operadores. Los clientes y administradores entran desde la web.',
  account: 'Cuenta',
  role: 'Perfil',
  /** The hombre-camión's own trip, next to the carrier tabs (D13). */
  myTrip: 'Mi viaje',
} as const;

/** "Completa tu teléfono" (G2): accounts from before the phone was required. */
export const mobilePhoneCopy = {
  title: 'Completa tu teléfono',
  body: 'Tu cuenta no tiene teléfono. Agrégalo para que tu empresa y los clientes puedan contactarte.',
  label: 'Teléfono',
  save: 'Guardar teléfono',
  saved: 'Teléfono guardado.',
  current: (phone: string) => `Teléfono: ${phone}`,
} as const;

/**
 * The texts of the kit's own pieces (V6), and the sample the developer's kit
 * screen shows them with (`/dev/kit`, never in a build for people).
 */
export const mobileKitCopy = {
  /** Over a row of steps: "Paso 2 de 4". */
  stepOf: (step: number, count: number) => `Paso ${step} de ${count}`,
  /** The button beside a password field (D42): its name says what a tap does. */
  showPassword: authCopy.fields.showPassword,
  hidePassword: 'Ocultar contraseña',
  sample: {
    title: 'Muestra del kit',
    tones: {
      attention: 'Requiere atención',
      progress: 'En curso',
      pending: 'Pendiente',
      done: 'Hecho',
      problem: 'Problema',
      inactive: 'Inactivo',
    },
    tonesTitle: 'Estados',
    buttonsTitle: 'Botones',
    piecesTitle: 'Piezas',
    noticesTitle: 'Avisos',
    fieldsTitle: 'Campos',
    listsTitle: 'Listas',
    statesTitle: 'Carga y vacío',
    nextStepLabel: 'Tu siguiente paso',
    nextStepTitle: 'Marca la llegada al origen',
    nextStepBody: 'Avisa cuando estés en la puerta para empezar la carga.',
    nextStepAction: 'Llegué al origen',
    nextStepDirections: 'Cómo llegar',
    nextStepReport: 'Reportar incidencia',
    stepsTitle: 'Avance del viaje',
    steps: ['Origen', 'Carga', 'En ruta', 'Entrega'],
    stepDetails: ['8:10', '9:25', 'Ahora', ''],
    kpis: [
      { label: 'Viajes activos', value: '4' },
      { label: 'Ofertas abiertas', value: '7' },
      { label: 'Unidades libres', value: '2' },
      { label: 'Por cobrar', value: '$184,500' },
    ],
    freightLabel: 'Flete',
    freightCents: 1845000,
    balanceLabel: 'Por cobrar',
    balanceCents: 18450050,
    attentionTitle: 'Falta un documento',
    attentionBody: 'Sube la póliza de seguro para poder ofertar.',
    secondary: 'Secundario',
    plain: 'Acción de texto',
    small: 'Pequeño',
    large: 'Primario de 56',
  },
} as const;

export const mobileSystemCopy = {
  offline: 'Sin conexión. Algunos datos pueden no estar actualizados.',
  missingConfigTitle: 'Falta configuración',
  missingConfigBody:
    'La app no tiene la dirección del servidor. Revisa EXPO_PUBLIC_SUPABASE_URL y EXPO_PUBLIC_SUPABASE_ANON_KEY, o las variables de AWS (docs/release.md §7.16).',
  /** Android notification channel name (shown in the system settings). */
  notificationChannel: 'Avisos generales',
  profileLoadFailed: 'No pudimos cargar tu perfil. Revisa tu conexión e inténtalo de nuevo.',
} as const;

/** Errors shown to the user; keys are produced by the app's error mapping. */
export const mobileErrorCopy = {
  invalidCredentials: 'Correo o contraseña incorrectos.',
  /** R5 (D46): the account is locked for a while after failed attempts. */
  accountLocked: accessSecurityCopy.accountLocked(LOGIN_LOCKOUT.lockMinutes),
  emailNotConfirmed: 'Confirma tu correo antes de iniciar sesión.',
  userAlreadyExists: 'Ya existe una cuenta con este correo. Inicia sesión.',
  weakPassword: 'La contraseña es muy débil. Usa al menos 8 caracteres con letras y números.',
  rateLimited: 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
  network: 'No hay conexión con el servidor. Revisa tu internet.',
  invitationInvalid:
    'La invitación no es válida, ya se usó o venció. Pide una nueva a tu Gerente o Coordinador.',
  invitationWrongAccount:
    'Esta cuenta no puede usar esta invitación. Cierra sesión y ábrela de nuevo.',
  emailNotConfirmedForInvitation: 'Confirma tu correo antes de unirte a la empresa.',
  alreadyInCompany: 'Tu cuenta ya pertenece a una empresa.',
  phoneTaken:
    'Ya existe una cuenta con ese teléfono. Pide a tu transportista restablecer tu acceso.',
  // AWS22: redeeming an invitation with the accounts in Cognito.
  redeemInProgress:
    'Ya hay un registro en curso con ese teléfono. Espera dos minutos y vuelve a intentarlo.',
  passwordRejected:
    'No se puede usar esa contraseña. Elige otra de al menos 8 caracteres, con letras y números y sin espacios.',
  passwordNotSaved:
    'El enlace se usó, pero no pudimos guardar la contraseña. Pide a tu transportista un enlace nuevo.',
  sessionsNotRevoked:
    'Guardamos tu contraseña nueva, pero no pudimos cerrar las sesiones abiertas. Pide a tu transportista un enlace nuevo para cerrarlas.',
  rfcTaken: 'Ya hay una empresa registrada con este RFC.',
  phoneNotConfirmed: 'Confirma tu teléfono antes de unirte a la empresa.',
  missingFiscalData: 'Faltan datos fiscales. Revisa el domicilio fiscal y el representante legal.',
  phoneInvalid: 'Escribe un teléfono válido de 10 dígitos.',
  /** AWS7: accounts with TOTP (admin, Logística) sign in on the web (D46). */
  mfaRequired: 'Tu cuenta usa segundo factor. Inicia sesión desde la web.',
  /** AWS7: Cognito asks this account for a new password (an administrator reset it). */
  passwordResetRequired:
    'Tu cuenta necesita una contraseña nueva. Escríbenos por soporte para restablecerla.',
  /** AWS12: a wrong or expired code of the sign-up email. */
  signUpCodeInvalid: authCopy.emailCode.wrongCode,
  unknown: 'Algo salió mal. Inténtalo de nuevo.',
} as const;

export type MobileErrorKey = keyof typeof mobileErrorCopy;
