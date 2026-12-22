import { describe, expect, it } from 'vitest';

import {
  canChangeClientMember,
  canGrantClientPermission,
  CLIENT_PERMISSION_GROUPS,
  CLIENT_PERMISSIONS,
  CLIENT_TEAM_EVENTS,
  clientCan,
  clientPermissionChanges,
  clientPermissionsOfGroup,
  isClientTeamEvent,
  normalizeClientPermissions,
  toggleClientPermission,
  type ClientAccess,
} from './client-permissions';
import { clientTeamCopy, clientTeamErrorText, clientTeamEventText } from './copy/client-team';
import {
  clientEmployeeInviteSchema,
  clientEmployeePermissionsSchema,
  clientEmployeeSignUpSchema,
} from './schemas/client-team';

const principal: ClientAccess = { principal: true, active: true, permissions: [] };
const employee = (...permissions: ClientAccess['permissions'][number][]): ClientAccess => ({
  principal: false,
  active: true,
  permissions,
});

describe('permissions of a client employee', () => {
  it('are the list of client_permission_keys', () => {
    expect([...CLIENT_PERMISSIONS].sort()).toEqual([
      'company.manage',
      'loads.send',
      'loads.view',
      'payments.view',
      'quotes.respond',
      'team.manage',
      'trips.manage',
      'trips.view',
    ]);
  });

  it('belong to one group each', () => {
    expect(CLIENT_PERMISSION_GROUPS.flatMap(clientPermissionsOfGroup).sort()).toEqual(
      [...CLIENT_PERMISSIONS].sort(),
    );
  });

  it('bring the ones they need, in order and once', () => {
    expect(normalizeClientPermissions(['trips.manage', 'loads.send', 'loads.send', 'x'])).toEqual([
      'loads.view',
      'loads.send',
      'trips.view',
      'trips.manage',
    ]);
  });

  it('ticking adds what is needed and clearing takes what depended on it', () => {
    expect(toggleClientPermission([], 'quotes.respond', true)).toEqual([
      'loads.view',
      'quotes.respond',
    ]);
    expect(
      toggleClientPermission(
        ['loads.view', 'loads.send', 'quotes.respond', 'payments.view'],
        'loads.view',
        false,
      ),
    ).toEqual(['payments.view']);
    expect(toggleClientPermission(['loads.view', 'loads.send'], 'loads.send', false)).toEqual([
      'loads.view',
    ]);
  });
});

describe('clientCan', () => {
  it('is everything for the main administrator', () => {
    for (const perm of CLIENT_PERMISSIONS) expect(clientCan(principal, perm)).toBe(true);
  });

  it('is only what an employee holds, any of the asked', () => {
    expect(clientCan(employee('loads.view'), 'loads.view')).toBe(true);
    expect(clientCan(employee('loads.view'), 'loads.send')).toBe(false);
    expect(clientCan(employee('loads.view'), 'loads.send', 'loads.view')).toBe(true);
  });

  it('is nothing for a deactivated account, or none', () => {
    expect(clientCan({ ...employee('loads.view'), active: false }, 'loads.view')).toBe(false);
    expect(clientCan(null, 'loads.view')).toBe(false);
  });
});

describe('who changes whom', () => {
  const manager = employee('team.manage', 'loads.view');
  const member = (over: object = {}) => ({
    userId: 'b',
    principal: false,
    permissions: ['loads.view'],
    ...over,
  });

  it('the main administrator gives anything; a manager, what they hold except team.manage', () => {
    expect(canGrantClientPermission(principal, 'team.manage')).toBe(true);
    expect(canGrantClientPermission(manager, 'loads.view')).toBe(true);
    expect(canGrantClientPermission(manager, 'payments.view')).toBe(false);
    expect(canGrantClientPermission(manager, 'team.manage')).toBe(false);
    expect(canGrantClientPermission(employee('loads.view'), 'loads.view')).toBe(false);
  });

  it('nobody changes the main administrator nor themselves', () => {
    expect(canChangeClientMember(principal, 'a', member({ principal: true }))).toBe(false);
    expect(canChangeClientMember(manager, 'a', member({ principal: true }))).toBe(false);
    expect(canChangeClientMember(manager, 'b', member())).toBe(false);
  });

  it('only the main administrator changes who administers the team', () => {
    const other = member({ permissions: ['team.manage'] });
    expect(canChangeClientMember(manager, 'a', other)).toBe(false);
    expect(canChangeClientMember(principal, 'a', other)).toBe(true);
    expect(canChangeClientMember(manager, 'a', member())).toBe(true);
    expect(canChangeClientMember(employee('loads.view'), 'a', member())).toBe(false);
  });
});

describe('history', () => {
  it('words every event with who and whom', () => {
    for (const event of CLIENT_TEAM_EVENTS) {
      expect(clientTeamEventText(event, { actor: 'Ana', subject: 'Luis' })).toContain('Luis');
    }
    expect(clientTeamEventText('deactivated', { actor: 'Ana', subject: null })).toBe(
      'Ana desactivó a Alguien',
    );
    expect(isClientTeamEvent('invited')).toBe(true);
    expect(isClientTeamEvent('company_updated')).toBe(false);
  });

  it('says what was added and removed', () => {
    expect(
      clientPermissionChanges(['loads.view', 'trips.view'], ['loads.view', 'payments.view']),
    ).toEqual({ added: ['payments.view'], removed: ['trips.view'] });
    expect(clientPermissionChanges(null, ['loads.view'])).toEqual({
      added: ['loads.view'],
      removed: [],
    });
  });
});

describe('forms and errors', () => {
  it('an invitation needs a name and known permissions', () => {
    expect(clientEmployeeInviteSchema.parse({ inviteeName: ' Ana ' })).toEqual({
      inviteeName: 'Ana',
      permissions: [],
    });
    expect(clientEmployeeInviteSchema.safeParse({ inviteeName: '' }).success).toBe(false);
    expect(
      clientEmployeeInviteSchema.safeParse({ inviteeName: 'Ana', permissions: ['x'] }).success,
    ).toBe(false);
    expect(
      clientEmployeePermissionsSchema.safeParse({ userId: 'x', permissions: [] }).success,
    ).toBe(false);
  });

  it('the account asks for an email and a password only', () => {
    const values = {
      email: 'Ana@Empresa.mx',
      password: 'una-clave-larga-1',
      passwordConfirmation: 'una-clave-larga-1',
      acceptTerms: 'on',
    };
    expect(clientEmployeeSignUpSchema.parse(values).email).toBe('ana@empresa.mx');
    expect(
      clientEmployeeSignUpSchema.safeParse({ ...values, passwordConfirmation: 'otra' }).success,
    ).toBe(false);
    expect(
      clientEmployeeSignUpSchema.safeParse({ ...values, acceptTerms: undefined }).success,
    ).toBe(false);
  });

  it('errors never show the database text', () => {
    const e = clientTeamCopy.errors;
    expect(clientTeamErrorText('cannot give', 'client_grant_exceeds')).toBe(e.exceeds);
    expect(clientTeamErrorText('x', 'client_member_self')).toBe(e.self);
    expect(clientTeamErrorText('x', 'client_member_principal')).toBe(e.principal);
    expect(clientTeamErrorText('x', 'client_member_manager')).toBe(e.manager);
    expect(clientTeamErrorText('employee is not active', 'client_employee_inactive')).toBe(
      e.inactive,
    );
    expect(clientTeamErrorText('invalid or expired invitation')).toBe(e.invalidInvitation);
    expect(clientTeamErrorText('user already belongs to a company')).toBe(e.otherCompany);
    expect(clientTeamErrorText('relation "x" does not exist')).toBe(e.generic);
    expect(clientTeamErrorText(null)).toBe(e.generic);
  });
});
