import { describe, expect, it } from 'vitest';

import {
  clientAdminTransferCopy,
  clientAdminTransferErrorText,
  PLATFORM_TEAM,
} from './copy/client-admin-transfer';
import { clientTeamErrorText, clientTeamEventText } from './copy/client-team';
import { notificationWebPath } from './copy/notification-email';
import { notificationContent } from './copy/notifications';
import {
  clientAdminRecoverySchema,
  clientAdminTransferSchema,
  clientRecoveryInviteSchema,
} from './schemas/client-team';

const e = clientAdminTransferCopy.errors;
const id = '5eed0001-0000-4000-8000-000000000001';

const recovery = {
  companyId: id,
  userId: id,
  identity: 'on',
  representation: 'on',
  reason: 'El administrador dejó la empresa',
};

function fieldErrors(input: Record<string, unknown>): Record<string, string> {
  const parsed = clientAdminRecoverySchema.safeParse(input);
  return Object.fromEntries((parsed.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]));
}

describe('forms of the transfer of the administration', () => {
  it('asks for the password again', () => {
    expect(clientAdminTransferSchema.safeParse({ userId: id, password: 'x' }).success).toBe(true);
    expect(clientAdminTransferSchema.safeParse({ userId: id }).error?.issues[0]?.message).toBe(
      e.passwordRequired,
    );
  });

  it('asks the platform for a person, both checks and a reason', () => {
    expect(fieldErrors(recovery)).toEqual({});
    expect(fieldErrors({ companyId: id })).toEqual({
      userId: e.self,
      identity: e.unverified,
      representation: e.unverified,
      reason: e.reason,
    });
    expect(fieldErrors({ ...recovery, reason: '  corto   ' })).toEqual({ reason: e.reason });
  });

  it('needs a name for the link of the platform', () => {
    expect(clientRecoveryInviteSchema.safeParse({ companyId: id, inviteeName: ' ' }).success).toBe(
      false,
    );
  });
});

describe('errors of the transfer', () => {
  it('words each stable detail and hides anything else', () => {
    expect(clientAdminTransferErrorText('x', 'client_password_recently_changed')).toBe(
      e.passwordRecentlyChanged,
    );
    expect(clientAdminTransferErrorText('x', 'client_principal_changed')).toBe(e.changed);
    expect(
      clientAdminTransferErrorText('not allowed to recover the administration of a client'),
    ).toBe(e.notAllowed);
    expect(clientAdminTransferErrorText('duplicate key value')).toBe(e.generic);
    expect(clientTeamErrorText('x', 'client_member_platform')).toBe(e.platform);
  });
});

describe('the notice of the transfer', () => {
  const data = (outcome: string, byPlatform = false) => ({
    outcome,
    byPlatform,
    companyName: 'Aceros del Norte',
    personName: 'Julia Ibarra',
  });
  const n = clientAdminTransferCopy.notice;
  const content = (value: unknown) => notificationContent('client_admin_transferred', value);

  it('tells each person their side', () => {
    expect(content(data('received')).body).toBe(
      n.received.body('Aceros del Norte', 'Julia Ibarra', false),
    );
    expect(content(data('received', true)).body).toContain(PLATFORM_TEAM);
    expect(content(data('handed_over')).title).toBe(n.handedOver.title);
    expect(content(data('removed', true)).body).toContain('desactivó tu acceso');
  });

  it('links to Equipo only for who received it', () => {
    const path = (outcome: string) =>
      notificationWebPath('shipper', data(outcome), 'client_admin_transferred');
    expect(path('received')).toBe('/cliente/equipo');
    expect(path('handed_over')).toBeNull();
    expect(path('removed')).toBeNull();
  });
});

describe('the history of the team', () => {
  it('says who moved the administration, and that the platform did', () => {
    const names = { actor: 'Ana', subject: 'Julia' };
    expect(clientTeamEventText('admin_transferred', names)).toBe(
      'Ana transfirió la administración a Julia',
    );
    expect(clientTeamEventText('admin_recovered', names)).toBe(
      `${PLATFORM_TEAM} (Ana) nombró administrador principal a Julia`,
    );
    expect(clientTeamEventText('recovery_invited', names)).toBe(
      `${PLATFORM_TEAM} (Ana) invitó a Julia`,
    );
  });
});
