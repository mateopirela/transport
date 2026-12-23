// Spanish copy of the transfer of a client company's administration (N9): the
// form of the main administrator, the one of Logística and the admin, and the
// notice both people get.

import { PLATFORM_NAME } from './brokered';

/** Logística or the admin: the company reads one name for both. */
export const PLATFORM_TEAM = `El equipo de ${PLATFORM_NAME}`;

export const clientAdminTransferCopy = {
  /** /cliente/equipo/[id], for the main administrator. */
  transfer: {
    title: 'Transferir la administración',
    description: (name: string) =>
      `${name} pasa a ser el administrador principal. Tú sigues en el equipo con todos los permisos, menos el de administrar empleados. Las invitaciones que enviaste y nadie ha usado se revocan. Si después quieres recuperar la administración, te la tiene que transferir ${name}.`,
    passwordLabel: 'Tu contraseña',
    passwordHint: 'La pedimos otra vez para confirmar que eres tú.',
    submit: 'Transferir administración',
    pending: 'Transfiriendo…',
    confirmTitle: (name: string) => `¿Transferir la administración a ${name}?`,
    confirmDescription: (name: string) =>
      `${name} podrá cambiar tus permisos y quitarte el acceso. No puedes deshacerlo tú.`,
    confirm: 'Transferir',
    inactive: 'Reactiva a esta persona para poder transferirle la administración.',
  },
  /** The main administrator's own page. */
  selfHint:
    'Para dejar la administración a otra persona, ábrela desde Equipo y usa "Transferir la administración".',
  /** /logistica/directorio/[id] and /admin/empresas/[id]. */
  recovery: {
    title: 'Administración de la cuenta',
    description:
      'Úsalo cuando el administrador principal dejó la empresa o perdió su acceso. Antes comprueba por teléfono o en persona quién es el nuevo responsable y que representa a la empresa. Un correo desde la cuenta anterior no basta.',
    current: 'Administrador principal',
    none: 'Esta empresa no tiene administrador principal.',
    unnamed: 'Sin nombre',
    choose: 'Nuevo administrador principal',
    choosePlaceholder: 'Elige a una persona',
    noCandidates:
      'Nadie más de la empresa tiene una cuenta activa con el correo confirmado. Invita al nuevo responsable.',
    identity: 'Comprobé su identidad con un documento oficial.',
    representation:
      'Comprobé que representa a la empresa, con el representante legal o con un documento que lo acredita.',
    reason: 'Motivo',
    reasonHint: 'Mínimo 10 caracteres. La empresa lo verá en el historial de su equipo.',
    submit: 'Cambiar administrador',
    pending: 'Cambiando…',
    confirmTitle: '¿Cambiar al administrador principal?',
    confirmDescription: (previous: string | null) =>
      previous
        ? `${previous} pierde el acceso ahora mismo y se cierran sus sesiones. También se revocan las invitaciones pendientes del equipo. La empresa conserva sus cargas, viajes y documentos.`
        : 'La persona que elegiste podrá hacer todo en la cuenta de la empresa.',
    confirm: 'Cambiar administrador',
    done: 'Listo. Avisamos a las dos personas.',
    invite: {
      title: 'Invitar al nuevo responsable',
      description:
        'Si todavía no tiene cuenta, crea un enlace y compártelo solo con esa persona. Entra sin permisos. Cuando se una, aparecerá en la lista de arriba. El enlace sirve una vez y vence en 72 horas; si creas otro, el anterior deja de servir.',
      nameLabel: 'Nombre del nuevo responsable',
      submit: 'Crear enlace',
      pending: 'Creando enlace…',
    },
  },
  /** Next to a link of the platform in the client's pending list. */
  platformInvitation: `La envió el equipo de ${PLATFORM_NAME}`,
  notice: {
    received: {
      title: 'Eres el administrador principal',
      body: (company: string, person: string | null, byPlatform: boolean) =>
        byPlatform
          ? `${PLATFORM_TEAM} te dio la administración de ${company}. Revisa en Equipo quién tiene acceso.`
          : `${person ?? 'El administrador anterior'} te transfirió la administración de ${company}.`,
    },
    handedOver: {
      title: 'Transferiste la administración',
      body: (company: string, person: string | null) =>
        `${person ?? 'Otra persona'} es el administrador principal de ${company}. Si no fuiste tú, escribe a Logística de inmediato.`,
    },
    removed: {
      title: 'Ya no administras la cuenta',
      body: (company: string, person: string | null) =>
        `${PLATFORM_TEAM} pasó la administración de ${company} a ${person ?? 'otra persona'} y desactivó tu acceso. Si es un error, escribe a Logística de inmediato.`,
    },
  },
  errors: {
    notPrincipal: 'Solo el administrador principal puede transferir la administración.',
    self: 'Elige a otra persona.',
    inactive: 'Esa persona está desactivada.',
    unconfirmed: 'Esa persona todavía no confirma su correo.',
    wrongPassword: 'La contraseña no es correcta.',
    passwordRequired: 'Escribe tu contraseña otra vez.',
    passwordRecentlyChanged:
      'Cambiaste tu contraseña hace menos de 7 días. Por seguridad, espera a que pasen o pide a Logística que haga el cambio.',
    changed: 'El administrador principal cambió mientras tenías esta pantalla abierta. Revísala.',
    reason: 'Escribe el motivo, con al menos 10 caracteres.',
    unverified: 'Marca las dos comprobaciones para continuar.',
    platform: `${PLATFORM_TEAM} invitó a esta persona. Por ahora no puedes cambiar su acceso.`,
    notAllowed: 'No tienes permiso para cambiar al administrador de esta empresa.',
    notFound: 'Esa persona no está en la empresa.',
    generic: 'No pudimos hacer el cambio. Inténtalo de nuevo.',
  },
} as const;

/** The stable DETAIL of the RPCs of N9 and its message. */
const DETAILS: readonly [string, keyof typeof clientAdminTransferCopy.errors][] = [
  ['client_not_principal', 'notPrincipal'],
  ['client_successor_self', 'self'],
  ['client_successor_inactive', 'inactive'],
  ['client_successor_unconfirmed', 'unconfirmed'],
  ['client_password_required', 'passwordRequired'],
  ['client_password_recently_changed', 'passwordRecentlyChanged'],
  ['client_principal_changed', 'changed'],
  ['client_recovery_reason', 'reason'],
  ['client_recovery_unverified', 'unverified'],
  ['client_member_platform', 'platform'],
  ['employee not found', 'notFound'],
  ['not allowed to', 'notAllowed'],
];

/** Spanish message for an error of the transfer (never the database text). */
export function clientAdminTransferErrorText(
  message: string | null | undefined,
  detail?: string | null,
): string {
  const text = `${message ?? ''} ${detail ?? ''}`;
  const key = DETAILS.find(([code]) => text.includes(code))?.[1] ?? 'generic';
  return clientAdminTransferCopy.errors[key];
}
