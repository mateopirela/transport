import type { ClientActivityType } from './client-activity';

/**
 * Client activity history: types, labels and pure formatting.
 * No I/O. UI strings here describe audit events (Spanish, user-facing).
 */

export const CLIENT_ACTIVITY_TYPES = [
  'load_published',
  'quote_accepted',
  'load_modified',
  'load_change_requested',
  'load_change_approved',
  'load_change_rejected',
  'trip_rated',
  'permissions_changed',
  'employee_invited',
  'invitation_revoked',
  'employee_joined',
  'employee_deactivated',
  'employee_reactivated',
  'control_transfer_requested',
  'control_transfer_approved',
  'control_transfer_rejected',
] as const;

export type ClientActivityType = (typeof CLIENT_ACTIVITY_TYPES)[number];

export type ClientActivityMetadata = Record<string, unknown>;

export interface ClientActivityEvent {
  id: string;
  companyId: string;
  actorId: string | null;
  actorName: string | null;
  type: ClientActivityType;
  /** ISO 8601 timestamp. */
  createdAt: string;
  metadata?: ClientActivityMetadata | null;
}

export interface FormattedClientActivity {
  id: string;
  type: ClientActivityType;
  actor: string;
  title: string;
  description: string;
  occurredAt: string;
}

export const CLIENT_ACTIVITY_LABELS: Record<ClientActivityType, string> = {
  load_published: 'Carga publicada',
  quote_accepted: 'Cotización aceptada',
  load_modified: 'Carga modificada',
  load_change_requested: 'Cambio de carga en revisión',
  load_change_approved: 'Cambio de carga aprobado',
  load_change_rejected: 'Cambio de carga rechazado',
  trip_rated: 'Viaje evaluado',
  permissions_changed: 'Permisos cambiados',
  employee_invited: 'Empleado invitado',
  invitation_revoked: 'Invitación revocada',
  employee_joined: 'Empleado se unió',
  employee_deactivated: 'Empleado desactivado',
  employee_reactivated: 'Empleado reactivado',
  control_transfer_requested: 'Transferencia de control solicitada',
  control_transfer_approved: 'Transferencia de control aprobada',
  control_transfer_rejected: 'Transferencia de control rechazada',
};

export const CLIENT_ACTIVITY_SYSTEM_ACTOR = 'Sistema';

const PERMISSION_LABELS: Record<string, string> = {
  publish_loads: 'Publicar cargas',
  accept_quotes: 'Aceptar cotizaciones',
  review_trips: 'Revisar viajes',
  view_payments: 'Ver cartera',
  manage_team: 'Administrar equipo',
};

export function isClientActivityType(value: unknown): value is ClientActivityType {
  return (
    typeof value === 'string' && (CLIENT_ACTIVITY_TYPES as readonly string[]).includes(value)
  );
}

function readString(metadata: ClientActivityMetadata | null | undefined, key: string): string | null {
  const value = metadata?.[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readStringList(
  metadata: ClientActivityMetadata | null | undefined,
  key: string,
): string[] {
  const value = metadata?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export function labelClientPermission(permission: string): string {
  return PERMISSION_LABELS[permission] ?? permission;
}

function describeLoad(metadata: ClientActivityMetadata | null | undefined): string {
  const ref = readString(metadata, 'load_ref') ?? readString(metadata, 'load_id');
  return ref ? `la carga ${ref}` : 'una carga';
}

function describeTarget(metadata: ClientActivityMetadata | null | undefined): string {
  return (
    readString(metadata, 'target_name') ??
    readString(metadata, 'target_email') ??
    readString(metadata, 'email') ??
    'un empleado'
  );
}

function describePermissionChange(metadata: ClientActivityMetadata | null | undefined): string {
  const added = readStringList(metadata, 'added').map(labelClientPermission);
  const removed = readStringList(metadata, 'removed').map(labelClientPermission);
  const parts: string[] = [];
  if (added.length > 0) parts.push(`se agregó ${added.join(', ')}`);
  if (removed.length > 0) parts.push(`se quitó ${removed.join(', ')}`);
  return parts.join('; ');
}

function describeChangedFields(metadata: ClientActivityMetadata | null | undefined): string {
  const fields = readStringList(metadata, 'fields');
  return fields.length > 0 ? ` (${fields.join(', ')})` : '';
}

function buildDescription(
  type: ClientActivityType,
  actor: string,
  metadata: ClientActivityMetadata | null | undefined,
): string {
  switch (type) {
    case 'load_published':
      return `${actor} publicó ${describeLoad(metadata)}.`;
    case 'quote_accepted': {
      const amount = readString(metadata, 'amount');
      return `${actor} aceptó la cotización de ${describeLoad(metadata)}${
        amount ? ` por ${amount}` : ''
      }.`;
    }
    case 'load_modified':
      return `${actor} modificó ${describeLoad(metadata)}${describeChangedFields(metadata)}.`;
    case 'load_change_requested':
      return `${actor} solicitó un cambio mayor en ${describeLoad(metadata)}${describeChangedFields(
        metadata,
      )}. Logística debe revisarlo.`;
    case 'load_change_approved':
      return `Logística aprobó el cambio de ${describeLoad(metadata)}.`;
    case 'load_change_rejected': {
      const reason = readString(metadata, 'reason');
      return `Logística rechazó el cambio de ${describeLoad(metadata)}${
        reason ? `: ${reason}` : '.'
      }`;
    }
    case 'trip_rated': {
      const stars = readString(metadata, 'stars');
      return `${actor} evaluó el viaje de ${describeLoad(metadata)}${
        stars ? ` con ${stars} de 5 estrellas` : ''
      }.`;
    }
    case 'permissions_changed': {
      const change = describePermissionChange(metadata);
      return `${actor} cambió los permisos de ${describeTarget(metadata)}${
        change ? `: ${change}` : ''
      }.`;
    }
    case 'employee_invited':
      return `${actor} invitó a ${describeTarget(metadata)}.`;
    case 'invitation_revoked':
      return `${actor} revocó la invitación de ${describeTarget(metadata)}.`;
    case 'employee_joined':
      return `${actor} aceptó la invitación y se unió al equipo.`;
    case 'employee_deactivated':
      return `${actor} desactivó a ${describeTarget(metadata)}.`;
    case 'employee_reactivated':
      return `${actor} reactivó a ${describeTarget(metadata)}.`;
    case 'control_transfer_requested':
      return `Se solicitó transferir el control de la empresa${
        readString(metadata, 'legal_rep_name')
          ? ` a ${readString(metadata, 'legal_rep_name')}`
          : ''
      }.`;
    case 'control_transfer_approved':
      return 'Un administrador de plataforma aprobó la transferencia de control de la empresa.';
    case 'control_transfer_rejected':
      return 'Un administrador de plataforma rechazó la transferencia de control de la empresa.';
  }
}

export function formatClientActivity(event: ClientActivityEvent): FormattedClientActivity {
  const actor = event.actorName?.trim() || CLIENT_ACTIVITY_SYSTEM_ACTOR;
  return {
    id: event.id,
    type: event.type,
    actor,
    title: CLIENT_ACTIVITY_LABELS[event.type],
    description: buildDescription(event.type, actor, event.metadata),
    occurredAt: event.createdAt,
  };
}

export function formatClientActivityList(events: ClientActivityEvent[]): FormattedClientActivity[] {
  return [...events]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(formatClientActivity);
}