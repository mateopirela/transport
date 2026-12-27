// Spanish copy of the team of a client company (N8): Equipo, the invitation
// of an employee and what an account without access reads.
import type {
  ClientPermission,
  ClientPermissionGroup,
  ClientTeamEvent,
} from '../client-permissions';
import { clientAdminTransferCopy, PLATFORM_TEAM } from './client-admin-transfer';

export const clientTeamCopy = {
  nav: 'Equipo',
  title: 'Equipo',
  description:
    'Invita a tus empleados y elige qué puede hacer cada uno. Cada persona entra con su propia cuenta.',
  groups: {
    loads: 'Cargas',
    trips: 'Viajes',
    payments: 'Pagos',
    company: 'Empresa',
  } satisfies Record<ClientPermissionGroup, string>,
  permissions: {
    'loads.view': {
      label: 'Ver cargas',
      description: 'Ve las cargas, su estado y el precio de sus cotizaciones.',
    },
    'loads.send': {
      label: 'Publicar cargas',
      description: 'Crea cargas, las edita, las envía a Logística, las comparte y las cancela.',
    },
    'quotes.respond': {
      label: 'Aceptar cotizaciones',
      description: 'Acepta o rechaza la cotización de una carga.',
    },
    'trips.view': {
      label: 'Revisar viajes',
      description: 'Ve el mapa, las fotos, los documentos, las incidencias y el chat del viaje.',
    },
    'trips.manage': {
      label: 'Atender viajes',
      description:
        'Confirma entregas, evalúa al transportista, cancela viajes, reporta incidencias, sube documentos, comparte el seguimiento y escribe en el chat.',
    },
    'payments.view': {
      label: 'Consultar pagos',
      description: 'Ve Cartera: saldos, pagos y facturas.',
    },
    'company.manage': {
      label: 'Administrar la empresa',
      description: 'Ve y actualiza los datos y los documentos de la empresa.',
    },
    'team.manage': {
      label: 'Administrar empleados',
      description:
        'Invita empleados, los desactiva y les da permisos que esta persona también tiene. Solo el administrador principal decide quién administra empleados.',
    },
  } satisfies Record<ClientPermission, { label: string; description: string }>,
  form: {
    all: 'Marcar todos',
    none: 'Quitar todos',
    cannotGrant: 'Solo puedes dar los permisos que tú tienes.',
  },
  invite: {
    title: 'Invitar empleado',
    description:
      'Crea un enlace para esta persona y compártelo con ella. Solo le pediremos su correo y una contraseña. El enlace sirve una vez y vence en 7 días.',
    nameLabel: 'Nombre del empleado',
    permissionsLabel: 'Qué podrá hacer',
    submit: 'Invitar empleado',
    pending: 'Creando enlace…',
    another: 'Crear otro enlace',
    linkLabel: 'Enlace de invitación',
    validUntil: (date: string) => `Vence el ${date}`,
    onlyOnce: 'Cópialo ahora: no se vuelve a mostrar.',
    copy: 'Copiar enlace',
    share: 'Compartir',
    copied: 'Enlace copiado',
    shareMessage: (company: string, link: string) =>
      `${company} te invita a su equipo en Transport. Crea tu cuenta con este enlace: ${link}`,
  },
  pending: {
    title: 'Invitaciones pendientes',
    expires: 'Vence',
    revoke: 'Revocar',
    revokePending: 'Revocando…',
  },
  members: {
    title: 'Personas con acceso',
    columns: {
      name: 'Nombre',
      email: 'Correo',
      status: 'Estado',
      permissions: 'Permisos',
    },
    unnamed: 'Sin nombre',
    you: '(tú)',
    principal: 'Administrador principal',
    active: 'Activo',
    inactive: 'Desactivado',
    noPermissions: 'Sin permisos',
    all: 'Todos',
  },
  member: {
    back: 'Volver al equipo',
    permissionsTitle: 'Permisos',
    permissionsDescription: 'Los cambios valen en cuanto los guardas.',
    submit: 'Guardar permisos',
    pending: 'Guardando…',
    saved: 'Permisos guardados.',
    accessTitle: 'Acceso',
    joined: (date: string) => `En el equipo desde el ${date}`,
    deactivatedOn: (date: string) => `Desactivado el ${date}`,
    principalNotice:
      'Es el administrador principal: puede hacer todo y nadie de la empresa puede quitarle el acceso.',
    selfNotice: 'Es tu cuenta. Otra persona que administre el equipo puede cambiar tus permisos.',
    managerNotice:
      'Esta persona administra empleados. Solo el administrador principal puede cambiar su acceso.',
    deactivatedNotice: 'Esta cuenta está desactivada. Si la reactivas, vuelve sin permisos.',
    deactivate: 'Desactivar',
    deactivateTitle: 'Desactivar a este empleado',
    deactivateDescription: (name: string) =>
      `${name} pierde el acceso ahora mismo y se cierran sus sesiones. Lo que hizo se queda en la empresa.`,
    deactivateConfirm: 'Desactivar',
    deactivatePending: 'Desactivando…',
    deactivated: 'Empleado desactivado.',
    reactivate: 'Reactivar',
    reactivatePending: 'Reactivando…',
    reactivated: 'Empleado reactivado, sin permisos.',
  },
  history: {
    title: 'Historial',
    description: 'Los cambios del equipo y quién envió, aceptó o canceló cargas.',
    empty: 'Todavía no hay cambios.',
    older: 'Ver anteriores',
    newest: 'Volver a lo más reciente',
    someone: 'Alguien',
    added: (labels: string) => `Agregó: ${labels}`,
    removed: (labels: string) => `Quitó: ${labels}`,
    given: (labels: string) => `Permisos: ${labels}`,
    reason: (reason: string) => `Motivo: ${reason}`,
  },
  /** (auth)/invitacion/[token] for the link of an employee. */
  landing: {
    description: (company: string) =>
      `${company} te invita a su equipo. Crea tu cuenta con tu correo y una contraseña.`,
    joinDescription: (company: string) => `Tu cuenta está lista. Únete a ${company}.`,
    submit: 'Crear cuenta',
    pending: 'Creando cuenta…',
    checkEmail:
      'Te enviamos un enlace para confirmar tu correo. Al abrirlo volverás aquí para unirte.',
    join: 'Unirme al equipo',
    joinPending: 'Uniéndote…',
    wrongAccount:
      'Esta sesión ya es de otra empresa o de otro tipo de cuenta. Cierra sesión y abre el enlace otra vez para crear una cuenta nueva.',
    signIn: 'Ya creé mi cuenta',
  },
  /** /acceso-desactivado. */
  disabled: {
    title: 'Tu acceso está desactivado',
    description:
      'Tu empresa desactivó esta cuenta. Si crees que es un error, habla con el administrador de tu empresa.',
  },
  /** The start page of an employee who has no permission yet. */
  noPermissions: {
    title: 'Todavía no tienes permisos',
    description: 'Pide al administrador de tu empresa que te dé los que necesitas.',
  },
  /** A company in review, for an employee who does not manage its documents. */
  review: 'Tu empresa todavía no puede usar Transport. Pregunta al administrador de tu empresa.',
  errors: {
    notAllowed: 'No tienes permiso para administrar el equipo.',
    notFound: 'No encontramos a esa persona en tu equipo.',
    self: 'No puedes cambiar tu propio acceso.',
    principal: 'El administrador principal no se puede cambiar desde aquí.',
    manager: 'Solo el administrador principal puede cambiar a quien administra empleados.',
    exceeds: 'Solo puedes dar los permisos que tú tienes.',
    inactive: 'Esa persona está desactivada. Reactívala para cambiar sus permisos.',
    notPending: 'Esa invitación ya se usó o se revocó.',
    invalidInvitation: 'Este enlace ya no sirve. Pide uno nuevo.',
    otherCompany: 'Esta cuenta ya pertenece a una empresa.',
    emailNotConfirmed: 'Confirma tu correo antes de unirte.',
    phoneNotConfirmed: 'Confirma tu teléfono antes de unirte.',
    rateLimited: 'Creaste muchas invitaciones seguidas. Espera un momento.',
    generic: 'No pudimos guardar el cambio. Inténtalo de nuevo.',
  },
} as const;

/** Spanish message for the stable errors of the team RPCs (never the database text). */
export function clientTeamErrorText(
  message: string | null | undefined,
  detail?: string | null,
): string {
  const text = `${message ?? ''} ${detail ?? ''}`;
  const e = clientTeamCopy.errors;
  if (text.includes('client_grant_exceeds')) return e.exceeds;
  if (text.includes('client_member_self')) return e.self;
  if (text.includes('client_member_principal')) return e.principal;
  if (text.includes('client_member_manager')) return e.manager;
  if (text.includes('client_member_platform')) return clientAdminTransferCopy.errors.platform;
  if (text.includes('client_employee_inactive')) return e.inactive;
  if (text.includes('employee not found') || text.includes('invitation not found')) {
    return e.notFound;
  }
  if (text.includes('no longer pending')) return e.notPending;
  if (text.includes('not allowed to administer the team')) return e.notAllowed;
  if (text.includes('invalid or expired invitation')) return e.invalidInvitation;
  if (text.includes('already belongs to a company') || text.includes('only client accounts')) {
    return e.otherCompany;
  }
  if (text.includes('email not confirmed')) return e.emailNotConfirmed;
  if (text.includes('phone not confirmed')) return e.phoneNotConfirmed;
  if (text.includes('rate limit') || text.includes('too many')) return e.rateLimited;
  return e.generic;
}

const EVENT_TEXT: Record<ClientTeamEvent, (actor: string, subject: string) => string> = {
  invited: (actor, subject) => `${actor} invitó a ${subject}`,
  invitation_revoked: (actor, subject) => `${actor} revocó la invitación de ${subject}`,
  joined: (_actor, subject) => `${subject} se unió al equipo`,
  permissions_changed: (actor, subject) => `${actor} cambió los permisos de ${subject}`,
  deactivated: (actor, subject) => `${actor} desactivó a ${subject}`,
  reactivated: (actor, subject) => `${actor} reactivó a ${subject}`,
  admin_transferred: (actor, subject) => `${actor} transfirió la administración a ${subject}`,
  admin_recovered: (actor, subject) =>
    `${PLATFORM_TEAM} (${actor}) nombró administrador principal a ${subject}`,
  recovery_invited: (actor, subject) => `${PLATFORM_TEAM} (${actor}) invitó a ${subject}`,
  load_sent: (actor, route) => `${actor} envió la carga ${route} a Logística`,
  load_corrected: (actor, route) => `${actor} cambió la carga ${route}`,
  quote_approved: (actor, route) => `${actor} aceptó la cotización de ${route}`,
  quote_rejected: (actor, route) => `${actor} rechazó la cotización de ${route}`,
  load_cancelled: (actor, route) => `${actor} canceló la carga ${route}`,
};

/** One line of the history: who did what, to whom or to which load. */
export function clientTeamEventText(
  event: ClientTeamEvent,
  names: { actor: string | null; subject: string | null },
): string {
  const { someone } = clientTeamCopy.history;
  return EVENT_TEXT[event](names.actor?.trim() || someone, names.subject?.trim() || someone);
}
